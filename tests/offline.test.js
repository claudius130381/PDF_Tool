// Offline: Service Worker, Manifest, Hinweis auf neue Versionen.
import { test, assert, assertEqual } from './runner.js';
import { canRegister, watchUpdates } from '../js/offline.js';
import { MSG } from '../js/messages.js';
import { openInApp, loadApp, until } from './app-driver.js';
import { makeTextPdf } from './fixtures.js';
import { load, text, worker } from './worker-driver.js';

test('Installieren lädt genau die Liste, am Zwischenspeicher vorbei und geprüft', async () => {
  const w = worker();
  await w.fire('install');
  assert(w.CACHE.startsWith(`pdfwerkzeug-v${w.VERSION}-`), w.CACHE);
  assertEqual(w.asked.map(({ url, cache, integrity }) => [url, cache, integrity]),
    Object.entries(w.PRECACHE).map(([path, hash]) => [w.base + path, 'no-cache', hash]));
  assertEqual(w.calls, [], 'wartet, bis der Benutzer neu lädt:');
  await w.fire('message', { data: 'SKIP_WAITING' });
  assertEqual(w.calls, ['skipWaiting']);
});

test('Aktivieren löscht nur die eigenen alten Caches', async () => {
  const w = worker();
  for (const name of ['pdfwerkzeug-v0', w.CACHE, 'andere-app-v1']) w.stores.set(name, new Map());
  await w.fire('activate');
  assertEqual([...w.stores.keys()], [w.CACHE, 'andere-app-v1']);
});

for (const base of ['https://example.test/PDF_Tool/', 'https://example.test/']) {
  test(`Eigene Dateien kommen aus dem Cache, auch offline (${new URL(base).pathname})`, async () => {
    const w = worker({ base });
    await w.fire('install');
    for (const path of ['', 'index.html']) {
      assertEqual(await w.get(path, { mode: 'navigate' }), `Cache: ${base}index.html`);
    }
    assertEqual(await w.get('?x=1', { mode: 'navigate' }), `Cache: ${base}index.html`);
    for (const path of Object.keys(w.PRECACHE)) assertEqual(await w.get(path), `Cache: ${base}${path}`);
    assertEqual(w.calls, []);
  });
}

test('Alles andere fasst der Service Worker nicht an', async () => {
  const w = worker();
  await w.fire('install');
  const before = w.stores.get(w.CACHE).size;
  for (const path of ['vendor/pdfjs/standard_fonts/x.pfb', 'tests/index.html', 'sw.js', 'README.md', '../andere/index.html',
    'https://fremd.test/PDF_Tool/index.html', 'js/main.js?x=1', 'toString']) {
    assertEqual(await w.get(path), 'nicht zuständig', path);
  }
  assertEqual(await w.get('index.html', { method: 'POST' }), 'nicht zuständig');
  assertEqual([w.stores.get(w.CACHE).size, w.calls], [before, []]);
});

test('Fehlt eine Datei im Cache, kommt sie aus dem Netz und wird nicht gemerkt', async () => {
  const w = worker({ online: { 'js/main.js': 'Netz' } });
  assertEqual(await w.get('js/main.js'), 'Netz');
  assertEqual(w.stores.size, 0);
});

test('Auf dem eigenen Rechner gilt zuerst das Netz, damit nichts Altes erscheint', async () => {
  const w = worker({ base: 'http://localhost:8000/', online: { 'js/main.js': 'frisch' } });
  await w.fire('install');
  assertEqual(await w.get('js/main.js'), 'frisch');
  assertEqual(await w.get('css/app.css'), 'Cache: http://localhost:8000/css/app.css');
});

// --- Anmelden ---

test('Angemeldet wird nur über https oder auf dem eigenen Rechner', () => {
  const at = (protocol, hostname = 'example.test') => canRegister({ protocol, hostname });
  assertEqual([at('https:'), at('http:', 'localhost'), at('http:', '127.0.0.1')], [true, true, true]);
  assertEqual([at('http:'), at('about:', ''), at('file:', '')], [false, false, false]);
});

test('Auf den Testseiten läuft kein Service Worker', async () => {
  const app = await loadApp({ width: 800, height: 600 });
  assertEqual(canRegister(app.win.location), false);
  app.remove();
  assertEqual([(await navigator.serviceWorker.getRegistrations()).length, navigator.serviceWorker.controller, await caches.keys()], [0, null, []]);
});

// --- Hinweis auf eine neue Version ---

class FakeWorker extends EventTarget {
  constructor(state) { super(); Object.assign(this, { state, messages: [] }); }
  postMessage(data) { this.messages.push(data); }
  become(state) { this.state = state; this.dispatchEvent(new Event('statechange')); }
}

async function notice({ waiting = null, active = new FakeWorker('activated'), installing = null, controller = active, agree = () => true } = {}) {
  const html = new DOMParser().parseFromString(await text('index.html'), 'text/html');
  const root = document.importNode(html.querySelector('#update'), true);
  document.body.append(root);
  const registration = Object.assign(new EventTarget(), { waiting, active, installing });
  const container = Object.assign(new EventTarget(), { controller });
  const log = [];
  watchUpdates(root, { registration, container, agree, reload: () => log.push('neu geladen'), patience: 50 });
  return { root, registration, container, log, button: (id) => root.querySelector(id), remove: () => root.remove() };
}

// Wie der Browser: erst installing, dann waiting.
function arrive(n) {
  const next = new FakeWorker('installing');
  n.registration.installing = next;
  n.registration.dispatchEvent(new Event('updatefound'));
  n.registration.installing = null;
  n.registration.waiting = next;
  next.become('installed');
  return next;
}

test('Neue Version: erst der Hinweis, neu geladen wird nur auf Wunsch', async () => {
  const n = await notice();
  assertEqual(n.root.hidden, true);
  const next = arrive(n);
  assertEqual([n.root.hidden, n.root.textContent.includes(MSG.UPDATE_READY), n.log, next.messages], [false, true, [], []]);
  n.button('#update-reload').click();
  await until(() => next.messages.length > 0, 'gefragt');
  assertEqual([next.messages, n.log], [['SKIP_WAITING'], []]);
  next.become('activated');
  await until(() => n.log.length > 0, 'neu geladen');
  next.become('redundant');
  assertEqual(n.log, ['neu geladen']);
  n.remove();
});

test('Neue Version: wartet schon beim Start, „Später“ blendet aus', async () => {
  const n = await notice({ waiting: new FakeWorker('installed') });
  assertEqual(n.root.hidden, false);
  n.button('#update-later').click();
  assertEqual([n.root.hidden, n.log], [true, []]);
  arrive(n);
  assertEqual(n.root.hidden, false);
  n.remove();
});

test('Neue Version: kein Hinweis bei der ersten Installation', async () => {
  const n = await notice({ active: null, controller: null });
  arrive(n);
  assertEqual(n.root.hidden, true);
  n.remove();
});

test('Neue Version: ohne Einverständnis passiert nichts', async () => {
  const waiting = new FakeWorker('installed');
  const n = await notice({ waiting, agree: async () => false });
  n.button('#update-reload').click();
  await new Promise((resolve) => setTimeout(resolve, 80));
  assertEqual([n.log, waiting.messages, n.root.hidden, n.button('#update-reload').disabled], [[], [], false, false]);
  n.remove();
});

test('Neue Version: antwortet sie nicht, wird trotzdem neu geladen', async () => {
  const n = await notice({ waiting: new FakeWorker('installed') });
  n.button('#update-reload').click();
  await until(() => n.log.length > 0, 'neu geladen', 2000);
  n.remove();
});

test('Neue Version in einem anderen Tab übernommen: hier nur der Hinweis', async () => {
  const n = await notice();
  n.container.dispatchEvent(new Event('controllerchange'));
  assertEqual([n.root.hidden, n.log], [false, []]);
  n.button('#update-reload').click();
  await until(() => n.log.length > 0, 'neu geladen');
  n.remove();
});

test('390 px: der Hinweis stört nicht und ist gut zu treffen', async () => {
  const app = await openInApp(await makeTextPdf(1), { width: 390, height: 800 });
  const band = app.doc.querySelector('#update');
  assertEqual(band.hidden, true);
  band.hidden = false;
  for (const button of band.querySelectorAll('button')) {
    const box = button.getBoundingClientRect();
    assert(box.width >= 44 && box.height >= 44 && box.right <= 390, `${button.id}: ${box.width}×${box.height}`);
  }
  assert(band.getBoundingClientRect().height <= 60, `zu hoch: ${band.getBoundingClientRect().height}`);
  assert(band.getBoundingClientRect().top >= app.doc.querySelector('#topbar').getBoundingClientRect().bottom - 1, 'verdeckt die Leiste');
  app.remove();
});

// --- Manifest und Kopf der Seite ---

async function pixels(path) {
  const image = await createImageBitmap(await (await load(path)).blob());
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

const opaque = ({ data }) => data.every((value, i) => i % 4 !== 3 || value === 255);

test('Manifest: Felder, Symbole in der angegebenen Grösse', async () => {
  const manifest = JSON.parse(await text('manifest.webmanifest'));
  const { icons, ...fields } = manifest;
  assertEqual(fields, {
    name: 'PDF-Werk',
    short_name: 'PDF-Werk',
    description: 'PDFs ausfüllen, unterschreiben und kommentieren. Alles bleibt auf dem Gerät.',
    lang: 'de',
    start_url: './',
    scope: './',
    display: 'standalone',
    background_color: '#F4F6F8',
    theme_color: '#16324F',
  });
  assertEqual(icons.map(({ sizes, purpose }) => [sizes, purpose]), [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]);
  for (const { src, sizes, type } of icons) {
    const image = await pixels(src);
    assertEqual([`${image.width}x${image.height}`, type], [sizes, 'image/png'], src);
    if (src.includes('maskable')) assert(opaque(image), 'maskable durchsichtig');
  }
});

test('Maskierbares Symbol: das Zeichen liegt in den inneren 80 %', async () => {
  const { width, data } = await pixels('icons/icon-maskable-512.png');
  const [r, g, b] = data;
  let farthest = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (Math.abs(data[i] - r) + Math.abs(data[i + 1] - g) + Math.abs(data[i + 2] - b) < 24) continue;
    const [x, y] = [(i / 4) % width, Math.floor(i / 4 / width)];
    farthest = Math.max(farthest, Math.hypot(x - width / 2, y - width / 2));
  }
  assert(farthest > 100 && farthest <= width * 0.4, `Abstand ${farthest}`);
});

test('iPhone: Symbol deckend, Angaben für den Home-Bildschirm', async () => {
  const icon = await pixels('icons/apple-touch-icon.png');
  assertEqual([icon.width, icon.height, opaque(icon)], [180, 180, true]);
  const html = new DOMParser().parseFromString(await text('index.html'), 'text/html');
  const meta = (name) => html.querySelector(`meta[name="${name}"]`)?.content;
  assertEqual([meta('apple-mobile-web-app-capable'), meta('mobile-web-app-capable'), meta('apple-mobile-web-app-title'),
    meta('apple-mobile-web-app-status-bar-style')], ['yes', 'yes', 'PDF-Werk', 'default']);
  assert(meta('viewport').includes('viewport-fit=cover'), 'viewport-fit fehlt');
  for (const el of html.querySelectorAll('[href], [src]')) {
    assert(!/^(\/|[a-z]+:)/i.test(el.getAttribute('href') ?? el.getAttribute('src')), `nicht relativ: ${el.outerHTML}`);
  }
});
