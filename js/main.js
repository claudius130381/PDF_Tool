// Einstiegspunkt: verdrahtet die Module; einziger Ort mit globalem Zustand.
import { createState, createStore } from './model.js';
import { openPdf, createViewer } from './viewer.js';
import { MSG } from './messages.js';
import { createToolbar } from './toolbar.js';
import { createSaveSheet } from './savesheet.js';
import { bindHistory, historyShortcut, warnWhenDirty } from './history.js';

const $ = (selector) => document.querySelector(selector);
const container = $('#viewer');
const fileInput = $('#file');

// { store, viewer, pdfs: Map docId -> Ergebnis von openPdf, tool }
let current = null;
let openRequest = 0; // nur die zuletzt gewählte Datei wird angezeigt

// notice: eine Mitteilung statt eines Fehlers.
function showMessage(text, { notice = false } = {}) {
  $('#message').classList.toggle('notice', notice);
  $('#message').setAttribute('role', notice ? 'status' : 'alert');
  $('#message-text').textContent = text;
  $('#message').hidden = !text;
}
$('#message-close').addEventListener('click', () => showMessage(''));

const toolbar = createToolbar($('#tools'), {
  onTool: (name) => { if (current) current.tool = name; },
  onOption: () => {}, // Optionen kommen mit den Werkzeugen
});
const attachHistory = bindHistory({ undo: $('#undo'), redo: $('#redo') });
const saveSheet = createSaveSheet($('#save-sheet'), {
  onDone: (texts) => showMessage(texts.join(' '), { notice: true }),
  onError: (error) => {
    console.warn(error);
    showMessage(MSG.SAVE_FAILED);
  },
});

function showZoom(scale) {
  $('#zoom-level').textContent = `${Math.round(scale * 100)} %`;
}

function close() {
  if (!current) return;
  current.viewer.destroy();
  for (const opened of current.pdfs.values()) opened.pdf.destroy();
  current = null;
}

function show(bytes, name, opened) {
  saveSheet.close();
  close();
  $('#start').hidden = true;
  $('#topbar').hidden = false;
  $('#tools').hidden = false;
  toolbar.setActive('hand');
  toolbar.setOptions('hand');
  container.hidden = false; // vor createViewer, sonst hat er keine Breite
  container.scrollTo(0, 0);
  $('#filename').textContent = name;
  const store = createStore(createState(bytes, name, opened.pageCount));
  const pdfs = new Map([['d1', opened]]);
  const viewer = createViewer(container, store, (docId) => pdfs.get(docId));
  viewer.onScaleChange(showZoom);
  showZoom(viewer.getScale());
  attachHistory(store);
  current = { store, viewer, pdfs, tool: 'hand' };
}

// Bei einem Fehler bleibt alles, wie es war, und die App bedienbar.
async function openFile(file) {
  openRequest += 1;
  const request = openRequest;
  showMessage('');
  let bytes;
  let opened;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    opened = await openPdf(bytes);
  } catch (error) {
    console.warn(error);
    if (request === openRequest) showMessage(MSG[error.code] ?? MSG.NOT_PDF);
    return;
  }
  if (request !== openRequest || (current?.store.get().dirty && !window.confirm(MSG.DISCARD))) {
    opened.pdf.destroy();
    return;
  }
  show(bytes, file.name, opened);
}

$('#open').addEventListener('click', () => fileInput.click());
$('#topbar-open').addEventListener('click', () => fileInput.click());
$('#save').addEventListener('click', () => {
  if (!current) return;
  showMessage('');
  saveSheet.open(current.store);
});
window.addEventListener('keydown', (event) => historyShortcut(event, current?.store));
window.addEventListener('beforeunload', (event) => warnWhenDirty(event, current?.store));
fileInput.addEventListener('change', () => {
  const [file] = fileInput.files;
  fileInput.value = ''; // dieselbe Datei soll erneut wählbar sein
  if (file) openFile(file);
});

// Ziehen und Ablegen. Ohne preventDefault würde der Browser die Datei öffnen.
const hasFiles = (event) => event.dataTransfer?.types.includes('Files');
window.addEventListener('dragover', (event) => {
  if (hasFiles(event)) event.preventDefault();
});
window.addEventListener('drop', (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  const [file] = event.dataTransfer.files;
  if (file) openFile(file);
});

$('#zoom-in').addEventListener('click', () => current?.viewer.setScale(current.viewer.getScale() * 1.25));
$('#zoom-out').addEventListener('click', () => current?.viewer.setScale(current.viewer.getScale() / 1.25));
$('#zoom-fit').addEventListener('click', () => current?.viewer.fitWidth());
