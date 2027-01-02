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
import { planFactor } from './cloudpath.js';
import { takeElements } from './export/roundtrip.js';
import { startOffline } from './offline.js';
import { scaleLabel } from './measure.js';
import { createLoupe } from './loupe.js';
import { createPointPicker } from './pointpick.js';
import { createScaleSheet } from './scalesheet.js';

const $ = (selector) => document.querySelector(selector);
const container = $('#viewer');
const fileInput = $('#file');
const DRAFT_WAIT = 2000; // ms, so lange wartet das Öffnen höchstens auf den Zwischenstand

// Während des Aufbaus (show) fehlen noch Teile.
// { store, viewer, pdfs: Map docId -> Ergebnis von openPdf, tool, overlay,
//   tools: Name -> Werkzeug mit { options, setOption(key, value) }, forms,
//   loupe, picker, scaleSheet, optionsKey: was die Leiste vom Werkzeug gerade zeigt }
let current = null;
let leaving = null; // mit diesem Stand darf ohne Rückfrage neu geladen werden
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
  onOption(key, value) {
    if (!current) return;
    if (!current.editing && current.selection) changeSelected(key, value);
    else current.tools[current.editing ? 'text' : current.tool]?.setOption(key, value);
  },
});

// Ein gewähltes Element zeigt seine eigenen Optionen: Farbe, Stärke, Grösse
// lassen sich nachträglich ändern. Typ -> Name der Optionen in toolbar.js.
const EDITABLE = {
  line: 'line', rect: 'rect', ellipse: 'ellipse', ink: 'ink', cloud: 'selected-cloud', text: 'selected-text', mark: 'mark',
  highlight: 'highlight', underline: 'underline', strike: 'strike',
};
const scaleAt = (el) => current.viewer.transformFor(el.pageId)?.scale ?? 1;
const selectedElement = () => current.store.get().elements.find((el) => el.id === current.selection);

// Die Optionen des gewählten Werkzeugs.
function showToolOptions() {
  const values = current.tools[current.tool]?.options;
  current.optionsKey = JSON.stringify(values);
  toolbar.setOptions(current.tool, values);
}

// Die Optionen von «Messen» hängen an der Seite, an der man gerade ist (ihr
// Massstab, ihre Linien): nachführen, sobald sich daran etwas ändert.
function refreshMeasure() {
  if (!current?.tools?.measure || current.tool !== 'measure' || current.editing || current.selection) return;
  if (JSON.stringify(current.tools.measure.options) !== current.optionsKey) showToolOptions();
}

function showSelection(el) {
  if (!current?.tools) return;
  const name = el && EDITABLE[el.type];
  current.selection = name ? el.id : null;
  if (current.editing) return;
  if (!name) {
    showToolOptions();
    return;
  }
  const grow = planFactor(scaleAt(el));
  const values = { color: el.color, kind: el.kind, size: Math.round(el.size / grow) };
  values.width = el.type === 'cloud' ? (el.weight ?? 1) : Math.round(el.width / grow);
  // Mit der Hand schwebt der Streifen: die Seite soll beim Antippen nicht rutschen.
  toolbar.setOptions(name, values, { floating: current.tool === 'hand' });
}

function changeSelected(key, value) {
  const el = selectedElement();
  if (!el) return;
  const grow = planFactor(scaleAt(el)); // wie beim Setzen: auf grossen Plänen grösser
  let patch = { [key]: value };
  if (key === 'size') patch = { size: Math.round(value * grow) };
  else if (key === 'width' && el.type === 'cloud') patch = { width: (el.width / (el.weight ?? 1)) * value, weight: value };
  else if (key === 'width') patch = { width: value * grow };
  current.store.dispatch({ type: 'updateElement', id: el.id, patch, coalesceKey: `restyle:${el.id}:${key}` });
}

// Offene Eingaben übernehmen.
function commitInput() {
  current?.tools.text.commit();
  current?.tools.note.commit();
  current?.tools.cloud.commit();
}

function chooseTool(name) {
  if (!current) return;
  commitInput();
  current.scaleSheet?.cancel(); // Punkte fürs Kalibrieren gehören zum alten Werkzeug
  current.tool = name;
  current.overlay.toolChanged();
  showToolOptions();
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
  else if (current.selection && selectedElement()) showSelection(selectedElement());
  else showToolOptions();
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

// Auch ein erst halb aufgebautes Dokument: was fehlt, wird übergangen.
function close() {
  if (!current) return;
  const { panel, tools, forms, scaleSheet, picker, loupe, overlay, viewer, pdfs } = current;
  for (const part of [panel, ...Object.values(tools), forms, scaleSheet, picker, loupe, overlay, viewer]) {
    try {
      part?.destroy?.();
    } catch (error) {
      console.warn(error);
    }
  }
  for (const opened of pdfs.values()) opened.pdf.destroy();
  current = null;
}

function showStart() {
  close();
  drafts.release();
  container.replaceChildren();
  container.hidden = true;
  $('#topbar').hidden = true;
  $('#tools').hidden = true;
  $('#start').hidden = false;
}

// pdfs: zu jedem Dokument von state das Ergebnis von openPdf. Scheitert der
// Aufbau, steht danach wieder die Startseite da, und ein Angebot, den letzten
// Arbeitsstand wiederherzustellen, gilt weiter.
function show(state, pdfs, fields, { restored }) {
  saveSheet.close();
  close();
  try {
    build(state, pdfs, fields);
  } catch (error) {
    current ??= { pdfs, tools: {} };
    showStart();
    throw error;
  }
  drafts.watch(current.store, { restored });
}

// Bis das Werkzeug «Messen» gebaut ist (js/tools/measure.js): seine Optionen in der
// Leiste. Massstab und Einrasten gelten der Seite, an der man gerade ist.
function measureOptions({ store, viewer, picker, sheet }) {
  const chosen = { kind: 'distance', color: [0.85, 0, 0], width: 1, snap: true };
  const lines = new Map(); // pageId -> 'some' | 'none' | 'tooMany', sobald gelesen
  const here = () => viewer.currentPlace().pageId;
  // Liest die Linien der Seite beim ersten Mal; bis dahin null.
  function linesOf(pageId) {
    if (!lines.has(pageId)) {
      lines.set(pageId, null);
      picker.linesOf(pageId).then(({ size, tooMany }) => {
        lines.set(pageId, tooMany ? 'tooMany' : size > 0 ? 'some' : 'none');
        refreshMeasure();
      });
    }
    return lines.get(pageId);
  }
  return {
    get options() {
      const pageId = here();
      const scale = store.get().pages.find((page) => page.id === pageId)?.scale;
      return { ...chosen, scale: scale ? scaleLabel(scale) : null, lines: linesOf(pageId) };
    },
    isSnapOn: () => chosen.snap,
    setOption(key, value) {
      if (key === 'scale' || key === 'correct') {
        // Danach sind die Knöpfe womöglich neu gebaut: der Fokus gehört wieder dem Massstab.
        sheet.open(here(), { correct: key === 'correct' }).then(() => {
          if (current?.tools?.measure === this && current.tool === 'measure') $('.tool-options [data-option="scale"]')?.focus();
        });
        return;
      }
      if (key !== 'snap') chosen[key] = value;
      else if (linesOf(here()) === 'none') showMessage(MSG.SNAP_NO_LINES, { notice: true });
      else if (linesOf(here()) === 'tooMany') showMessage(MSG.SNAP_TOO_MANY, { notice: true });
      else chosen.snap = !chosen.snap;
      refreshMeasure();
    },
  };
}

function build(state, pdfs, fields) {
  $('#start').hidden = true;
  $('#topbar').hidden = false;
  $('#tools').hidden = false;
  toolbar.setActive('hand');
  toolbar.setOptions('hand');
  container.hidden = false; // vor createViewer, sonst hat er keine Breite
  container.scrollTo(0, 0);
  $('#filename').textContent = state.docs.d1.name;
  const store = createStore(state);
  // Verworfene Fotoseiten: ihre Anzeige hält Bilder und einen eigenen Worker.
  store.subscribe(() => {
    for (const [docId, { pdf }] of pdfs) {
      if (store.holdsDoc(docId)) continue;
      pdfs.delete(docId);
      pdf.destroy();
    }
  });
  const tools = {};
  current = { store, pdfs, tool: 'hand', editing: false, tools };
  const viewer = createViewer(container, store, (docId) => pdfs.get(docId), {
    hasInputs: (docId) => docId === 'd1' && fields.length > 0,
  });
  current.viewer = viewer;
  viewer.onScaleChange(showZoom);
  showZoom(viewer.getScale());
  attachHistory(store);
  const overlay = createOverlay(viewer, store, { getTool: () => current?.tool ?? 'hand', onSelect: showSelection });
  current.overlay = overlay;
  const backToHand = () => {
    toolbar.setActive('hand');
    chooseTool('hand');
  };
  // Einzeln, damit sich bei einem Fehler die schon erstellten abbauen lassen.
  tools.text = createTextTool({ viewer, store, overlay, onEditing: showEditing });
  tools.mark = createMarkTool({ viewer, store, overlay });
  Object.assign(tools, createMarkupTools({ viewer, store, overlay, getPdfFor: (docId) => pdfs.get(docId) }));
  tools.note = createNoteTool({ viewer, store, overlay });
  Object.assign(tools, createShapeTools({ viewer, store, overlay }));
  tools.cloud = createCloudTool({ viewer, store, overlay });
  // Je Dokument neu: der Punktwähler merkt sich die Linien je Seite.
  current.loupe = createLoupe(document.body, viewer);
  current.picker = createPointPicker({
    viewer,
    loupe: current.loupe,
    getPdfPage: (pageId) => {
      const page = store.get().pages.find((one) => one.id === pageId);
      return pdfs.get(page.docId).pdf.getPage(page.srcIndex + 1);
    },
    isSnapOn: () => tools.measure.isSnapOn(),
  });
  current.scaleSheet = createScaleSheet({
    dialog: $('#scale-sheet'), bar: $('#scale-pick'), store, viewer, picker: current.picker, overlay,
  });
  tools.measure = measureOptions({ store, viewer, picker: current.picker, sheet: current.scaleSheet });
  store.subscribe(refreshMeasure);
  tools.signature = createSignatureTool({
    viewer,
    store,
    overlay,
    fields,
    dialog: $('#signature-sheet'),
    onHint: showHint,
    onNotice: (text) => showMessage(text, { notice: true }),
    onDone: backToHand,
  });
  tools.photo = createPhotoTool({
    viewer,
    store,
    overlay,
    root: container,
    dialog: $('#photo-sheet'),
    library: $('#photo-files'),
    camera: $('#photo-camera'),
    fields,
    addDocument: (docId, doc) => pdfs.set(docId, doc),
    onDone: (text) => {
      backToHand();
      showMessage(text); // ohne Text verschwindet die Meldung zur vorigen Auswahl
    },
  });
  current.forms = createForms({
    viewer,
    store,
    fields,
    onSignatureField: (field) => tools.signature.sign(field),
    onPhotoField: (field) => tools.photo.intoFrame(field),
  });
  current.panel = createPagesPanel($('#pages-panel'), store, viewer, {
    button: $('#pages'),
    getPdfFor: (docId) => pdfs.get(docId),
    commit: commitInput,
    onMessage: showMessage,
    onAppend: (file, afterPageId, signal) => appendPdf(file, {
      store, afterPageId, signal, addDocument: (docId, doc) => pdfs.set(docId, doc),
    }),
  });
}

// Ohne lesbare Felder bleibt das PDF ansehbar, pdf.js zeichnet sie dann selbst.
// source wird nur hier gebraucht und danach freigegeben.
function fieldsOf(opened) {
  const { pdf, source } = opened;
  opened.source = null;
  return readFields(pdf, source).catch((error) => {
    console.warn(error);
    return [];
  });
}

// Zeigt das Dokument anstelle des bisherigen, wenn der Benutzer einverstanden ist
// und inzwischen nichts anderes gewählt hat. Liefert, ob es angezeigt wird.
function replace(request, state, pdfs, fields, { restored = false } = {}) {
  let lost = false;
  try {
    commitInput(); // eine offene Eingabe zählt als Änderung
  } catch (error) {
    console.warn(error);
    lost = true; // sie liess sich nicht übernehmen und ginge verloren
  }
  const losing = lost || current?.store.get().dirty || (!restored && drafts.offered());
  if (request !== openRequest || (losing && !window.confirm(MSG.DISCARD))) {
    for (const { pdf } of pdfs.values()) pdf.destroy();
    return false;
  }
  show(state, pdfs, fields, { restored });
  return true;
}

async function restoreDraft() {
  openRequest += 1;
  const request = openRequest;
  const { state, pdfs, dropped } = await openDraft();
  const shown = replace(request, state, pdfs, await fieldsOf(pdfs.get('d1')), { restored: true });
  if (shown && dropped > 0) showMessage(MSG.DRAFT_DROPPED(dropped), { notice: true });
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
    opened = await openPdf(bytes, { keepSource: true });
  } catch (error) {
    console.warn(error);
    if (request === openRequest) showMessage(MSG[error.code] ?? MSG.NOT_PDF);
    return;
  }
  // Markierungen aus einer früher hier gespeicherten Datei werden wieder Elemente.
  let elements = [];
  try {
    const taken = await takeElements(opened.source);
    if (taken) {
      const again = await openPdf(taken.bytes, { keepSource: true });
      await opened.pdf.destroy();
      [bytes, opened, elements] = [taken.bytes, again, taken.elements];
    }
  } catch (error) {
    console.warn(error); // dann bleiben sie sichtbar, aber fest
    try {
      opened = await openPdf(bytes, { keepSource: true }); // source ist womöglich schon verändert
    } catch (failed) {
      console.warn(failed);
      if (request === openRequest) showMessage(MSG.NOT_PDF);
      return;
    }
  }
  const fields = await fieldsOf(opened);
  // Erst dann ist klar, ob etwas verloren ginge. Antwortet der Speicher nicht, geht
  // es ohne: was sich später findet, wird weiter angeboten und nicht überschrieben.
  await Promise.race([drafts.ready, new Promise((resolve) => setTimeout(resolve, DRAFT_WAIT))]);
  try {
    replace(request, { ...createState(bytes, file.name, opened.pageCount), elements }, new Map([['d1', opened]]), fields);
  } catch (error) {
    console.warn(error);
    showMessage(MSG.OPEN_FAILED);
  }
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
  try {
    commitInput();
  } finally {
    drafts.flush(); // solange die Rückfrage steht, ist noch Zeit
    if (!current || current.store.get() !== leaving) warnWhenDirty(event, current?.store);
  }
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

// Beim Blättern wechselt die Seite, an der man ist.
let measureQueued = false;
container.addEventListener('scroll', () => {
  if (measureQueued || current?.tool !== 'measure') return;
  measureQueued = true;
  requestAnimationFrame(() => {
    measureQueued = false;
    refreshMeasure();
  });
}, { passive: true });

$('#zoom-in').addEventListener('click', () => current?.viewer.setScale(current.viewer.getScale() * 1.25));
$('#zoom-out').addEventListener('click', () => current?.viewer.setScale(current.viewer.getScale() / 1.25));
$('#zoom-fit').addEventListener('click', () => current?.viewer.fitWidth());

// Für eine neue Version neu laden: nie ohne Einverständnis, wenn etwas ungespeichert ist.
async function agreeToReload() {
  commitInput();
  const state = current?.store.get();
  if (state?.dirty && !window.confirm(MSG.UPDATE_UNSAVED)) return false;
  await Promise.race([drafts.flush(), new Promise((resolve) => setTimeout(resolve, DRAFT_WAIT))]);
  leaving = state ?? null;
  return true;
}
startOffline($('#update'), { agree: agreeToReload });
