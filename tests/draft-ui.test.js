// Zwischenstand in der echten App: sichern, „Neustart“, wiederherstellen.
import { test, assert, assertEqual } from './runner.js';
import { loadApp, chooseFile, openInApp, dropDatabase, until } from './app-driver.js';
import { driver } from './shapes-driver.js';
import { makeFormPdf, makeTextPdf, makePhoto, afterStart, gpsSegment } from './fixtures.js';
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

draftTest('Kleine Änderungen schreiben keine Dokumente neu, 2 s nach der letzten', async ({ open }) => {
  const a = await open(await makeTextPdf(1));
  const { put } = a.win.IDBObjectStore.prototype;
  const written = [];
  a.win.IDBObjectStore.prototype.put = function log(value, key) { written.push(key === 'current' ? key : 'blob'); return put.call(this, value, key); };
  await a.mark(0.2);
  await wait(1200);
  await a.mark(0.4);
  await wait(1200);
  assertEqual(written, []);
  await saved();
  assertEqual(written.splice(0), ['blob', 'current']);
  const { savedAt } = await draftInfo();
  await a.mark(0.6);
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
  assertEqual(b.band().hidden, true);
  await b.mark();
  b.hide();
  await until(() => b.message() === MSG.DRAFT_OTHER_TAB, 'Meldung');
  b.$('#message-close').click();
  await b.save({ keep: true });
  await wait(200);
  assertEqual(await draftInfo(), first);
  a.remove(); // ungespeichert geschlossen
  await b.mark(0.7);
  b.hide();
  await until(() => !b.band().hidden, 'Band');
  assertEqual([await draftInfo(), b.$('#draft-name').textContent, b.message()], [first, 'erster.pdf', '']);
  b.$('#draft-discard').click();
  await until2(async () => (await draftInfo())?.name === 'zweiter.pdf', 'eigener Stand');
});
