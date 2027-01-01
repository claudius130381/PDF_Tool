// Gezeichnete Unterschriften: Vektorpfade im Seiteninhalt.
import { test, assert, assertEqual } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { makeTransform } from '../js/coords.js';
import { makeTextPdf, makeRotatedPdf, makeFormPdf, makeOpaqueSignaturePdf } from './fixtures.js';
import { annotsOf, renderPage, withPage } from './pdf-reader.js';
import { OPS } from '../vendor/pdfjs/pdf.min.mjs';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

// Seitenverhältnis 2:1, ein „L“: linke Kante und Unterkante. So zeigt sich, wo
// unten ist. Wie bei normalizeInk reicht der Stift genau bis an den Rand.
const INK = {
  mime: 'application/x-ink', strokes: [[[0.01, 0.02], [0.01, 0.5], [0.01, 0.98]], [[0.01, 0.98], [0.99, 0.98]]],
  color: [0, 0, 0], pen: 0.02, width: 200, height: 100,
};
const signature = (rect, fields) => ({ id: 'el-1', pageId: 'p1', type: 'signature', rect, imageId: 'i1', ...fields });

async function exported(src, elements, { flatten = false, ink = INK, addRotation = 0 } = {}) {
  const state = createState(src, 'a.pdf', 1);
  state.pages[0].addRotation = addRotation;
  return (await exportPdf({ ...state, elements, images: { i1: ink } }, { flatten })).bytes;
}

const blank = async () => {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  return doc.save();
};

for (const flatten of [false, true]) {
  test(`Pfade im Seiteninhalt, kein Bild, keine Anmerkung, flatten ${flatten}`, async () => {
    const bytes = await exported(await blank(), [signature([100, 100, 300, 200])], { flatten });
    assertEqual((await annotsOf(bytes, 0)).length, 0);
    const ops = await withPage(bytes, 0, async (page) => (await page.getOperatorList()).fnArray);
    assert(ops.includes(OPS.constructPath) && !ops.includes(OPS.paintImageXObject), JSON.stringify(ops));
    const view = await renderPage(bytes, 0);
    assert(view.ink([100, 100, 300, 110]) > 100, 'Unterkante fehlt');
    assert(view.ink([100, 100, 110, 200]) > 100, 'linke Kante fehlt');
    for (const control of [[120, 130, 300, 200], [310, 90, 500, 210], [100, 210, 300, 300]]) {
      assertEqual(view.ink(control), 0, JSON.stringify(control));
    }
  });
}

test('Anderes Seitenverhältnis des Rahmens: eingepasst, nicht verzerrt', async () => {
  const view = await renderPage(await exported(await blank(), [signature([100, 100, 200, 300])]), 0);
  const box = view.box([80, 80, 220, 320]);
  assert(Math.abs(box.width - 100) < 2 && Math.abs(box.height - 50) < 2, JSON.stringify(box));
  assert(Math.abs(box.top - (842 - 225)) < 2, JSON.stringify(box));
});

for (const addRotation of [90, 180, 270]) {
  test(`Um ${addRotation}° gedreht: am Bildschirm aufrecht`, async () => {
    const transform = makeTransform({ box: [0, 0, 595, 842], rotation: addRotation, scale: 1 });
    // Rahmen 200×100 am Bildschirm.
    const [a, b] = [transform.toPdf([100, 100]), transform.toPdf([300, 200])];
    const rect = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    const bytes = await exported(await blank(), [signature(rect)], { addRotation });
    const view = await renderPage(bytes, 0, { addRotation });
    const pdfRect = (left, top, right, bottom) => {
      const [p, q] = [transform.toPdf([left, top]), transform.toPdf([right, bottom])];
      return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    };
    assert(view.ink(pdfRect(100, 190, 300, 200)) > 100, 'Unterkante nicht unten');
    assert(view.ink(pdfRect(100, 100, 110, 200)) > 100, 'linke Kante nicht links');
    assertEqual(view.ink(pdfRect(130, 100, 300, 170)), 0);
  });
}

test('Datei mit /Rotate: aufrecht', async () => {
  const transform = makeTransform({ box: [10, 20, 605, 862], rotation: 90, scale: 1 });
  const bytes = await exported(await makeRotatedPdf(), [signature([200, 400, 300, 600])]);
  const view = await renderPage(bytes, 0);
  const plain = await renderPage(await makeRotatedPdf(), 0);
  const [x, y] = transform.toScreen([200, 400]); // am Bildschirm links oben
  const rect = [200, 400, 300, 600];
  assert(view.ink(rect) > plain.ink(rect) + 100, 'nichts gezeichnet');
  const box = view.box(rect);
  assert(Math.abs(box.left - x) < 2 && Math.abs(box.top - y) < 2, JSON.stringify([box, x, y]));
});

test('Mit Anmerkungen gemischt: nur die Unterschrift steht fest in der Seite', async () => {
  const text = { id: 'el-2', pageId: 'p1', type: 'text', x: 100, y: 500, w: 200, text: 'Hallo', size: 12, color: [0, 0, 0] };
  const src = await makeTextPdf(1);
  const bytes = await exported(src, [signature([100, 100, 300, 200]), text]);
  assertEqual((await annotsOf(bytes, 0)).map((a) => a.subtype), ['FreeText']);
  assert((await renderPage(bytes, 0)).ink([100, 100, 300, 110]) > 100, 'Unterschrift fehlt');
});

test('Über einem Unterschriftsfeld bleibt sie sichtbar, auch eingebettet', async () => {
  for (const flatten of [false, true]) {
    const bytes = await exported(await makeFormPdf(), [signature([240, 330, 360, 390])], { flatten });
    assert((await renderPage(bytes, 0)).ink([240, 330, 360, 336]) > 50, `fehlt, flatten ${flatten}`);
  }
});

// Canvas (also pdf.js) malt einen Pfad der Länge null nicht, auch nicht rund.
for (const flatten of [false, true]) {
  test(`Ein getippter Punkt steht in der Datei, flatten ${flatten}`, async () => {
    const ink = { ...INK, strokes: [...INK.strokes, [[0.5, 0.2]]] };
    const bytes = await exported(await blank(), [signature([100, 100, 300, 200])], { flatten, ink });
    const view = await renderPage(bytes, 0);
    assert(view.ink([196, 176, 204, 184]) > 10, 'Punkt fehlt');
    assertEqual(view.ink([206, 170, 290, 190]), 0);
  });
}

for (const flatten of [false, true]) {
  test(`Deckendes Unterschriftsfeld verdeckt nichts, die anderen bleiben, flatten ${flatten}`, async () => {
    // Je eine Unterschrift über dem leeren und dem bereits signierten Feld.
    const elements = [
      signature([240, 600, 360, 660]),
      signature([240, 200, 360, 260], { id: 'el-2' }),
    ];
    const bytes = await exported(await makeOpaqueSignaturePdf(), elements, { flatten });
    const view = await renderPage(bytes, 0);
    assert(view.ink([240, 600, 360, 606]) > 50, 'Unterschrift verdeckt');
    assertEqual(view.ink([370, 610, 415, 655]), 0, 'Bild des überdeckten Felds noch da');
    assert(view.ink([370, 410, 415, 455]) > 1000, 'Feld daneben hat sein Bild verloren');
    // Mit flatten liegt die Unterschrift ohnehin darüber; das Signierte bleibt.
    assert(view.ink([370, 210, 415, 255]) > 1000, 'signiertes Feld verändert');
    if (!flatten) assertEqual((await annotsOf(bytes, 0)).map((a) => a.fieldName), ['Leer', 'Daneben', 'Signiert']);
  });
}
