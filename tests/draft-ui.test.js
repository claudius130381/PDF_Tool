// Zwischenstand in der echten App: sichern, „Neustart“, wiederherstellen.
import { test, assert, assertEqual } from './runner.js';
import { loadApp, chooseFile, openInApp, dropDatabase, until, fullyInWidth } from './app-driver.js';
import { driver } from './shapes-driver.js';
import {
  makeFormPdf, makeTextPdf, makeHeaderlessPdf, makePhoto, afterStart, gpsSegment,
} from './fixtures.js';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { useDatabase, loadDraft, draftInfo, saveDraft } from '../js/storage.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';

const DB = 'pdfwerkzeug-test-draft-ui';
const SIZE = { width: 1000, height: 1700, database: DB };
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const pdfFile = (bytes, name = 'a.pdf') => new File([bytes], name, { type: 'application/pdf' });

function appDriver(app) {
  const a = driver(app);
  const { $, all, win, doc } = a;
  return Object.assign(a, {
    band: () => $('#draft'),
    note: () => $('#draft-note').textContent,
    async opensNew(pages = 2) {
      await chooseFile(a, pdfFile(await makeTextPdf(pages), 'neu.pdf'));
      await until(() => $('#filename').textContent === 'neu.pdf' && $('canvas.base')?.width > 0, 'neues PDF');
    },
    message: () => ($('#message').hidden ? '' : $('#message-text').textContent),
    // Setzt ein Häkchen auf die erste Seite.
    async mark(u = 0.5, v = 0.3) {
      a.tool('mark'); // übernimmt offene Eingaben
      const count = a.elements().length;
      const box = a.pageBox();
      a.hand.tap([box.left + u * box.width, box.top + v * box.height]);
      await until(() => a.elements().length === count + 1, 'Häkchen');
      a.tool('hand');
    },
    hide() {
      Object.defineProperty(doc, 'visibilityState', { value: 'hidden', configurable: true });
      doc.dispatchEvent(new win.Event('visibilitychange'));
      delete doc.visibilityState;
    },
    async choose(input, file) {
      const transfer = new win.DataTransfer();
      transfer.items.add(new win.File([await file.arrayBuffer()], file.name, { type: file.type }));
      $(input).files = transfer.files;
      $(input).dispatchEvent(new win.Event('change'));
    },
    // Exportiert über die App. Ohne keep bricht das Ablegen ab und der Stand bleibt ungespeichert.
    async save({ keep = false } = {}) {
      let saved = null;
      // Gleiche Zeit und gleiche Zufallszahlen, damit sich zwei Exporte vergleichen lassen.
      const [RealDate, random] = [win.Date, win.Math.random];
      let seed = 1;
      win.Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      win.Date = class extends RealDate { constructor(...args) { super(...(args.length > 0 ? args : [1.8e12])); } };
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({
        write: async (data) => { saved = data; if (!keep) throw new Error('Test bricht ab'); },
        close: async () => {},
        abort: async () => {},
      }) });
      $('#save').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      win.Date = RealDate;
      win.Math.random = random;
      if (!$('#message').hidden) $('#message-close').click();
      return new Uint8Array(saved);
    },
    async restore() {
      await until(() => !a.band().hidden, 'Band');
      $('#draft-restore').click();
      await until(() => a.band().hidden, 'wiederhergestellt');
      await until(() => $('canvas.base')?.width > 0, 'gezeichnet');
    },
    // Ohne Vergrösserung: die passt sich beim Öffnen neu an.
    shownPages: () => all('#viewer .page').map((el) => (
      [el.dataset.pageId, (parseFloat(el.style.width) / parseFloat(el.style.height)).toFixed(2)])),
    drawn: () => all('.overlay .element').map((el) => [el.closest('.page').dataset.pageId, el.querySelectorAll('*').length]),
  });
}

const saved = (after = 0) => until2(async () => ((await draftInfo())?.savedAt ?? 0) > after, 'gesichert');
async function until2(condition, what, timeout = 15_000) {
  const end = Date.now() + timeout;
  while (!await condition()) {
    if (Date.now() > end) throw new Error(`Zeitüberschreitung: ${what}`);
    await wait(50);
  }
}

// start(size?) startet die App auf der Testdatenbank, open(bytes, …) öffnet darin ein PDF.
function draftTest(name, body) {
  test(name, async () => {
    await dropDatabase(DB);
    useDatabase(DB);
    const running = new Set();
    const track = (app) => {
      const a = appDriver(app);
      running.add(a);
      const { remove } = app;
      a.remove = () => { running.delete(a); remove(); };
      return a;
    };
    try {
      await body({
        start: async (size) => track(await loadApp({ ...SIZE, ...size })),
        open: async (bytes, size) => track(await openInApp(bytes, { ...SIZE, ...size })),
      });
    } finally {
      for (const a of [...running]) a.remove();
      useDatabase('pdfwerkzeug');
      await dropDatabase(DB);
    }
  });
}

draftTest('Alles bearbeitet, Neustart, wiederhergestellt: gleicher Stand, gleiches PDF', async ({ open, start }) => {
  const a = await open(await makeFormPdf(), { name: 'Formular.pdf' });
  const { $ } = a;
  const at = (u, v) => { const box = a.pageBox(); return [box.left + u * box.width, box.top + v * box.height]; };
  const drag = async (tool, from, to) => {
    a.tool(tool);
    const count = a.elements().length;
    a.hand.drag(at(...from), at(...to));
    await until(() => a.elements().length > count || (tool === 'cloud' && $('.text-editor')), tool);
  };
  // Formular
  const field = a.all('.formLayer input')[0];
  field.focus();
  field.value = 'Zoë Müller';
  field.dispatchEvent(new a.win.Event('input', { bubbles: true }));
  field.blur();
  // Text, Häkchen, Bemerkung
  a.tool('text');
  a.hand.tap(at(0.1, 0.55));
  $('.text-editor').value = 'Freier Text';
  await a.mark(0.2, 0.62);
  a.tool('note');
  a.hand.tap(at(0.3, 0.62));
  await until(() => $('.note-bubble textarea'), 'Blase');
  $('.note-bubble textarea').value = 'Bemerkung';
  // Formen; Markierungen ziehen über Text der Seite
  await drag('line', [0.1, 0.66], [0.3, 0.7]);
  await drag('arrow', [0.4, 0.66], [0.6, 0.7]);
  await drag('rect', [0.1, 0.72], [0.3, 0.76]);
  await drag('ellipse', [0.4, 0.72], [0.6, 0.76]);
  await drag('ink', [0.7, 0.66], [0.9, 0.76]);
  await drag('highlight', [0.085, 0.05], [0.25, 0.05]);
  await drag('underline', [0.085, 0.05], [0.25, 0.05]);
  await drag('strike', [0.085, 0.05], [0.25, 0.05]);
  await drag('cloud', [0.1, 0.8], [0.4, 0.88]);
  $('.text-editor').value = 'geändert';
  // Unterschrift
  a.tool('signature');
  await until(() => $('#signature-sheet').open, 'Blatt');
  const pad = $('#sig-pad').getBoundingClientRect();
  a.hand.drag([pad.left + 20, pad.top + 20], [pad.right - 20, pad.bottom - 20]);
  $('#sig-accept').click();
  await until(() => !$('#signature-sheet').open, 'Blatt zu');
  a.hand.tap(at(0.7, 0.82));
  // Ein Original-Foto mit Aufnahmeort, hochkant aufgenommen
  const photo = new File([afterStart(await makePhoto(600, 400), gpsSegment(6))], 'foto.jpg', { type: 'image/jpeg' });
  const photos = async (files, click) => {
    for (const file of files) await a.choose('#photo-files', file);
    await until(() => !$('#photo-insert').disabled, 'Fotos gelesen');
    click();
    $('#photo-insert').click();
    await until(() => !$('#photo-sheet').open, 'eingefügt');
  };
  await photos([photo], () => $('[data-quality="original"]').click());
  // Fotoseiten mit Bildunterschrift
  const big = new File([await makePhoto(2600, 1950)], 'gross.jpg', { type: 'image/jpeg' });
  await photos([big], () => {
    $('[data-quality="original"]').click();
    $('[data-target="pages"]').click();
    $('.photo-caption').value = 'Nordfassade';
    $('.photo-caption').dispatchEvent(new a.win.Event('input', { bubbles: true }));
  });
  // Seiten: anhängen, drehen, löschen, verschieben
  $('#pages').click();
  await a.choose('#pages-panel input[type="file"]', pdfFile(await makeTextPdf(3), 'b.pdf'));
  await until(() => a.all('#viewer .page').length === 6, 'angehängt');
  const act = (i, name) => a.all('#pages-panel li')[i].querySelector(`[data-act="${name}"]`).click();
  const acts = a.all('#pages-panel li')[0].querySelectorAll('[data-act]');
  const [names, before] = [[...acts].map((b) => b.dataset.act), a.shownPages().map(([id]) => id)];
  const named = (pattern) => names.find((name) => pattern.test(name));
  act(0, named(/right/));
  act(3, named(/left/));
  act(5, named(/remove|delete/));
  act(1, named(/down/));
  assert(a.shownPages().length === 5 && a.shownPages()[1][0] !== before[1], 'Seiten nicht verändert');
  $('#pages').click();

  const types = new Set();
  const order = a.shownPages().map(([id]) => id).join();
  a.hide();
  // Womöglich war er eben schon von selbst gesichert.
  let first = null;
  await until2(async () => {
    first = await loadDraft();
    return first?.state.pages.map(({ id }) => id).join() === order;
  }, 'gesichert');
  for (const el of first.state.elements) types.add(el.type);
  assertEqual([...types].sort(), ['cloud', 'ellipse', 'highlight', 'image', 'ink', 'line', 'mark', 'note', 'rect', 'signature', 'strike', 'text', 'underline']);
  assertEqual([first.state.formValues, Object.keys(first.state.docs).length, first.state.elements.some((el) => el.text === 'Nordfassade')],
    [{ Name: 'Zoë Müller' }, 3, true]);
  const was = { pages: a.shownPages(), drawn: a.drawn(), pdf: await a.save() };
  assertEqual((await draftInfo()).savedAt, first.savedAt); // nicht gespeichert, also noch da
  a.remove();

  const b = await start();
  assertEqual([b.$('#start').hidden, b.$('#topbar').hidden], [false, true]);
  await b.restore();
  assertEqual([b.$('#start').hidden, b.$('#filename').textContent, b.$('#undo').disabled, b.$('#redo').disabled],
    [true, 'Formular.pdf', true, true]);
  assertEqual(b.shownPages(), was.pages);
  assertEqual(b.drawn(), was.drawn);
  assertEqual(b.all('.formLayer input')[0].value, 'Zoë Müller');
  const leaving = new b.win.Event('beforeunload', { cancelable: true });
  b.win.dispatchEvent(leaving);
  assertEqual(leaving.defaultPrevented, true); // gilt als ungespeichert
  const pdf = await b.save();
  assert(pdf.length === was.pdf.length && pdf.every((value, i) => value === was.pdf[i]), 'exportiertes PDF weicht ab');

  // Der lebende Stand, nochmals gesichert, ist derselbe.
  await b.mark();
  b.$('#undo').click();
  b.hide();
  let again = null;
  await until2(async () => {
    again = await loadDraft();
    return again.savedAt > first.savedAt && again.state.elements.length === first.state.elements.length;
  }, 'nochmals gesichert');
  assertEqual(again.state, first.state);

  // Die Fotoseite zeigt das Foto aus den vollen Bytes.
  const photoPage = first.state.pages.find(({ docId }) => docId.startsWith('photos')).id;
  const view = b.$(`.page[data-page-id="${photoPage}"]`);
  view.scrollIntoView();
  const canvas = () => view.querySelector('canvas.base'); // wird beim Zeichnen ersetzt
  await until(() => canvas().width > 0, 'Fotoseite');
  const { width, height } = canvas();
  const [red, , blue] = canvas().getContext('2d').getImageData(width >> 1, height >> 1, 1, 1).data;
  assert(red < 200 && blue > red, `Mitte der Fotoseite: ${red}, ${blue}`);
});

draftTest('Band: Datum, Name, Tippflächen am Telefon; Verwerfen löscht', async ({ open, start }) => {
  const a = await open(await makeTextPdf(1), { width: 390, height: 844, name: 'Ein recht langer Name für eine Datei vom Bauamt 2027.pdf' });
  assertEqual(a.band().hidden, true);
  await a.mark();
  await saved(); // von selbst
  a.remove();
  const { savedAt } = await draftInfo();
  const b = await start({ width: 390, height: 844 });
  await until(() => !b.band().hidden, 'Band');
  const two = (value) => String(value).padStart(2, '0');
  const d = new Date(savedAt);
  const date = `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
  assertEqual(b.$('#draft-text').textContent, `Letzten Arbeitsstand von ${date} wiederherstellen?`);
  assertEqual(b.$('#draft-name').textContent, 'Ein recht langer Name für eine Datei vom Bauamt 2027.pdf');
  assertEqual(b.all('#draft button').map((button) => button.textContent), ['Wiederherstellen', 'Verwerfen']);
  for (const button of b.all('#draft button')) {
    const box = button.getBoundingClientRect();
    assert(box.width >= 44 && box.height >= 44 && box.left >= 0 && box.right <= 390, `${button.textContent}: ${box.width}×${box.height}`);
  }
  assert(b.doc.documentElement.scrollWidth <= 390, 'zu breit');
  b.$('#draft-discard').click();
  assertEqual(b.band().hidden, true);
  await until2(async () => await draftInfo() === null, 'verworfen');
  b.remove();
  const c = await start();
  await wait(300);
  assertEqual(c.band().hidden, true);
});

draftTest('Das Dokument wird gleich nach der ersten Änderung geschrieben und dann nicht mehr; sonst 2 s nach der letzten', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  const { put } = a.win.IDBObjectStore.prototype;
  const written = [];
  a.win.IDBObjectStore.prototype.put = function log(value, key) { written.push(key === 'current' ? key : 'blob'); return put.call(this, value, key); };
  await a.mark(0.2);
  await wait(1200);
  assertEqual(written.splice(0), ['blob', 'current']);
  const { savedAt } = await draftInfo();
  await a.mark(0.4);
  await wait(1200);
  await a.mark(0.6);
  await wait(1200);
  assertEqual(written, []);
  await saved(savedAt);
  assertEqual(written.splice(0), ['current']);
  a.hide(); // nichts Neues
  await wait(200);
  assertEqual(written, []);
});

draftTest('In den Hintergrund: sofort gesichert, mit dem gerade getippten Text', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  a.tool('text');
  a.hand.tap(a.at(100, 600));
  a.$('.text-editor').value = 'noch offen';
  const began = Date.now();
  a.hide();
  await saved();
  assert(Date.now() - began < 1500, 'zu spät');
  assertEqual((await loadDraft()).state.elements.map((el) => el.text), ['noch offen']);
});

draftTest('Nach dem Speichern ist der Zwischenstand weg, eine neue Änderung legt ihn wieder an', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  await a.mark();
  await saved();
  await a.save(); // abgebrochen
  await wait(200);
  assert(await draftInfo(), 'nach Abbruch gelöscht');
  await a.save({ keep: true });
  a.hide(); // darf das Löschen nicht verdrängen
  await until2(async () => await draftInfo() === null, 'gelöscht');
  a.$('#undo').click();
  await saved();
  assertEqual((await loadDraft()).state.elements, []);
});

draftTest('Anderes PDF bei offenem Angebot: erst nach Rückfrage', async ({ open, start }) => {
  const a = await open(await makeTextPdf(1));
  await a.mark();
  a.hide();
  await saved();
  a.remove();
  const b = await start();
  const asked = [];
  let answer = false;
  b.win.confirm = (text) => { asked.push(text); return answer; };
  const other = pdfFile(await makeTextPdf(2), 'neu.pdf');
  await chooseFile(b, other); // noch bevor das Band da ist
  await until(() => asked.length === 1, 'Rückfrage');
  await wait(100);
  assertEqual([asked, b.band().hidden, b.$('#start').hidden], [[MSG.DISCARD], false, false]);
  assert(await draftInfo(), 'gelöscht');
  answer = true;
  await chooseFile(b, other);
  await until(() => b.$('canvas.base')?.width > 0, 'gezeichnet');
  assertEqual([b.band().hidden, b.$('#filename').textContent], [true, 'neu.pdf']);
  await until2(async () => await draftInfo() === null, 'gelöscht');
});

draftTest('Kein Platz: eine Meldung, weiterarbeiten geht, später klappt es', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  const { prototype } = a.win.IDBObjectStore;
  const { put } = prototype;
  let tries = 0;
  prototype.put = () => { tries += 1; throw new a.win.DOMException('voll', 'QuotaExceededError'); };
  await a.mark(0.2);
  await until(() => a.message() === MSG.DRAFT_FAILED, 'Meldung');
  assertEqual(a.$('#message').getAttribute('role'), 'status');
  a.$('#message-close').click();
  await a.mark(0.4);
  a.hide();
  await until(() => tries > 1, 'zweiter Versuch');
  await wait(100);
  assertEqual([a.message(), a.elements().length, await draftInfo()], ['', 2, null]);
  prototype.put = put;
  a.hide();
  await saved();
  assertEqual((await loadDraft()).state.elements.length, 2);
});

// Ein PDF mit diesem Ballast, gross genug, dass sich blindes Wiederholen nicht lohnt.
async function heavyPdf() {
  const doc = await PDFDocument.load(await makeTextPdf(1));
  doc.context.register(doc.context.stream(new Uint8Array(21e6)));
  return doc.save();
}

for (const [what, error, attempts, message] of [
  ['kein Platz', 'QuotaExceededError', 1, MSG.DRAFT_FAILED],
  ['anderer Fehler', 'UnknownError', 3, MSG.DRAFT_UNAVAILABLE],
]) {
  draftTest(`Grosses Dokument, ${what}: nach ${attempts} Versuch(en) Ruhe, bis ein Dokument oder Bild dazukommt`, async ({ open }) => {
    const a = await open(await heavyPdf());
    const { prototype } = a.win.IDBObjectStore;
    const { put } = prototype;
    let tries = 0;
    prototype.put = () => { tries += 1; throw new a.win.DOMException('Test', error); };
    await a.mark(0.1);
    await until(() => a.message() === message, 'Meldung');
    for (let i = 2; i <= attempts + 3; i += 1) {
      await a.mark(0.1 * i);
      a.hide();
      await wait(150);
      assertEqual(tries, Math.min(i, attempts));
    }
    prototype.put = put;
    a.hide();
    await wait(150);
    assertEqual(await draftInfo(), null);
    // Ein neues Dokument: nochmals versuchen, und zwar gleich.
    a.$('#pages').click();
    await a.choose('#pages-panel input[type="file"]', pdfFile(await makeTextPdf(1), 'b.pdf'));
    await until(() => a.all('#viewer .page').length === 2, 'angehängt');
    await until2(async () => await draftInfo(), 'gesichert', 5000);
    assertEqual((await loadDraft()).state.elements.length, attempts + 3);
  });
}

draftTest('Ohne IndexedDB: Öffnen und Bearbeiten gehen, eine Meldung', async ({ start }) => {
  const a = await start();
  a.win.IDBFactory.prototype.open = () => { throw new a.win.DOMException('verboten', 'SecurityError'); };
  await chooseFile(a, pdfFile(await makeTextPdf(1)));
  await until(() => a.$('canvas.base')?.width > 0, 'gezeichnet');
  await a.mark();
  await until(() => a.message() === MSG.DRAFT_UNAVAILABLE, 'Meldung');
  assertEqual(a.elements().length, 1);
});

draftTest('Beschädigter Zwischenstand: Meldung, Verwerfen, die App geht normal', async ({ start }) => {
  const state = { ...createState(await makeTextPdf(1), 'a.pdf', 1), dirty: true };
  const cases = {
    'kein PDF': { ...state, docs: { d1: { bytes: new TextEncoder().encode('kaputt'), name: 'a.pdf' } } },
    'liesse sich nicht speichern': { ...state, docs: { d1: { bytes: await makeHeaderlessPdf(), name: 'a.pdf' } } },
    'Seite gibt es nicht': { ...state, pages: [{ id: 'p1', docId: 'd1', srcIndex: 7, addRotation: 0 }] },
  };
  for (const [name, broken] of Object.entries(cases)) {
    await saveDraft(broken);
    const a = await start();
    await until(() => !a.band().hidden, 'Band');
    a.$('#draft-restore').click();
    await until(() => a.$('#draft-text').textContent === MSG.DRAFT_DAMAGED, name);
    assertEqual([a.$('#draft-restore').hidden, a.$('#draft-discard').disabled, a.$('#start').hidden], [true, false, false], name);
    a.$('#draft-discard').click();
    await until2(async () => await draftInfo() === null, 'verworfen');
    await chooseFile(a, pdfFile(await makeTextPdf(1)));
    await until(() => a.$('canvas.base')?.width > 0, 'gezeichnet');
    await a.mark();
    a.hide();
    await saved();
    a.remove();
  }
});

draftTest('Zweiter Tab: überschreibt nichts, sagt es, und bietet nach dem ersten dessen Stand an', async ({ open }) => {
  const a = await open(await makeTextPdf(1), { name: 'erster.pdf' });
  await a.mark();
  a.hide();
  await saved();
  const first = await draftInfo();
  const b = await open(await makeTextPdf(2), { name: 'zweiter.pdf' });
  await b.mark();
  b.hide();
  await until(() => b.note() === MSG.DRAFT_OTHER_TAB, 'Hinweis');
  await b.save({ keep: true }); // andere Meldungen verdrängen ihn nicht
  await wait(200);
  assertEqual([await draftInfo(), b.band().hidden, b.note(), b.$('#draft-restore').offsetParent], [first, false, MSG.DRAFT_OTHER_TAB, null]);
  a.remove(); // ungespeichert geschlossen
  await b.mark(0.7);
  b.hide();
  await until(() => b.$('#draft-name').textContent, 'Angebot');
  assertEqual([await draftInfo(), b.$('#draft-name').textContent, b.note()], [first, 'erster.pdf', MSG.DRAFT_WAITING]);
  b.$('#draft-discard').click();
  await until2(async () => (await draftInfo())?.name === 'zweiter.pdf', 'eigener Stand');
  assertEqual(b.band().hidden, true);
});

// Hält gerade jemand die Sperre oder wartet auf sie?
async function held() {
  const { held: locks, pending } = await navigator.locks.query();
  return [...locks, ...pending].some(({ name }) => name === `${DB}-draft`);
}

// Startet die App und wartet, bis sie nachgesehen und die Sperre freigegeben hat.
async function startIdle(start) {
  const requests = 'const real = navigator.locks.request; navigator.locks.request = function log(...args) { const done = real.apply(this, args); done.then(() => { window.letGo = true; }); return done; };';
  const a = await start({ before: requests });
  a.win.confirm = () => { throw new Error('unerwartete Rückfrage'); };
  await until(() => a.win.letGo, 'freigegeben');
  return a;
}

draftTest('Ein Tab auf der Startseite hindert keinen anderen am Sichern', async ({ start }) => {
  const idle = await startIdle(start);
  const b = await start();
  await b.opensNew(1);
  await until2(held, 'belegt', 3000);
  await b.mark();
  await until2(async () => (await draftInfo())?.name === 'neu.pdf', 'gesichert', 5000);
  assertEqual([b.note(), b.band().hidden, idle.band().hidden], ['', true, true]);

  // Öffnet der erste jetzt auch etwas, gehört der Zwischenstand weiter dem zweiten.
  const before = await draftInfo();
  await chooseFile(idle, pdfFile(await makeTextPdf(2), 'spaet.pdf'));
  await until(() => idle.$('canvas.base')?.width > 0, 'gezeichnet');
  await idle.mark();
  idle.hide();
  await until(() => idle.note() === MSG.DRAFT_OTHER_TAB, 'Hinweis');
  await wait(500);
  assertEqual(await draftInfo(), before);
});

draftTest('Solange ein Angebot oder ein Dokument offen ist, bleibt die Sperre; nach „Verwerfen“ nicht', async ({ start }) => {
  await saveDraft(await draftState());
  const a = await start();
  await until(() => !a.band().hidden, 'Band');
  await wait(300);
  assertEqual(await held(), true);
  a.$('#draft-discard').click();
  await until2(async () => !await held(), 'freigegeben', 3000);
  assertEqual(await draftInfo(), null); // erst gelöscht, dann freigegeben
  await a.opensNew(1);
  await until2(held, 'belegt', 3000);
  await a.mark();
  await a.save({ keep: true });
  await wait(300);
  assertEqual(await held(), true); // das Dokument ist noch offen
  a.remove();
  await until2(async () => !await held(), 'freigegeben', 3000);
});

draftTest('Was ein anderer Tab inzwischen hinterliess: auf der Startseite angeboten, beim Öffnen nie überschrieben', async ({ start }) => {
  for (const comesBack of [true, false]) {
    const a = await startIdle(start);
    await saveDraft(await draftState());
    if (comesBack) {
      a.doc.dispatchEvent(new a.win.Event('visibilitychange'));
      await until(() => !a.band().hidden, 'Band');
      assertEqual([a.$('#draft-name').textContent, a.note()], ['alt.pdf', '']);
    } else {
      await a.opensNew(1);
      await a.mark();
      await until(() => !a.band().hidden, 'Band');
      a.hide();
      await wait(500);
      assertEqual([(await draftInfo()).name, a.note()], ['alt.pdf', MSG.DRAFT_WAITING]);
      a.$('#draft-discard').click();
      await until2(async () => (await draftInfo())?.name === 'neu.pdf', 'eigener Stand');
    }
    a.remove();
    // Safari gibt die Sperre eines geschlossenen Tabs nicht sofort frei.
    await until2(async () => !await held(), 'freigegeben', 10_000);
    await dropDatabase(DB);
  }
});

draftTest('Scheitert ein anderes PDF ohne Angebot: die Sperre wird frei, der letzte Stand ist nicht verloren', async ({ open }) => {
  const a = await open(await makeTextPdf(1), { name: 'erster.pdf' });
  await a.mark();
  await saved();
  const Real = a.win.IntersectionObserver;
  a.win.IntersectionObserver = class { constructor() { throw new Error('Test'); } };
  a.win.confirm = () => true;
  await chooseFile(a, pdfFile(await makeTextPdf(2)));
  await until(() => a.message() === MSG.OPEN_FAILED, 'Meldung');
  a.win.IntersectionObserver = Real;
  await until(() => !a.band().hidden, 'Angebot');
  assertEqual([a.$('#draft-name').textContent, a.$('#start').hidden], ['erster.pdf', false]);
  a.$('#draft-discard').click();
  await until2(async () => !await held(), 'freigegeben', 3000);
  await a.opensNew(1);
  await a.mark();
  await until2(async () => (await draftInfo())?.name === 'neu.pdf', 'gesichert', 5000);
});

// --- Fehler beim Start und Wiederherstellen ---

const text = { id: 'el-1', pageId: 'p1', type: 'text', x: 50, y: 700, w: 100, text: 'eins', size: 12, color: [0, 0, 0] };
const draftState = async () => ({ ...createState(await makeTextPdf(1), 'alt.pdf', 1), elements: [text], dirty: true });
const atStart = (a) => [a.$('#start').hidden, a.$('#topbar').hidden, a.$('#tools').hidden, a.$('#viewer').hidden, a.all('#viewer .page').length];

draftTest('Scheitert der Aufbau der Ansicht: saubere Startseite, das Angebot bleibt, nochmals versuchen geht', async ({ start }) => {
  await saveDraft(await draftState());
  const a = await start();
  await until(() => !a.band().hidden, 'Band');
  const Real = a.win.IntersectionObserver;
  // Erst die Ansicht, dann die Fotovorschau; da stehen schon viele Teile.
  for (const failAt of [1, 2]) {
    let count = 0;
    a.win.IntersectionObserver = class extends Real {
      constructor(...args) { count += 1; if (count === failAt) throw new Error('Test'); super(...args); }
    };
    a.$('#draft-restore').click();
    await until(() => a.note() === MSG.DRAFT_NOT_READ && !a.$('#draft-restore').disabled, 'Hinweis');
    assertEqual(atStart(a), [false, true, true, true, 0]);
    assertEqual([a.band().hidden, a.$('#draft-restore').hidden, a.$('#draft-discard').hidden], [false, false, false]);
    assert(await draftInfo(), 'gelöscht');
  }
  // Auch ein neues PDF scheitert sauber.
  a.win.IntersectionObserver = class { constructor() { throw new Error('Test'); } };
  let asked = 0;
  a.win.confirm = () => { asked += 1; return true; };
  await chooseFile(a, pdfFile(await makeTextPdf(2)));
  await until(() => a.message() === MSG.OPEN_FAILED, 'Meldung');
  assertEqual([atStart(a), a.band().hidden, asked], [[false, true, true, true, 0], false, 1]);
  assert(await draftInfo(), 'gelöscht');
  a.win.IntersectionObserver = Real;
  await a.opensNew(2);
  assertEqual([asked, a.all('#viewer .page').length, a.band().hidden], [2, 2, true]);
  await until2(async () => await draftInfo() === null, 'gelöscht');
});

draftTest('Ein unlesbares Element: der Rest wird wiederhergestellt, eine Meldung sagt es', async ({ start }) => {
  const state = await draftState();
  for (const [broken, message] of [[1, MSG.DRAFT_DROPPED(1)], [2, MSG.DRAFT_DROPPED(2)]]) {
    const extra = Array.from({ length: broken }, (_, i) => ({ ...text, id: `x${i}`, type: 'neu' }));
    await saveDraft({ ...state, elements: [...state.elements, ...extra] });
    const a = await start();
    await a.restore();
    assertEqual([a.elements().length, a.message(), a.$('#message').getAttribute('role')], [1, message, 'status']);
    a.remove();
  }
});

for (const answer of [false, true]) {
  draftTest(`Die offene Eingabe lässt sich nicht übernehmen: Rückfrage vor dem anderen PDF, Antwort ${answer}`, async ({ open }) => {
    const a = await open(await makeTextPdf(1));
    const { prototype } = a.win.Worker;
    const { terminate } = prototype;
    let closed = 0;
    prototype.terminate = function count() { closed += 1; return terminate.call(this); };
    const asked = [];
    a.win.confirm = (question) => { asked.push(question); return answer; };
    a.tool('text');
    a.hand.tap(a.at(100, 600));
    Object.defineProperty(a.$('.text-editor'), 'value', { get() { throw new Error('Test'); } });
    await chooseFile(a, pdfFile(await makeTextPdf(2), 'neu.pdf'));
    // Genau eines wird geschlossen: das abgelehnte neue oder das alte.
    await until(() => asked.length === 1 && closed > 0, 'Rückfrage');
    await wait(200);
    assertEqual([asked, closed, a.message(), a.$('#filename').textContent, a.all('#viewer .page').length],
      [[MSG.DISCARD], 1, '', ...(answer ? ['neu.pdf', 2] : ['a.pdf', 1])]);
  });
}

draftTest('Vorübergehender Fehler beim Lesen des PDFs: „Wiederherstellen“ bleibt und gelingt dann', async ({ start }) => {
  await saveDraft(await draftState());
  const a = await start();
  await until(() => !a.band().hidden, 'Band');
  const { prototype } = a.win.Worker;
  const { postMessage } = prototype;
  prototype.postMessage = function fail(data, ...rest) {
    if (data?.action === 'GetDocRequest') throw new Error('Worker weg');
    return postMessage.call(this, data, ...rest);
  };
  a.$('#draft-restore').click();
  await until(() => a.note() === MSG.DRAFT_NOT_READ, 'Hinweis');
  assertEqual([a.$('#draft-restore').hidden, a.$('#draft-text').textContent === MSG.DRAFT_DAMAGED], [false, false]);
  prototype.postMessage = postMessage;
  await until(() => !a.$('#draft-restore').disabled, 'bereit');
  await a.restore();
  assertEqual([a.$('#filename').textContent, a.elements().length], ['alt.pdf', 1]);
});

draftTest('Lesen scheitert beim Start: Meldung, neuer Versuch von selbst und beim Zurückkommen', async ({ start }) => {
  await saveDraft(await draftState());
  const b = await start({ before: 'IDBFactory.prototype.open = new Proxy(IDBFactory.prototype.open, { apply(open, self, args) { if (window.failOpen !== false) throw new DOMException("gestört", "UnknownError"); return Reflect.apply(open, self, args); } });' });
  await until(() => b.message() === MSG.DRAFT_NOT_CHECKED, 'Meldung');
  assertEqual(b.band().hidden, true);
  b.win.failOpen = false;
  await until(() => !b.band().hidden, 'von selbst');
  b.remove();
  const c = await start({ before: 'const real = IDBFactory.prototype.open; IDBFactory.prototype.open = () => { throw new DOMException("gestört", "UnknownError"); }; window.repair = () => { IDBFactory.prototype.open = real; };' });
  await until(() => c.message() === MSG.DRAFT_NOT_CHECKED, 'Meldung');
  await wait(1500); // jetzt ist der nächste Versuch von selbst noch weit weg
  c.win.repair();
  c.doc.dispatchEvent(new c.win.Event('visibilitychange'));
  await until(() => !c.band().hidden, 'beim Zurückkommen', 1000);
});

draftTest('Antwortet der Speicher nicht, öffnet sich ein PDF trotzdem nach 2 s', async ({ start }) => {
  await saveDraft(await draftState());
  const a = await start({ before: `const { get } = IDBObjectStore.prototype;
    IDBObjectStore.prototype.get = function endless(key) {
      if (window.released) return get.call(this, key);
      const spin = () => { if (!window.released) get.call(this, key).onsuccess = spin; };
      spin();
      return get.call(this, key);
    };` });
  const began = Date.now();
  await a.opensNew(2);
  assert(Date.now() - began < 6000, 'zu spät');
  a.win.released = true;
  // Was sich erst jetzt zeigt, wird nicht überschrieben, und das Band sagt es.
  await a.mark();
  await until(() => !a.band().hidden, 'Band', 30_000);
  assertEqual([(await draftInfo()).name, a.note()], ['alt.pdf', MSG.DRAFT_WAITING]);
});

draftTest('Scheitert das Löschen nach dem Speichern, wird es wiederholt', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  await a.mark();
  await saved();
  const { prototype } = a.win.IDBObjectStore;
  const { clear } = prototype;
  let tries = 0;
  prototype.clear = function fail() { tries += 1; if (tries === 1) throw new a.win.DOMException('gestört', 'UnknownError'); return clear.call(this); };
  await a.save({ keep: true });
  await until2(async () => await draftInfo() === null, 'gelöscht');
  assertEqual(tries, 2);
});

draftTest('Nach einem Fehler beginnt das nächste PDF ohne lange Pause', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  const { prototype } = a.win.IDBObjectStore;
  const { put } = prototype;
  prototype.put = () => { throw new a.win.DOMException('voll', 'QuotaExceededError'); };
  await a.mark();
  await until(() => a.message() === MSG.DRAFT_FAILED, 'Meldung');
  prototype.put = put;
  a.win.confirm = () => true;
  await a.opensNew(1);
  await a.mark();
  await until2(async () => (await draftInfo())?.name === 'neu.pdf', 'gesichert', 4000);
});

draftTest('Ohne Pause gearbeitet: nach spätestens 15 s gesichert', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  await a.mark(0.1);
  await saved();
  const { savedAt } = await draftInfo();
  const began = Date.now();
  let at = savedAt;
  for (let i = 0; at === savedAt; i += 1) {
    assert(Date.now() - began < 18_000, 'nie gesichert');
    await a.mark(0.1 + (i % 9) / 11, 0.2);
    await wait(700);
    at = (await draftInfo()).savedAt;
  }
  assert(at - began > 10_000, 'zu früh: die Ruhezeit gilt nicht');
});

draftTest('Ein Fehler beim Übernehmen verhindert das Sichern im Hintergrund nicht', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  await a.mark(0.2);
  await saved();
  const { savedAt } = await draftInfo();
  await a.mark(0.4);
  a.tool('text');
  a.hand.tap(a.at(100, 600));
  Object.defineProperty(a.$('.text-editor'), 'value', { get() { throw new Error('Test'); } });
  const caught = [];
  a.win.addEventListener('error', (event) => { caught.push(event.message); event.preventDefault(); });
  a.hide();
  await until2(async () => (await draftInfo()).savedAt > savedAt, 'gesichert', 1000);
  assertEqual((await loadDraft()).state.elements.length, 2);
  assert(caught.length > 0, 'kein Fehler ausgelöst');
});

for (const width of [390, 1000]) {
  draftTest(`Seite gedreht, wiederhergestellt bei ${width} px: Seite 1 ganz sichtbar`, async ({ open, start }) => {
    const a = await open(await makeTextPdf(2), { width });
    a.$('#pages').click();
    a.all('#pages-panel li')[1].querySelector('[data-act="right"]').click();
    a.hide();
    await until2(async () => (await loadDraft())?.state.pages[1].addRotation === 90, 'gedreht gesichert');
    a.remove();
    const b = await start({ width });
    await b.restore();
    await wait(300);
    const [tall, wide] = b.all('#viewer .page').map((el) => el.getBoundingClientRect().width);
    assert(wide > tall * 1.3, 'Seite 2 ist nicht breiter');
    assert(fullyInWidth(b, 0), 'Seite 1 abgeschnitten');
  });
}
