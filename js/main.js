// Einstiegspunkt: verdrahtet die Module; einziger Ort mit globalem Zustand.
import { createState, createStore } from './model.js';
import { openPdf, createViewer } from './viewer.js';
import { MSG } from './messages.js';

const $ = (selector) => document.querySelector(selector);
const container = $('#viewer');
const fileInput = $('#file');

let current = null; // { store, viewer, pdfs: Map docId -> Ergebnis von openPdf }
let openRequest = 0; // nur die zuletzt gewählte Datei wird angezeigt

function showMessage(text) {
  $('#message').textContent = text;
  $('#message').hidden = !text;
}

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
  close();
  $('#start').hidden = true;
  $('#topbar').hidden = false;
  container.hidden = false; // vor createViewer, sonst hat er keine Breite
  container.scrollTo(0, 0);
  $('#filename').textContent = name;
  const store = createStore(createState(bytes, name, opened.pageCount));
  const pdfs = new Map([['d1', opened]]);
  const viewer = createViewer(container, store, (docId) => pdfs.get(docId));
  viewer.onScaleChange(showZoom);
  showZoom(viewer.getScale());
  current = { store, viewer, pdfs };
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
  if (request !== openRequest) opened.pdf.destroy();
  else show(bytes, file.name, opened);
}

$('#open').addEventListener('click', () => fileInput.click());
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
