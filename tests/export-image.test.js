import { test, assert, assertEqual } from './runner.js';
import { fitRect } from '../js/coords.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { makeTextPdf } from './fixtures.js';
import { annotsOf, withPage } from './pdf-reader.js';
import { OPS } from '../vendor/pdfjs/pdf.min.mjs';
import { PDFDocument, PDFName, PDFDict } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

// Schwarzes Quadrat in der linken Hälfte, der Rest durchsichtig.
async function png() {
  const canvas = document.createElement('canvas');
  canvas.width = 40;
  canvas.height = 20;
  canvas.getContext('2d').fillRect(0, 0, 20, 20);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

async function exported(flatten) {
  const state = createState(await makeTextPdf(1), 'a.pdf', 1);
  const image = { bytes: await png(), mime: 'image/png', width: 40, height: 20 };
  const element = { id: 'el-1', pageId: 'p1', type: 'signature', rect: [100, 100, 260, 180], imageId: 'i1' };
  return exportPdf({ ...state, elements: [element], images: { i1: image } }, { flatten });
}

test('fitRect: grösstes Rechteck im Seitenverhältnis, zentriert', () => {
  assertEqual(fitRect(200, 100, [0, 0, 100, 100]), [0, 25, 100, 75]);
  assertEqual(fitRect(100, 200, [0, 0, 100, 100]), [25, 0, 75, 100]);
});

test('Unterschrift als Bild: keine Anmerkung, Bild im Seiteninhalt', async () => {
  for (const flatten of [false, true]) {
    const { bytes } = await exported(flatten);
    assertEqual((await annotsOf(bytes, 0)).length, 0);
    const ops = await withPage(bytes, 0, async (page) => (await page.getOperatorList()).fnArray);
    assert(ops.includes(OPS.paintImageXObject), `kein Bild, flatten ${flatten}`);
  }
});

test('PNG mit Alphakanal bleibt durchsichtig (SMask)', async () => {
  const { bytes } = await exported(false);
  const doc = await PDFDocument.load(bytes);
  const xobjects = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject'), PDFDict);
  const [image] = xobjects.keys().map((key) => xobjects.lookup(key));
  assert(image.dict.get(PDFName.of('SMask')), 'keine SMask');
});
