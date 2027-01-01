# Die App mit echtem Service Worker in Headless Chrome, unter /PDF_Tool/ wie auf
# GitHub Pages:  python3 tests/offline.py
# „Offline“ heisst hier: der Server ist wirklich abgestellt.
import json, os, shutil, subprocess, sys, tempfile

sys.dont_write_bytecode = True
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'tools'))
from chrome import Chrome, Server  # noqa: E402

site = tempfile.mkdtemp(prefix='pdf-werk-site.')
app = os.path.join(site, 'PDF_Tool')
shutil.copytree(ROOT, app, ignore=shutil.ignore_patterns('.*', 'docs', '__pycache__'))
passed = 0


def check(name, actual, expected=True):
    global passed
    if actual != expected:
        sys.exit(f'FEHLER: {name}: erwartet {expected!r}, erhalten {actual!r}')
    passed += 1
    print('ok  ' + name)


def append(path, text):
    with open(os.path.join(app, path), 'a') as file:
        file.write(text)


def release():
    subprocess.run([sys.executable, os.path.join(app, 'tools', 'release.py')], check=True, stdout=subprocess.DEVNULL)


CACHED = '''(async () => { const all = {};
  for (const name of await caches.keys()) all[name] = (await (await caches.open(name)).keys()).map(({ url }) => url);
  return all; })()'''
ACTIVE = '(async () => Boolean((await navigator.serviceWorker.getRegistration())?.active?.state === "activated"))()'
UPDATE = '(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); })()'
PENDING = '''(async () => { const r = await navigator.serviceWorker.getRegistration();
  return [Boolean(r.installing), Boolean(r.waiting)]; })()'''
MARK = 'getComputedStyle(document.documentElement).getPropertyValue("--probe").trim()'
OPEN = '''(async () => {
  const bytes = Uint8Array.from(atob(%s), (c) => c.charCodeAt(0));
  const transfer = new DataTransfer();
  transfer.items.add(new File([bytes], 'Geheim.pdf', { type: 'application/pdf' }));
  const input = document.querySelector('#file');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
})()'''

server = Server(site)
try:
    with Chrome() as chrome:
        # *.localhost gilt als sicher, aber nicht als Entwicklung: hier zählt der Cache zuerst.
        url = f'http://pdfwerk.localhost:{server.port}/PDF_Tool/'
        page = chrome.page(url)
        page.until(ACTIVE, 'Service Worker aktiv')
        cached = page.js(CACHED)
        names = list(cached)
        check('ein Cache mit allen Programmdateien', (len(names), len(cached[names[0]]) > 50), (1, True))
        check('kein Hinweis bei der ersten Installation', page.js('document.querySelector("#update").hidden'))
        pdf = page.js('''(async () => { const { makeFormPdf } = await import('./tests/fixtures.js');
          return btoa(String.fromCharCode(...await makeFormPdf())); })()''')

        # --- Offline starten, öffnen, ausfüllen, speichern ---
        port = server.port
        server.stop()
        page.js('window.before = true')
        page.call('Page.navigate', {'url': url})
        page.until('!window.before && document.readyState === "complete" && document.querySelector(".tool-row")', 'offline gestartet')
        check('offline gestartet', page.js('document.title'), 'PDF-Werk')
        check('Netz ist wirklich weg', page.js('fetch("README.md", { cache: "no-store" }).then(() => false, () => true)'))
        page.js(OPEN % json.dumps(pdf))
        page.until('document.querySelector("canvas.base")?.width > 0', 'offline gezeichnet')
        page.js('''{ const field = document.querySelector('[data-field="Name"]');
          field.focus(); field.value = 'Muster'; field.dispatchEvent(new Event('input')); field.blur(); }''')
        check('offline ausgefüllt', page.js('!document.querySelector("#undo").disabled'))
        page.js('''window.showSaveFilePicker = async () => ({ createWritable: async () => ({
          write: async (data) => { window.saved = new TextDecoder('latin1').decode(data); }, close: async () => {} }) });
          document.querySelector('#save').click()''')
        page.until('!document.querySelector("#save-confirm").disabled', 'offline vorbereitet')
        page.js('document.querySelector("#save-confirm").click()')
        page.until('window.saved && !document.querySelector("#save-sheet").open', 'offline gespeichert')
        check('offline gespeichert', page.js('window.saved.startsWith("%PDF-")'))
        check('nichts vom Dokument im Cache', page.js(CACHED), cached)

        # --- Neue Version, während ein Dokument mit Änderungen offen ist ---
        page.js('''{ const field = document.querySelector('[data-field="Name"]');
          field.focus(); field.value = 'Muster AG'; field.dispatchEvent(new Event('input')); field.blur(); }''')
        server = Server(site, port=port)
        append('css/app.css', '\n:root { --probe: neu; }\n')
        page.js(UPDATE)
        check('geänderte Datei ohne neue Version: niemand merkt es', page.js(PENDING), [False, False])
        release()
        append('js/svg.js', '\n')  # als hätte der Server erst einen Teil der neuen Dateien
        page.js(UPDATE)
        page.until(f'(async () => JSON.stringify(await {PENDING}) === "[false,false]")()', 'Installation abgebrochen')
        check('unvollständige Version wird nicht übernommen', page.js('document.querySelector("#update").hidden'))
        check('der alte Cache bleibt ganz', page.js(CACHED)[names[0]], cached[names[0]])
        release()
        page.js('window.before = true')
        page.js(UPDATE)
        page.until('!document.querySelector("#update").hidden', 'Hinweis')
        check('Hinweis', page.js('document.querySelector("#update-text").textContent'), 'Neue Version verfügbar')
        check('nicht von selbst neu geladen', page.js('window.before && document.querySelector("#filename").textContent'), 'Geheim.pdf')
        page.js('window.confirm = (text) => { window.asked = text; return false; }; document.querySelector("#update-reload").click()')
        page.until('window.asked', 'Rückfrage')
        check('Rückfrage wegen ungespeicherter Änderungen', page.js('window.asked.includes("nicht gespeichert") && window.before'))
        page.until('!document.querySelector("#update-reload").disabled', 'wieder bedienbar')
        page.js('window.confirm = () => true; document.querySelector("#update-reload").click()')
        page.until('!window.before && document.readyState === "complete"', 'neu geladen')
        check('neue Version läuft', page.js(MARK), 'neu')
        page.until('!document.querySelector("#draft").hidden', 'Arbeitsstand angeboten')
        check('der Arbeitsstand ist noch da', page.js('document.querySelector("#draft-name").textContent'), 'Geheim.pdf')
        current = list(page.js(CACHED))
        check('der alte Cache ist weg', (len(current), current != names), (1, True))

        # --- Auf dem eigenen Rechner: Änderungen sind sofort zu sehen ---
        local = chrome.page(f'http://localhost:{port}/PDF_Tool/')
        local.until(ACTIVE, 'Service Worker auf localhost')
        append('css/app.css', '\n:root { --probe: sofort; }\n')
        local.js('window.before = true')
        local.call('Page.reload', {'ignoreCache': False})
        local.until('!window.before && document.readyState === "complete"', 'neu geladen')
        check('localhost zeigt Änderungen ohne neue Version', local.js(MARK), 'sofort')
        tests = chrome.page(f'http://localhost:{port}/PDF_Tool/tests/index.html?only=coords')
        tests.until('document.body?.dataset.done === "true"', 'Testseite')
        check('Testseite räumt den Service Worker weg', tests.js('''(async () =>
          [(await navigator.serviceWorker.getRegistrations()).length, navigator.serviceWorker.controller, await caches.keys()])()'''), [0, None, []])

        asked = {event['params']['request']['url'] for event in chrome.events if event.get('method') == 'Network.requestWillBeSent'}
        foreign = [one for one in asked if not one.startswith((url, f'http://localhost:{port}/', 'blob:', 'data:'))]
        check('keine Anfrage an fremde Adressen', (len(asked) > 50, foreign), (True, []))
finally:
    server.stop()
    shutil.rmtree(site, ignore_errors=True)
print(f'ALLE BESTANDEN: {passed}')
