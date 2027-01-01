import { test, assert, assertEqual, assertClose } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { registerRenderer, renderElement } from '../js/export/elements.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { makeTransform } from '../js/coords.js';
import { makeTextPdf, makeRotatedPdf, makeScanPdf } from './fixtures.js';
import { annotsOf, textItemsOf, renderPage, withPage } from './pdf-reader.js';
import {
  PDFDocument, PDFName, PDFString, PDFDict, StandardFonts, decodePDFRawStream,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const BLACK = [0, 0, 0];
const text = (fields) => ({ id: 'el-1', pageId: 'p1', type: 'text', x: 100, y: 700, w: 200, text: 'Hallo\nWelt', size: 12, color: BLACK, ...fields });
const mark = (fields) => ({ id: 'el-2', pageId: 'p1', type: 'mark', x: 50, y: 64, size: 14, kind: 'check', color: BLACK, ...fields });

async function exported(src, pageCount, elements, options, addRotation = 0) {
  const state = createState(src, 'a.pdf', pageCount);
  state.pages[0].addRotation = addRotation;
  return exportPdf({ ...state, elements }, options);
}

test('Text wird FreeText-Anmerkung auf genau seiner Seite', async () => {
  const { bytes, warnings } = await exported(await makeTextPdf(2), 2, [text()]);
  const annots = await annotsOf(bytes, 0);
  assertEqual(annots.length, 1);
  const [annot] = annots;
  assertEqual([annot.subtype, annot.hasAppearance, annot.contentsObj.str], ['FreeText', true, 'Hallo\nWelt']);
  assertClose([annot.rect[0], annot.rect[3]], [100, 700], 0.5);
  assertClose(annot.rect, [100, 700 - 2 * 1.2 * 12, 300, 700]);
  assertEqual([(await annotsOf(bytes, 1)).length, warnings], [0, []]);
});

test('Text mit flatten steht im Seiteninhalt', async () => {
  const { bytes } = await exported(await makeTextPdf(2), 2, [text()], { flatten: true });
  assertEqual((await annotsOf(bytes, 0)).length, 0);
  const strings = (await textItemsOf(bytes, 0)).map((item) => item.str);
  assert(strings.includes('Hallo') && strings.includes('Welt'), JSON.stringify(strings));
  assert(strings.includes('Seite 1 Zeile 1'), 'bisheriger Inhalt fehlt');
});

test('Fremde Zeichen: kein Abbruch, eine Warnung je Export', async () => {
  const src = await makeTextPdf(1);
  const { bytes, warnings } = await exported(src, 1, [text({ text: 'ok ✓' })]);
  assertEqual(warnings, [MSG.CHAR_REPLACED]);
  // /Contents behält den Text, nur das Gezeichnete ist ersetzt.
  assertEqual((await annotsOf(bytes, 0))[0].contentsObj.str, 'ok ✓');
  const flat = await exported(src, 1, [text({ text: 'ok ✓' })], { flatten: true });
  assert((await textItemsOf(flat.bytes, 0)).some((item) => item.str === 'ok ?'), 'Zeichnung nicht ersetzt');
  const many = [text({ text: '😀' }), text({ id: 'el-3', text: 'Привет' })];
  for (const flatten of [false, true]) {
    assertEqual((await exported(src, 1, many, { flatten })).warnings, [MSG.CHAR_REPLACED]);
  }
});

test('Häkchen wird Ink-Anmerkung', async () => {
  const { bytes } = await exported(await makeTextPdf(1), 1, [mark({ x: 50, y: 50 })]);
  const annots = await annotsOf(bytes, 0);
  assertEqual(annots.length, 1);
  assertEqual([annots[0].subtype, annots[0].hasAppearance], ['Ink', true]);
  assertClose(annots[0].rect, [50, 36, 64, 50]);
});

// Der Anker ist am Bildschirm oben links. Bei /Rotate 90 läuft die Zeile im
// Benutzerraum nach oben (+y), die nächste Zeile liegt rechts davon (+x).
test('Gedrehte Seite: Anker unverändert, Text am Bildschirm aufrecht', async () => {
  const src = await makeRotatedPdf();
  const { bytes } = await exported(src, 1, [text()]);
  const [annot] = await annotsOf(bytes, 0);
  assertClose(annot.rect, [100, 700, 100 + 2 * 1.2 * 12, 900]);

  const doc = await PDFDocument.load(bytes);
  const [dict] = doc.getPage(0).node.Annots().asArray().map((ref) => doc.context.lookup(ref, PDFDict));
  const form = dict.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'));
  const ops = new TextDecoder().decode(decodePDFRawStream(form).decode());
  assert(/(^|\n)0 1 -1 0 \S+ \S+ Tm/.test(ops), ops);

  // Gerendert: die Zeile mit 9 Zeichen ist breit und niedrig, am richtigen Ort.
  const wide = await exported(src, 1, [text({ y: 500, text: 'Messingzug' })]);
  const view = await renderPage(wide.bytes, 0);
  const box = view.box([95, 490, 130, 700]);
  assert(box.width > 50 && box.height < 14, JSON.stringify(box));
  const [x, y] = makeTransform({ box: [10, 20, 605, 862], rotation: 90, scale: 1 }).toScreen([100, 500]);
  assert(Math.abs(box.left - x) < 2 && box.top > y && box.top < y + 6, JSON.stringify([box, x, y]));

  const flat = await exported(src, 1, [text()], { flatten: true });
  await withPage(flat.bytes, 0, async (page) => {
    const [item] = (await page.getTextContent()).items.filter((i) => i.str === 'Hallo');
    const [a, b, c, d] = page.getViewport({ scale: 1 }).transform;
    const [ta, tb] = item.transform;
    // Schreibrichtung am Bildschirm: waagrecht nach rechts.
    assertClose([a * ta + c * tb, b * ta + d * tb], [12, 0]);
  });
});

for (const addRotation of [90, 180, 270]) {
  for (const flatten of [false, true]) {
    test(`Seite in der App um ${addRotation}° gedreht, flatten ${flatten}: aufrecht`, async () => {
      const src = await (async () => { const doc = await PDFDocument.create(); doc.addPage([595, 842]); return doc.save(); })();
      const elements = [text({ x: 300, y: 400, text: 'Messingzug' })];
      const view = await renderPage((await exported(src, 1, elements, { flatten }, addRotation)).bytes, 0, { addRotation });
      const box = view.box([0, 0, 595, 842]);
      const [x, y] = makeTransform({ box: [0, 0, 595, 842], rotation: addRotation, scale: 1 }).toScreen([300, 400]);
      assert(box.width > 50 && box.height < 14, JSON.stringify(box));
      assert(Math.abs(box.left - x) < 2 && box.top > y && box.top < y + 6, JSON.stringify([box, x, y]));
    });
  }
}

for (const flatten of [false, true]) {
  test(`Gezeichnet am erwarteten Ort, flatten ${flatten}`, async () => {
    const elements = [text({ y: 500 }), mark({ x: 300, y: 300 }), mark({ id: 'el-3', x: 400, y: 300, kind: 'cross', color: [1, 0, 0] })];
    const view = await renderPage((await exported(await makeTextPdf(1), 1, elements, { flatten })).bytes, 0);
    assert(view.ink([100, 470, 300, 500]) > 100, 'Text fehlt');
    for (const x of [300, 400]) {
      assert(view.ink([x, 286, x + 14, 300]) > 50, `Zeichen bei ${x} fehlt`);
    }
    // Drumherum und weit weg bleibt alles weiss.
    for (const rect of [[310 + 8, 280, 396, 310], [100, 400, 300, 468], [100, 100, 500, 200]]) {
      assertEqual(view.ink(rect), 0, JSON.stringify(rect));
    }
  });
}

// Die Box der Anmerkung schneidet ab, was über sie hinausragt.
for (const [char, height] of [['Ü', 21.5], ['É', 21.8]]) {
  test(`Akzent auf ${char} bleibt in der ersten Zeile ganz`, async () => {
    const src = await makeTextPdf(1);
    const boxes = [];
    for (const flatten of [false, true]) {
      const { bytes } = await exported(src, 1, [text({ y: 500, text: char, size: 24 })], { flatten });
      boxes.push((await renderPage(bytes, 0, { scale: 10 })).box([90, 460, 140, 510]));
    }
    assertClose([boxes[0].top, boxes[0].height], [boxes[1].top, boxes[1].height], 0.11);
    assert(boxes[0].height > height, JSON.stringify(boxes));
  });
}

test('Anmerkung: Druckbar, mit Datum und Element-ID', async () => {
  const { bytes } = await exported(await makeTextPdf(1), 1, [text({ color: [0, 0, 1] })]);
  const doc = await PDFDocument.load(bytes);
  const [ref] = doc.getPage(0).node.Annots().asArray();
  const dict = doc.context.lookup(ref, PDFDict);
  const get = (name) => dict.lookup(PDFName.of(name));
  assertEqual([get('F').asNumber(), get('NM').decodeText(), get('DA').decodeText()], [4, 'el-1', '0 0 1 rg /Helv 12 Tf']);
  assert(Math.abs(get('M').decodeDate() - Date.now()) < 60_000, 'Datum');
});

test('Vorhandene Anmerkungen bleiben, die neue kommt dazu', async () => {
  const doc = await PDFDocument.load(await makeTextPdf(1));
  const page = doc.getPage(0);
  page.node.addAnnot(doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('alt'),
  })));
  const { bytes } = await exported(await doc.save(), 1, [text()]);
  assertEqual((await annotsOf(bytes, 0)).map((a) => a.subtype), ['Text', 'FreeText']);
});

test('Flatten: gleichnamige Schrift der Seite wird nicht überschrieben', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const times = await doc.embedFont(StandardFonts.TimesRoman);
  page.node.setFontDictionary(PDFName.of('Helv'), times.ref);
  times.encodeText('x');
  const src = await doc.save();
  const elements = [text(), text({ id: 'el-3', y: 600 })];
  const { bytes } = await exported(src, 1, elements, { flatten: true });
  const saved = await PDFDocument.load(bytes);
  const fonts = saved.getPage(0).node.Resources().lookup(PDFName.of('Font'), PDFDict);
  const names = fonts.keys().map((key) => fonts.lookup(key, PDFDict).get(PDFName.of('BaseFont')).asString());
  assertEqual(names, ['/Times-Roman', '/Helvetica']); // einmal, auch bei zwei Elementen
  assert((await textItemsOf(bytes, 0)).some((item) => item.str === 'Hallo'));
});

test('Flatten auf einem Scan: Verschiebungen des bisherigen Inhalts wirken nicht nach', async () => {
  const doc = await PDFDocument.load(await makeScanPdf());
  const page = doc.getPage(0);
  page.node.normalizedEntries().Contents.push(doc.context.register(doc.context.flateStream('0.5 0 0 0.5 200 50 cm\n')));
  const { bytes } = await exported(await doc.save(), 1, [text()], { flatten: true });
  const item = (await textItemsOf(bytes, 0)).find((i) => i.str === 'Hallo');
  assertClose([item.transform[0], item.transform[4]], [12, 100]);
});

test('Eigene Renderer lassen sich anmelden, unbekannte Typen liefern null', async () => {
  const ctx = { fonts: {}, warn() {} };
  assertEqual(renderElement({ type: 'gibt-es-nicht' }, ctx), null);
  registerRenderer('test-box', (el) => ({
    subtype: 'Square', rect: el.rect, ops: '/Hell gs 1 0 0 rg 10 10 50 50 re f',
    resources: { ExtGState: { Hell: { Type: 'ExtGState', ca: 0.5 } } }, extra: { C: [1, 0, 0] },
  }));
  const el = { id: 'x', pageId: 'p1', type: 'test-box', rect: [10, 10, 60, 60] };
  for (const flatten of [false, true]) {
    const { bytes } = await exported(await makeTextPdf(1), 1, [el], { flatten });
    assertEqual((await annotsOf(bytes, 0)).map((a) => a.subtype), flatten ? [] : ['Square']);
    assert((await renderPage(bytes, 0)).ink([20, 20, 50, 50]) > 0, 'nicht gezeichnet');
  }
});
