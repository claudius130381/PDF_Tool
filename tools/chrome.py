# Hilfen für die Entwicklungsskripte: ein lokaler Server und Headless Chrome,
# gesteuert über das DevTools-Protokoll. Nichts davon gehört zur ausgelieferten App.
import fcntl, functools, http.server, json, os, select, shutil, subprocess, sys, tempfile, threading, time

# Anderer Browser-Ort über CHROME_BIN, zusätzliche Schalter über CHROME_FLAGS (z. B. --no-sandbox).
CHROME = os.environ.get('CHROME_BIN') or '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
CHROME_FLAGS = os.environ.get('CHROME_FLAGS', '').split()
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    # Last-Modified zählt nur ganze Sekunden: eine zweite Änderung in derselben
    # Sekunde bliebe sonst unbemerkt (304).
    def send_head(self):
        del self.headers['If-Modified-Since']
        return super().send_head()


class Threaded(http.server.ThreadingHTTPServer):
    request_queue_size = 128

    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], ConnectionError):  # Chrome bricht Anfragen ab
            super().handle_error(request, client_address)


class Server:
    """Liefert folder auf einem freien Port aus, bis stop() ihn wirklich abstellt."""

    def __init__(self, folder=ROOT, handler=Quiet, port=0):
        self.http = Threaded(('127.0.0.1', port), functools.partial(handler, directory=folder))
        self.port = self.http.server_address[1]
        threading.Thread(target=self.http.serve_forever, daemon=True).start()

    def stop(self):
        self.http.shutdown()
        self.http.server_close()


class Chrome:
    def __init__(self, *flags):
        self.profile = tempfile.mkdtemp(prefix='pdf-werk-chrome.')
        to_read, self.to_chrome = os.pipe()
        self.from_chrome, from_write = os.pipe()

        def wire_pipes():  # Chrome liest von Deskriptor 3 und schreibt auf 4.
            read_end = fcntl.fcntl(to_read, fcntl.F_DUPFD, 10)
            write_end = fcntl.fcntl(from_write, fcntl.F_DUPFD, 10)
            os.dup2(read_end, 3)
            os.dup2(write_end, 4)

        # *-backgrounding*: sonst gilt die Seite mitunter als verdeckt (hidden), requestAnimationFrame steht und pdf.js wartet endlos.
        self.process = subprocess.Popen(
            [CHROME, '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + self.profile, '--no-first-run',
             '--no-default-browser-check', '--disable-background-networking',
             '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', *flags, *CHROME_FLAGS, 'about:blank'],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            preexec_fn=wire_pipes, close_fds=False)
        os.close(to_read)
        os.close(from_write)
        self.buffer = b''
        self.last_id = 0
        self.events = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.process.terminate()
        try:
            self.process.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait()
        shutil.rmtree(self.profile, ignore_errors=True)

    def call(self, method, params=None, session=None, timeout=60):
        self.last_id += 1
        message = {'id': self.last_id, 'method': method, 'params': params or {}}
        if session:
            message['sessionId'] = session
        os.write(self.to_chrome, json.dumps(message).encode() + b'\0')
        deadline = time.time() + timeout
        while True:
            while b'\0' in self.buffer:
                raw, self.buffer = self.buffer.split(b'\0', 1)
                reply = json.loads(raw)
                if reply.get('id') != self.last_id:
                    self.events.append(reply)
                    continue
                if 'error' in reply:
                    raise RuntimeError(reply['error'].get('message'))
                return reply['result']
            if not select.select([self.from_chrome], [], [], max(0, deadline - time.time()))[0]:
                raise TimeoutError(method)
            chunk = os.read(self.from_chrome, 1 << 16)
            if not chunk:
                raise RuntimeError('Chrome hat sich beendet')
            self.buffer += chunk

    def page(self, url='about:blank'):
        return Page(self, url)


class Page:
    def __init__(self, chrome, url):
        self.chrome = chrome
        target = chrome.call('Target.createTarget', {'url': url})['targetId']
        self.session = chrome.call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']
        for domain in ('Page', 'Runtime', 'Network'):
            self.call(domain + '.enable')

    def call(self, method, params=None):
        return self.chrome.call(method, params, self.session)

    def js(self, expression):
        result = self.call('Runtime.evaluate', {
            'expression': expression, 'returnByValue': True, 'awaitPromise': True, 'userGesture': True})
        if 'exceptionDetails' in result:
            details = result['exceptionDetails']
            raise RuntimeError(details.get('exception', {}).get('description', details['text']))
        return result['result'].get('value')

    def until(self, expression, what, timeout=30):
        deadline = time.time() + timeout
        while True:
            try:
                if self.js(f"(async () => Boolean(await ({expression})))()"):
                    return
            except RuntimeError:  # mitten im Laden
                pass
            if time.time() > deadline:
                raise TimeoutError(what)
            time.sleep(0.05)

    def size(self, width, height, scale=1):
        self.call('Emulation.setDeviceMetricsOverride', {
            'width': width, 'height': height, 'deviceScaleFactor': scale, 'mobile': False})

    def dark(self, on):
        self.call('Emulation.setEmulatedMedia', {
            'features': [{'name': 'prefers-color-scheme', 'value': 'dark' if on else 'light'}]})

    def screenshot(self, path):
        import base64
        data = self.call('Page.captureScreenshot', {'format': 'png'})['data']
        with open(path, 'wb') as file:
            file.write(base64.b64decode(data))
