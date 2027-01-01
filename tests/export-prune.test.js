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

// Zwei Seiten mit einem gemeinsamen Verzeichnis: /Rot (ein rotes Bild), /Halb
// (halb durchsichtig) und /Teil. Seite 2 zeigt /Geheimbild. extend trägt ein,
// was Seite 1 sonst noch braucht, und liefert ihre Inhaltsströme.
async function sharedWith(extend) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const image = (width, height, color) => context.register(context.flateStream(pixels(width, height, color), {
    Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
  }));
  const [width, height, color] = RESOURCE_IMAGES.geheim;
  const shared = context.obj({
    XObject: { Rot: image(11, 13, [200, 0, 0]), Geheimbild: image(width, height, color) },
    ExtGState: { Halb: { ca: 0.3 } },
    Pattern: {},
  });
  const resources = context.register(shared);
  const contents = extend(context, shared);
  const pages = [contents, ['q 100 0 0 100 50 500 cm /Geheimbild Do Q']].map((streams) => {
    const page = doc.addPage([595, 842]);
    page.node.set(PDFName.of('Contents'), context.obj(streams.map((ops) => context.register(context.flateStream(ops)))));
    page.node.set(PDFName.of('Resources'), resources);
    return page;
  });
  assertEqual(pages.length, 2);
  return doc.save({ updateFieldAppearances: false });
}

// Füllt ein Quadrat mit einem Muster, das nur das Genannte selbst mitbringt.
const withPattern = (own, ops) => (context, shared) => {
  shared.lookup(PDFName.of('Pattern')).set(PDFName.of('P'), context.register(context.flateStream(ops, {
    Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 20, 20], XStep: 20, YStep: 20,
    Resources: own,
  })));
  return ['/Pattern cs /P scn 50 300 200 100 re f'];
};

async function unchangedWithout(source) {
  const { bytes, warnings } = await withoutSecondPage(source);
  assertEqual(warnings, []);
  assert(!await contains(bytes, 'geheim'), 'Bild der gelöschten Seite noch da');
  const before = await pictureOf(source, 0);
  assert(before.some((value) => value < 240), 'Vorlage ist leer');
  assertEqual(differing(await pictureOf(bytes, 0), before), 0, 'abweichende Werte:');
}

for (const [label, own] of [['nur ProcSet', { ProcSet: ['PDF'] }], ['leer', {}]]) {
  test(`Füllmuster mit unvollständigem Verzeichnis (${label}) behält das Bild der Seite`, async () => {
    await unchangedWithout(await sharedWith(withPattern(own, 'q 20 0 0 20 0 0 cm /Rot Do Q')));
  });
}

test('Füllmuster ohne eigenes ExtGState behält das der Seite', async () => {
  await unchangedWithout(await sharedWith(withPattern({}, '/Halb gs 0 0 1 rg 0 0 20 20 re f')));
});

const entries = async (bytes, category) => {
  const doc = await PDFDocument.load(bytes);
  const dict = doc.getPage(0).node.Resources().lookup(PDFName.of(category));
  return dict.keys().map((key) => key.decodeText()).sort();
};

// Ein Formular, dessen Verzeichnis die Kategorie XObject nicht oder nur teils führt.
const withForm = (own, extra = {}) => (context, shared) => {
  const form = context.flateStream('q 20 0 0 20 0 0 cm /Rot Do Q /Halb gs', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 20], Resources: own, ...extra,
  });
  shared.lookup(PDFName.of('XObject')).set(PDFName.of('Teil'), context.register(form));
  return ['/Teil Do'];
};

for (const [label, own] of [
  ['leer', {}],
  ['anderes XObject', { XObject: {} }],
  // Derselbe Name in einer anderen Kategorie löst das Bild nicht auf.
  ['gleicher Name anderswo', { ExtGState: { Rot: { ca: 1 } } }],
]) {
  test(`Formular mit unvollständigem Verzeichnis (${label}): Einträge der Seite bleiben`, async () => {
    const { bytes, warnings } = await withoutSecondPage(await sharedWith(withForm(own)));
    assertEqual(warnings, []);
    assertEqual([await entries(bytes, 'XObject'), await entries(bytes, 'ExtGState')], [['Rot', 'Teil'], ['Halb']]);
  });
}

test('Nicht sicher lesbarer Teil: die Seite behält alles, Warnung', async () => {
  const source = await sharedWith(withForm({}, { DecodeParms: { Predictor: 1 } }));
  const { bytes, warnings } = await withoutSecondPage(source);
  assertEqual(warnings, [MSG.CONTENT_MAY_REMAIN]);
  assertEqual(await entries(bytes, 'XObject'), ['Geheimbild', 'Rot', 'Teil']);
});

test('Ein über zwei Inhaltsströme verteilter Name bleibt erhalten', async () => {
  const source = await sharedWith(() => ['q 100 0 0 100 50 500 cm /Ro', 't Do Q']);
  const { bytes } = await withoutSecondPage(source);
  assertEqual(await entries(bytes, 'XObject'), ['Rot']);
});

test('Gleicher Name im eigenen Verzeichnis eines Formulars hält das Gelöschte nicht fest', async () => {
  const source = await sharedWith((context, shared) => {
    const xobjects = shared.lookup(PDFName.of('XObject'));
    const form = context.flateStream('q 20 0 0 20 0 0 cm /Geheimbild Do Q', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 20, 20],
      Resources: { XObject: { Geheimbild: xobjects.get(PDFName.of('Rot')) } },
    });
    xobjects.set(PDFName.of('Teil'), context.register(form));
    return ['/Teil Do'];
  });
  const { bytes } = await withoutSecondPage(source);
  assert(!await contains(bytes, 'geheim'), 'Bild der gelöschten Seite noch da');
  assertEqual(await entries(bytes, 'XObject'), ['Teil']);
});
