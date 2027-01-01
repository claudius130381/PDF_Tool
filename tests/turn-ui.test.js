// Drehen in der echten App: Was auf der Seite liegt, dreht mit ihr, egal mit
// welchem Werkzeug es entstand.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makePhoto } from './fixtures.js';
import { PDFDocument, PDFName, degrees, decodePDFRawStream } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const DB = 'pdfwerkzeug-test-turn';
const STORAGE = new URL('../js/storage.js', import.meta.url).href;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const dropDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(DB);
  request.onsuccess = resolve;
  request.onerror = () => reject(request.error);
});

async function blank() {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return doc.save();
}

async function inApp(body) {
  await dropDatabase();
  const app = await openInApp(await blank(), { width: 1000, height: 1700 });
  const { doc, win } = app;
  (await win.eval(`import(${JSON.stringify(STORAGE)})`)).useDatabase(DB);
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const a = {
    ...app, $, all,
    hand: pointer(app),
    tool: (name) => $(`[data-tool="${name}"]`).click(),
    page: () => $('#viewer .page'),
    // Punkt als Anteil der ersten Seite -> Fensterkoordinaten.
    at(fx, fy) {
      const box = a.page().getBoundingClientRect();
      return [box.left + fx * box.width, box.top + fy * box.height];
    },
    // Dreht Seite 1 über die Seitenübersicht.
    async turn(...names) {
      $('#pages').click();
      for (const name of names) $(`#pages-panel [data-act="${name}"]`).click();
      $('#pages').click();
      await wait(300);
    },
    elements: () => all('#viewer .overlay .element'),
    // Umriss des Sichtbaren eines Elements, als Anteile der Seite [x0, y0, x1, y1].
    seen(element, selector = 'text, polyline, path:not(.halo), image') {
      const page = a.page().getBoundingClientRect();
      const boxes = [...element.querySelectorAll(selector)].map((node) => node.getBoundingClientRect());
      assert(boxes.length > 0, 'nichts zu sehen');
      return [
        (Math.min(...boxes.map((b) => b.left)) - page.left) / page.width,
        (Math.min(...boxes.map((b) => b.top)) - page.top) / page.height,
        (Math.max(...boxes.map((b) => b.right)) - page.left) / page.width,
        (Math.max(...boxes.map((b) => b.bottom)) - page.top) / page.height,
      ];
    },
    async save() {
      let saved = null;
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (d) => { saved = d; }, close: async () => {} }) });
      $('#save').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      return new Uint8Array(saved);
    },
    type(field, value) {
      field.value = value;
      field.dispatchEvent(new win.Event('input', { bubbles: true }));
    },
    // Je ein Element mit jedem Werkzeug, das etwas Aufrechtes erzeugt.
    async everything() {
      a.tool('text');
      a.hand.tap(a.at(0.1, 0.1));
      a.type($('textarea.text-editor'), 'Messingzug');
      a.tool('mark');
      a.hand.tap(a.at(0.5, 0.2));
      a.tool('cloud');
      a.hand.drag(a.at(0.1, 0.3), a.at(0.4, 0.45));
      const label = $('.cloud-editor');
      a.type(label, 'Rev. B');
      label.blur();
      a.tool('signature');
      await until(() => $('#signature-sheet').open, 'Blatt');
      const pad = $('#sig-pad').getBoundingClientRect();
      const on = (u, v) => [pad.left + u * pad.width, pad.top + v * pad.height];
      a.hand.down(on(0.1, 0.4)).move(on(0.5, 0.6)).move(on(0.9, 0.4)).up(on(0.9, 0.4));
      $('#sig-accept').click();
      await until(() => !$('#signature-sheet').open, 'Blatt zu');
      a.hand.tap(a.at(0.5, 0.6));
      await until(() => a.elements().length === 4, 'Unterschrift');
      a.tool('photo');
      const transfer = new win.DataTransfer();
      transfer.items.add(new win.File([await makePhoto(400, 200)], 'f.jpg', { type: 'image/jpeg' }));
      $('#photo-files').files = transfer.files;
      $('#photo-files').dispatchEvent(new win.Event('change'));
      await until(() => !$('#photo-insert').disabled, 'gelesen');
      $('#photo-sheet [data-target="page"]').click();
      $('#photo-insert').click();
      await until(() => a.elements().length === 5, 'Foto');
      a.tool('hand');
    },
  };
  try {
    await body(a);
  } finally {
    app.remove();
    await dropDatabase();
  }
}

// Alles Geschriebene: /Rect und Erscheinungsbild je Anmerkung und der Inhalt,
// der Unterschrift und Foto zeichnet.
async function written(bytes) {
  const doc = await PDFDocument.load(bytes);
  const { context } = doc;
  const page = doc.getPage(0).node;
  const text = (stream) => new TextDecoder().decode(decodePDFRawStream(stream).decode());
  const annots = page.Annots().asArray().map((ref) => {
    const annot = context.lookup(ref);
    return [annot.lookup(PDFName.of('Rect')).toString(), text(annot.lookup(PDFName.of('AP')).lookup(PDFName.of('N')))];
  });
  const contents = page.lookup(PDFName.of('Contents')).asArray();
  return { annots, last: text(context.lookup(contents.at(-1))) };
}

// Fläche [x0, y0, x1, y1] in Anteilen, nachdem die Seite rechtsherum gedreht ist.
const turned = {
  90: ([x0, y0, x1, y1]) => [1 - y1, x0, 1 - y0, x1],
  180: ([x0, y0, x1, y1]) => [1 - x1, 1 - y1, 1 - x0, 1 - y0],
};

const wide = ([x0, y0, x1, y1], page) => (x1 - x0) * page.width > (y1 - y0) * page.height;

test('Auf gedrehter Seite entsteht alles aufrecht und dreht danach mit', async () => {
  await inApp(async (a) => {
    await a.turn('right');
    await a.everything();
    const size = () => a.page().getBoundingClientRect();
    assert(size().width > size().height, 'Seite nicht quer');
    assert(wide(a.seen(a.elements()[0]), size()), 'Text nicht aufrecht');
    assert(wide(a.seen(a.elements()[4]), size()), 'Foto nicht aufrecht');
    const before = a.elements().map((el) => a.seen(el));
    const first = await written(await a.save());
    for (const [by, names] of [[90, ['right']], [180, ['right']]]) {
      await a.turn(...names);
      const expected = before.map(turned[by]);
      a.elements().forEach((el, i) => assertClose(a.seen(el), expected[i], 0.012));
      assertEqual(await written(await a.save()), first, `${by}°`);
    }
  });
});

test('Rahmen und Auswahl eines gedrehten Textes passen; Ziehen ändert seine Breite', async () => {
  await inApp(async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.7));
    a.type(a.$('textarea.text-editor'), 'Messingzug');
    a.tool('hand');
    await a.turn('right');
    const [x0, y0, x1, y1] = a.seen(a.elements()[0]);
    const page = a.page().getBoundingClientRect();
    assert((y1 - y0) * page.height > 3 * (x1 - x0) * page.width, 'Text nicht mitgedreht');
    const middle = a.at((x0 + x1) / 2, (y0 + y1) / 2);
    a.hand.tap(middle);
    const frame = () => a.$('.overlay .selection .frame').getBoundingClientRect();
    const before = frame();
    assert(before.height > 150 && before.width < 60, `${before.width}×${before.height}`);
    const knob = a.$('.overlay [data-corner="right bottom"] .knob').getBoundingClientRect();
    const from = [knob.left + knob.width / 2, knob.top + knob.height / 2];
    a.hand.drag(from, [from[0], from[1] + 60]);
    assertClose([frame().height - before.height, frame().width - before.width], [60, 0], 2);
    const doc = await PDFDocument.load(await a.save());
    const rect = doc.getPage(0).node.Annots().lookup(0).lookup(PDFName.of('Rect')).asArray().map((n) => n.asNumber());
    assert(rect[2] - rect[0] > 225 && rect[3] - rect[1] < 20, JSON.stringify(rect));
  });
});

test('Eingabefelder für Text und Beschriftung liegen mitgedreht an ihrem Platz', async () => {
  await inApp(async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.2, 0.15));
    a.type(a.$('textarea.text-editor'), 'Messingzug');
    a.tool('cloud');
    a.hand.drag(a.at(0.2, 0.4), a.at(0.5, 0.55));
    const label = a.$('.cloud-editor');
    a.type(label, 'Rev. B');
    label.blur();
    a.tool('hand');
    await a.turn('right', 'right');
    const page = a.page().getBoundingClientRect();
    for (const [i, selector, node] of [[0, 'textarea.text-editor', 'text'], [1, 'textarea.cloud-editor', '.cloud-label text']]) {
      const [x0, y0, x1, y1] = a.seen(a.elements()[i], node);
      const middle = a.at((x0 + x1) / 2, (y0 + y1) / 2);
      await wait(450);
      a.hand.tap(middle).tap(middle);
      const field = a.$(selector);
      assert(field, `${selector} fehlt`);
      assertEqual(field.style.transform, 'rotate(180deg)');
      const box = field.getBoundingClientRect();
      assert(middle[0] > box.left && middle[0] < box.right && middle[1] > box.top && middle[1] < box.bottom,
        JSON.stringify([middle, box.left, box.top, box.right, box.bottom, page.left]));
      field.blur();
      a.tool('hand');
      await wait(100);
    }
  });
});

test('Beschriftung einer gedrehten Wolke bleibt beim Verschieben auf der Seite und neben ihr', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.hand.drag(a.at(0.4, 0.4), a.at(0.6, 0.5));
    const field = a.$('.cloud-editor');
    a.type(field, 'Rev. B');
    field.blur();
    a.tool('hand');
    await a.turn('right', 'right');
    const inside = ([x0, y0, x1, y1]) => x0 >= -0.005 && y0 >= -0.005 && x1 <= 1.005 && y1 <= 1.005;
    const label = () => a.seen(a.elements()[0], '.cloud-label text');
    // Die Beschriftung steht nun links der Wolke, auf dem Kopf; an den linken Rand damit.
    const cloud = () => a.seen(a.elements()[0], 'path:not(.halo)');
    const [cx, cy] = [cloud()[0], (cloud()[1] + cloud()[3]) / 2];
    assert(label()[2] <= cloud()[0] + 0.005, 'Beschriftung läuft in die Wolke');
    a.hand.drag(a.at(cx, cy), a.at(0.02, cy));
    assert(inside(label()), JSON.stringify(label()));
  });
});
