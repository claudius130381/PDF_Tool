// Einstiegspunkt: verdrahtet die Module; einziger Ort mit globalem Zustand.
import { createState, createStore } from './model.js';
import { openPdf, createViewer } from './viewer.js';
import { MSG } from './messages.js';
import { createToolbar } from './toolbar.js';
import { createOverlay } from './overlay.js';
import { createTextTool, createMarkTool } from './tools/text.js';
import { createSignatureTool } from './tools/signature.js';
import { createMarkupTools } from './tools/markup.js';
import { createNoteTool } from './tools/note.js';
import { createShapeTools } from './tools/shapes.js';
import { createCloudTool } from './tools/cloud.js';
import { createPhotoTool } from './tools/photo.js';
import { createSaveSheet } from './savesheet.js';
import { bindHistory, historyShortcut, warnWhenDirty } from './history.js';
import { readFields, createForms } from './forms.js';
import { createPagesPanel } from './pagespanel.js';
import { appendPdf } from './append.js';
import { createDrafts, openDraft } from './draft.js';

const $ = (selector) => document.querySelector(selector);
const container = $('#viewer');
const fileInput = $('#file');

// { store, viewer, pdfs: Map docId -> Ergebnis von openPdf, tool, overlay,
//   tools: Name -> Werkzeug mit { options, setOption(key, value) }, forms }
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
  onTool: chooseTool,
  onOption: (key, value) => current?.tools[current.editing ? 'text' : current.tool]?.setOption(key, value),
});

// Offene Eingaben übernehmen.
function commitInput() {
  current?.tools.text.commit();
  current?.tools.note.commit();
  current?.tools.cloud.commit();
}

function chooseTool(name) {
  if (!current) return;
  commitInput();
  current.tool = name;
  current.overlay.toolChanged();
  toolbar.setOptions(name, current.tools[name]?.options);
  if (name === 'signature') current.tools.signature.open();
  else current.tools.signature.reset();
  if (name === 'photo') current.tools.photo.open();
}

// Nimmt nur den eigenen Hinweis wieder weg, keine andere Meldung.
function showHint(text) {
  if (text) showMessage(text, { notice: true });
  else if ($('#message-text').textContent === MSG.SIGNATURE_PLACE) showMessage('');
}

// Auch aus dem Werkzeug Hand heraus lässt sich ein Text bearbeiten (Doppeltipp).
function showEditing(options) {
  const { tool, tools } = current;
  current.editing = options !== null;
  if (options) toolbar.setOptions('text', options, { editing: true, floating: tool !== 'text' });
  else toolbar.setOptions(tool, tools[tool]?.options);
}
const attachHistory = bindHistory({ undo: $('#undo'), redo: $('#redo') });
const saveSheet = createSaveSheet($('#save-sheet'), {
  onDone: (texts) => showMessage(texts.join(' '), { notice: true }),
  onError: (error) => {
    console.warn(error);
    showMessage(error.code === 'PAGES_LOST' ? MSG.PAGES_LOST : MSG.SAVE_FAILED);
  },
});

function showZoom(scale) {
  $('#zoom-level').textContent = `${Math.round(scale * 100)} %`;
}

function close() {
  if (!current) return;
  current.panel.destroy();
  current.tools.text.destroy();
  current.tools.note.destroy();
  current.tools.cloud.destroy();
  current.tools.signature.destroy();
  current.tools.photo.destroy();
  current.forms.destroy();
  current.overlay.destroy();
  current.viewer.destroy();
  for (const opened of current.pdfs.values()) opened.pdf.destroy();
  current = null;
}

// pdfs: zu jedem Dokument von state das Ergebnis von openPdf.
function show(state, pdfs, fields, { restored }) {
  saveSheet.close();
  close();
  $('#start').hidden = true;
  $('#topbar').hidden = false;
  $('#tools').hidden = false;
  toolbar.setActive('hand');
  toolbar.setOptions('hand');
  container.hidden = false; // vor createViewer, sonst hat er keine Breite
  container.scrollTo(0, 0);
  $('#filename').textContent = state.docs.d1.name;
  const store = createStore(state);
  drafts.watch(store, { restored });
  // Verworfene Fotoseiten: ihre Anzeige hält Bilder und einen eigenen Worker.
  store.subscribe(() => {
    for (const [docId, { pdf }] of pdfs) {
      if (store.holdsDoc(docId)) continue;
      pdfs.delete(docId);
      pdf.destroy();
    }
  });
  const viewer = createViewer(container, store, (docId) => pdfs.get(docId), {
    hasInputs: (docId) => docId === 'd1' && fields.length > 0,
  });
  viewer.onScaleChange(showZoom);
  showZoom(viewer.getScale());
  attachHistory(store);
  const overlay = createOverlay(viewer, store, { getTool: () => current?.tool ?? 'hand' });
  const backToHand = () => {
    toolbar.setActive('hand');
    chooseTool('hand');
  };
  const tools = {
    text: createTextTool({ viewer, store, overlay, onEditing: showEditing }),
    mark: createMarkTool({ viewer, store, overlay }),
    ...createMarkupTools({ viewer, store, overlay, getPdfFor: (docId) => pdfs.get(docId) }),
    note: createNoteTool({ viewer, store, overlay }),
    ...createShapeTools({ viewer, store, overlay }),
    cloud: createCloudTool({ viewer, store, overlay }),
    signature: createSignatureTool({
      viewer,
      store,
      overlay,
      fields,
      dialog: $('#signature-sheet'),
      onHint: showHint,
      onNotice: (text) => showMessage(text, { notice: true }),
      onDone: backToHand,
    }),
    photo: createPhotoTool({
      viewer,
      store,
      overlay,
      root: container,
      dialog: $('#photo-sheet'),
      library: $('#photo-files'),
      camera: $('#photo-camera'),
      addDocument: (docId, doc) => pdfs.set(docId, doc),
      onDone: (text) => {
        backToHand();
        showMessage(text); // ohne Text verschwindet die Meldung zur vorigen Auswahl
      },
    }),
  };
  const forms = createForms({
    viewer, store, fields, onSignatureField: (field) => tools.signature.sign(field),
  });
  const panel = createPagesPanel($('#pages-panel'), store, viewer, {
    button: $('#pages'),
    getPdfFor: (docId) => pdfs.get(docId),
    commit: commitInput,
    onMessage: showMessage,
    onAppend: (file, afterPageId, signal) => appendPdf(file, {
      store, afterPageId, signal, addDocument: (docId, doc) => pdfs.set(docId, doc),
    }),
  });
  current = { store, viewer, pdfs, tool: 'hand', editing: false, overlay, tools, forms, panel };
}

// Ohne lesbare Felder bleibt das PDF ansehbar, pdf.js zeichnet sie dann selbst.
const fieldsOf = (opened) => readFields(opened.pdf).catch((error) => {
  console.warn(error);
  return [];
});

// Zeigt das Dokument anstelle des bisherigen, wenn der Benutzer einverstanden ist
// und inzwischen nichts anderes gewählt hat.
function replace(request, state, pdfs, fields, { restored = false } = {}) {
  commitInput(); // eine offene Eingabe zählt als Änderung
  const losing = current?.store.get().dirty || (!restored && drafts.offered());
  if (request !== openRequest || (losing && !window.confirm(MSG.DISCARD))) {
    for (const { pdf } of pdfs.values()) pdf.destroy();
    return;
  }
  show(state, pdfs, fields, { restored });
}

async function restoreDraft() {
  openRequest += 1;
  const request = openRequest;
  const { state, pdfs } = await openDraft();
  replace(request, state, pdfs, await fieldsOf(pdfs.get('d1')), { restored: true });
}

const drafts = createDrafts($('#draft'), {
  commit: commitInput,
  onNotice: (text) => showMessage(text, { notice: true }),
  onRestore: restoreDraft,
});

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
  const fields = await fieldsOf(opened);
  await drafts.ready; // erst dann ist klar, ob etwas verloren ginge
  replace(request, createState(bytes, file.name, opened.pageCount), new Map([['d1', opened]]), fields);
}

$('#open').addEventListener('click', () => fileInput.click());
$('#topbar-open').addEventListener('click', () => fileInput.click());
$('#save').addEventListener('click', () => {
  if (!current) return;
  commitInput();
  showMessage('');
  saveSheet.open(current.store);
});
$('#pages').addEventListener('click', () => current?.panel.toggle());
window.addEventListener('keydown', (event) => historyShortcut(event, current?.store));
window.addEventListener('beforeunload', (event) => {
  commitInput();
  drafts.flush(); // solange die Rückfrage steht, ist noch Zeit
  warnWhenDirty(event, current?.store);
});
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
