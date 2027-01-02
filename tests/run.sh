#!/usr/bin/env bash
# Führt die Browser-Tests in Headless Chrome aus.
#   bash tests/run.sh          alle Tests
#   bash tests/run.sh <name>   nur tests/<name>.test.js
# Exit 0 nur, wenn die Zusammenfassung mit "ALLE BESTANDEN" beginnt.
# TEST_TIMEOUT (Sekunden, Standard 300) begrenzt die Wartezeit.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d "${TMPDIR:-/tmp}/pdf-tests.XXXXXX")"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Port 0: das System wählt einen freien Port, der Server meldet ihn.
python3 -u -m http.server 0 --bind 127.0.0.1 --directory "$ROOT" >"$TMP/server.log" 2>&1 &
SERVER_PID=$!

PORT=""
for _ in $(seq 100); do
  PORT="$(sed -n 's/.* port \([0-9][0-9]*\).*/\1/p' "$TMP/server.log" | head -n 1)"
  [ -n "$PORT" ] && break
  sleep 0.1
done
if [ -z "$PORT" ]; then
  echo "Server startet nicht:" >&2
  cat "$TMP/server.log" >&2
  exit 1
fi

URL="http://127.0.0.1:$PORT/tests/index.html"
[ $# -gt 0 ] && URL="$URL?only=$1"

# Chrome wird über das DevTools-Protokoll gesteuert (--remote-debugging-pipe),
# damit wirklich gewartet wird, bis die Testseite body[data-done] setzt.
python3 - "$URL" "$TMP/profile" <<'PY'
import fcntl, json, os, select, subprocess, sys, time, urllib.request

# Anderer Browser-Ort über CHROME_BIN, zusätzliche Schalter über CHROME_FLAGS (z. B. --no-sandbox).
CHROME = os.environ.get('CHROME_BIN') or '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
CHROME_FLAGS = os.environ.get('CHROME_FLAGS', '').split()
url, profile = sys.argv[1], sys.argv[2]
deadline = time.time() + float(os.environ.get('TEST_TIMEOUT', '300'))

try:
    urllib.request.urlopen(url, timeout=10).close()
except OSError as error:
    sys.exit('Testseite nicht erreichbar: %s' % error)

to_chrome_r, to_chrome_w = os.pipe()
from_chrome_r, from_chrome_w = os.pipe()

def wire_pipes():
    # Chrome liest von Deskriptor 3 und schreibt auf 4.
    read_end = fcntl.fcntl(to_chrome_r, fcntl.F_DUPFD, 10)
    write_end = fcntl.fcntl(from_chrome_w, fcntl.F_DUPFD, 10)
    os.dup2(read_end, 3)
    os.dup2(write_end, 4)
    os.close(read_end)
    os.close(write_end)

# *-backgrounding*: sonst gilt die Seite mitunter als verdeckt (hidden), requestAnimationFrame steht und pdf.js wartet endlos.
chrome = subprocess.Popen(
    [CHROME, '--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile,
     '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
     '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
     *CHROME_FLAGS, 'about:blank'],
    stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    preexec_fn=wire_pipes, close_fds=False)
os.close(to_chrome_r)
os.close(from_chrome_w)

buffer = b''
last_id = 0

def call(method, params=None, session=None):
    global buffer, last_id
    last_id += 1
    message = {'id': last_id, 'method': method, 'params': params or {}}
    if session:
        message['sessionId'] = session
    os.write(to_chrome_w, json.dumps(message).encode() + b'\0')
    while True:
        while b'\0' in buffer:
            raw, buffer = buffer.split(b'\0', 1)
            reply = json.loads(raw)
            if reply.get('id') == last_id:
                if 'error' in reply:
                    raise RuntimeError(reply['error'].get('message'))
                return reply['result']
        if not select.select([from_chrome_r], [], [], max(0, deadline - time.time()))[0]:
            raise TimeoutError
        chunk = os.read(from_chrome_r, 65536)
        if not chunk:
            raise RuntimeError('Chrome hat sich beendet')
        buffer += chunk

STATE = '''JSON.stringify({
  done: document.body?.dataset.done === 'true',
  summary: document.querySelector('#summary')?.textContent ?? '',
  failures: [...document.querySelectorAll('#failures li')].map((li) => li.textContent),
})'''

state = {'done': False, 'summary': '', 'failures': []}
status = 1
try:
    target = call('Target.createTarget', {'url': url})['targetId']
    session = call('Target.attachToTarget', {'targetId': target, 'flatten': True})['sessionId']
    while not state['done']:
        if time.time() > deadline:
            raise TimeoutError
        try:
            result = call('Runtime.evaluate', {'expression': STATE, 'returnByValue': True}, session)
            state = json.loads(result['result']['value'])
        except (RuntimeError, KeyError):
            if chrome.poll() is not None:
                raise
        time.sleep(0.1)
    print(state['summary'])
    for failure in state['failures']:
        print('  - ' + failure)
    status = 0 if state['summary'].startswith('ALLE BESTANDEN') and 'nicht ausführbar' not in state['summary'] else 1
except TimeoutError:
    print('ZEITÜBERSCHREITUNG: Tests nicht fertig (Stand: "%s")' % state['summary'])
except RuntimeError as error:
    print('FEHLER beim Steuern von Chrome: %s' % error)
finally:
    chrome.terminate()
    try:
        chrome.wait(timeout=10)
    except subprocess.TimeoutExpired:
        chrome.kill()
        chrome.wait()
sys.exit(status)
PY
