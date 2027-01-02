// Die Liste der Programmdateien in sw.js: vollständig und zur Version passend.
import { test, skip, assert, assertEqual } from './runner.js';
import { ROOT, load, source, text, worker } from './worker-driver.js';

test('Jede Datei der Liste gibt es, ihr Inhalt gehört zu dieser Version', async () => {
  const { PRECACHE } = worker();
  const wrong = [];
  for (const [path, expected] of Object.entries(PRECACHE)) {
    const response = await load(path);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await response.arrayBuffer()));
    const actual = `sha256-${btoa(String.fromCharCode(...digest))}`;
    if (response.status !== 200 || actual !== expected) wrong.push(path);
  }
  assertEqual(wrong, [], 'Seit der letzten Version geändert, bitte „python3 tools/release.py“ ausführen:');
});

// Verweise einer Datei auf andere Programmdateien.
function references(path, content) {
  const found = [];
  const add = (pattern) => { for (const [, ref] of content.matchAll(pattern)) found.push(ref); };
  if (path.endsWith('.html')) add(/<(?:link|script|img)\b[^>]*?\b(?:href|src)="([^"]+)"/g);
  if (path.endsWith('.css')) add(/url\(["']?([^"')]+)|@import\s+["']([^"']+)/g);
  if (/^js\/.*\.js$/.test(path)) {
    add(/\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g);
    add(/\bimport\s*\(?\s*['"]([^'"]+)['"]/g);
    add(/new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g);
  }
  if (path.endsWith('.webmanifest')) found.push(...JSON.parse(content).icons.map(({ src }) => src));
  return found.map((ref) => new URL(ref, new URL(path, ROOT)).href.slice(ROOT.href.length));
}

// Alle Dateien eines Ordners, aus dem Verzeichnis des Testservers.
async function filesIn(folder) {
  const page = new DOMParser().parseFromString(await text(folder), 'text/html');
  const names = [...page.querySelectorAll('li a')].map((a) => decodeURIComponent(a.getAttribute('href')));
  // Nur der Testserver auf dem eigenen Rechner zeigt Verzeichnisse.
  if (names.length === 0 && !['localhost', '127.0.0.1'].includes(location.hostname)) skip('dieser Server zeigt keine Verzeichnisse');
  assert(names.length > 0, `kein Verzeichnis: ${folder}`);
  const files = names.filter((name) => !name.startsWith('.') && !name.endsWith('.md'));
  return (await Promise.all(files.map((name) => (name.endsWith('/') ? filesIn(folder + name) : [folder + name])))).flat();
}

test('Die Liste ist vollständig und enthält nichts Überflüssiges', async () => {
  const { PRECACHE } = worker();
  const graph = new Set();
  const visit = async (path) => {
    if (graph.has(path)) return;
    graph.add(path);
    for (const next of references(path, await text(path))) if (next !== 'sw.js') await visit(next);
  };
  await visit('index.html');
  assert(graph.size > 45 && graph.has('vendor/pdfjs/pdf.worker.min.mjs'), `Verweise nicht gefunden: ${graph.size}`);
  const folders = (await Promise.all(['css/', 'js/', 'vendor/', 'icons/'].map(filesIn))).flat();
  const needed = [...new Set([...graph, ...folders])].sort();
  assertEqual(Object.keys(PRECACHE).sort(), needed);
});

test('Andere Dateien heisst anderer Cache, auch wenn VERSION gleich blieb', () => {
  const { CACHE, PRECACHE, VERSION } = worker();
  assertEqual(worker().CACHE, CACHE);
  const hash = PRECACHE['js/main.js'];
  const changed = worker({ code: source.replace(hash, hash.replace(/.=$/, (end) => (end === 'A=' ? 'E=' : 'A='))) });
  assertEqual(changed.VERSION, VERSION);
  assert(changed.PRECACHE['js/main.js'] !== hash && changed.CACHE !== CACHE, `gleicher Cache: ${changed.CACHE}`);
});
