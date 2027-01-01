// Gelöschte Seiten dürfen im gespeicherten PDF nicht mehr stecken, und die
// behaltenen müssen aussehen wie zuvor.
import { test, assert, assertEqual } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState, createStore } from '../js/model.js';
import { MSG } from '../js/messages.js';
import {
  decodePDFRawStream, PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFStream,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeResourcePdf, makeTextPdf, pixels, RESOURCE_IMAGES, includesBytes } from './fixtures.js';
import { withPage, textItemsOf } from './pdf-reader.js';

const VARIANTS = [
  ['getrennte Verzeichnisse', { shared: false }],
  ['gemeinsames Verzeichnis', { shared: true }],
  ['geerbtes Verzeichnis', { inherited: true }],
];

// Jeder Strom der Datei, entpackt.
async function streams(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return doc.context.enumerateIndirectObjects()
    .filter(([, object]) => object instanceof PDFStream)
    .map(([, stream]) => {
      let data = stream.contents;
      try {
        if (stream instanceof PDFRawStream) data = decodePDFRawStream(stream).decode();
      } catch (error) {
        console.warn(error);
      }
      const size = ['Width', 'Height'].map((key) => stream.dict.lookup(PDFName.of(key))?.asNumber?.());
      return { data, size };
    });
}

async function contains(bytes, name) {
  const [width, height, color] = RESOURCE_IMAGES[name];
  const wanted = pixels(width, height, color);
  return (await streams(bytes)).some(({ data, size }) => (
    includesBytes(data, wanted) || (size[0] === width && size[1] === height)));
}

async function hasText(bytes, text) {
  const hex = [...text].map((c) => c.charCodeAt(0).toString(16).toUpperCase()).join('');
  return (await streams(bytes)).some(({ data }) => includesBytes(data, text) || includesBytes(data, hex));
}

async function pictureOf(bytes, index) {
  return withPage(bytes, index, async (page) => {
    const viewport = page.getViewport({ scale: 1 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  });
}

const differing = (a, b) => (a.length !== b.length ? -1 : a.reduce((n, value, i) => n + (value !== b[i]), 0));

async function withoutSecondPage(source) {
  const store = createStore(createState(source, 'a.pdf', 2));
  store.dispatch({ type: 'removePage', pageId: 'p2' });
  return exportPdf(store.get());
}

// Seite 1 eines Texts, dahinter nur die erste Seite der Fixture.
async function appended(source) {
  const store = createStore(createState(await makeTextPdf(1), 'a.pdf', 1));
  store.dispatch({ type: 'appendDoc', docId: 'x', bytes: source, name: 'b.pdf', pageCount: 2, afterPageId: 'p1' });
  store.dispatch({ type: 'removePage', pageId: store.get().pages[2].id });
  return exportPdf(store.get());
}

test('Die Fixture zeigt auf Seite 1 alle Bilder und enthält das Geheime', async () => {
  const source = await makeResourcePdf();
  const data = await pictureOf(source, 0);
  const at = (x, y) => [...data.slice(((842 - y) * 595 + x) * 4, ((842 - y) * 595 + x) * 4 + 3)];
  for (const [x, y] of [[100, 550], [200, 550], [350, 550], [61, 311], [450, 150]]) {
    assert(at(x, y).some((value) => value < 220), `weiss bei ${x}, ${y}: ${at(x, y)}`);
  }
  for (const name of Object.keys(RESOURCE_IMAGES)) assert(await contains(source, name), name);
  assert(await hasText(source, 'Geheim'), 'Text nicht auffindbar');
});

for (const [label, variant] of VARIANTS) {
  for (const [where, run, index] of [['Hauptdokument', withoutSecondPage, 0], ['angehängt', appended, 1]]) {
    test(`Gelöschte Seite ist wirklich weg, ${label}, ${where}`, async () => {
      const source = await makeResourcePdf(variant);
      const { bytes, warnings } = await run(source);
      assertEqual(warnings, []);
      assertEqual([await contains(bytes, 'geheim'), await hasText(bytes, 'Geheim')], [false, false], 'noch da:');
      for (const name of ['direkt', 'form', 'ohne', 'muster']) assert(await contains(bytes, name), `${name} fehlt`);
      assertEqual(differing(await pictureOf(bytes, index), await pictureOf(source, 0)), 0, 'abweichende Werte:');
      assert((await textItemsOf(bytes, index)).some((item) => item.str === 'Offen'), 'Text fehlt');
    });
  }
}

test('Nicht lesbarer Seiteninhalt: Einträge bleiben, Warnung', async () => {
  for (const run of [withoutSecondPage, appended]) {
    const { bytes, warnings } = await run(await makeResourcePdf({ undecodable: true }));
    assertEqual(warnings, [MSG.CONTENT_MAY_REMAIN]);
    for (const name of ['direkt', 'form', 'ohne']) assert(await contains(bytes, name), `${name} fehlt`);
  }
  assert(/gelöschte/.test(MSG.CONTENT_MAY_REMAIN), 'Meldung');
});

// Seite 3 ist noch einmal dasselbe Objekt wie Seite 1.
async function listedTwice() {
  const doc = await PDFDocument.load(await makeTextPdf(2));
  const tree = doc.catalog.Pages();
  const kids = tree.lookup(PDFName.of('Kids'), PDFArray);
  kids.push(kids.get(0));
  tree.set(PDFName.of('Count'), PDFNumber.of(3));
  return doc.save();
}

const texts = async (bytes) => {
  const doc = await PDFDocument.load(bytes);
  return Promise.all(doc.getPages().map(async (_, i) => (await textItemsOf(bytes, i))[0]?.str));
};

test('Doppelt geführte Seite: die behaltene verliert nichts', async () => {
  const source = await listedTwice();
  for (const [removed, expected] of [['p3', [1, 2]], ['p1', [2, 1]]]) {
    const store = createStore(createState(source, 'a.pdf', 3));
    store.dispatch({ type: 'removePage', pageId: removed });
    const { bytes } = await exportPdf(store.get());
    assertEqual(await texts(bytes), expected.map((n) => `Seite ${n} Zeile 1`));
  }
  const store = createStore(createState(source, 'a.pdf', 3));
  store.dispatch({ type: 'addElement', element: { id: 'n', pageId: 'p3', type: 'note', x: 10, y: 10, text: 'x' } });
  const { bytes } = await exportPdf(store.get());
  const doc = await PDFDocument.load(bytes);
  assertEqual(doc.getPages().map((page) => page.node.Annots()?.size() ?? 0), [0, 0, 1]);
});

test('Lässt sich eine Seite nicht zusammenbauen, scheitert das Speichern mit Meldung', async () => {
  const error = await exportPdf(createState(await makeTextPdf(2), 'a.pdf', 3)).then(() => null, (e) => e);
  assertEqual([error?.code, typeof MSG.PAGES_LOST], ['PAGES_LOST', 'string']);
});

test('Angehängte Seiten ohne /StructParents', async () => {
  const doc = await PDFDocument.load(await makeTextPdf(1));
  doc.getPage(0).node.set(PDFName.of('StructParents'), PDFNumber.of(0));
  const store = createStore(createState(await makeTextPdf(1), 'a.pdf', 1));
  store.dispatch({ type: 'appendDoc', docId: 'x', bytes: await doc.save(), name: 'b', pageCount: 1, afterPageId: 'p1' });
  const out = await PDFDocument.load((await exportPdf(store.get())).bytes);
  assertEqual(out.getPage(1).node.get(PDFName.of('StructParents')), undefined);
});
