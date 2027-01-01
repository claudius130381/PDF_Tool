// Drehen wie ein Blatt Papier: Aufrechtes merkt sich die Drehung beim Erstellen.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { drawText, drawMark } from '../js/tools/text.js';
import { makeTransform } from '../js/coords.js';
import { normalizeInk } from '../js/ink.js';
import { svg } from '../js/svg.js';
import { makeTextPdf, makeTurnedPdf } from './fixtures.js';
import { renderPage } from './pdf-reader.js';
import { PDFArray, PDFDocument, PDFName } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const INK = { mime: 'application/x-ink', color: [0, 0, 0], ...normalizeInk([[[0, 0], [200, 40]], [[0, 40], [200, 0]]], 2) };
const elements = (rotation) => [
  { id: 't', type: 'text', x: 100, y: 700, w: 200, text: 'Messingzug', size: 12, color: [0, 0, 0] },
  { id: 'm', type: 'mark', x: 100, y: 600, size: 14, kind: 'check', color: [0, 0, 0] },
  { id: 's', type: 'signature', rect: [100, 500, 260, 540], imageId: 'i' },
  { id: 'c', type: 'cloud', rect: [100, 300, 250, 400], color: [0.85, 0, 0], label: { x: 262, y: 400, w: 60, text: 'Rev. B', size: 12 } },
].map((el) => ({ ...el, pageId: 'p1', ...(rotation !== undefined && { rotation }) }));

async function exported(list, addRotation, src) {
  const state = createState(src ?? await makeTextPdf(1), 'a.pdf', 1);
  state.pages[0].addRotation = addRotation;
  return (await exportPdf({ ...state, elements: list, images: { i: INK } })).bytes;
}

// Je Anmerkung /Rect und Operatoren des Erscheinungsbilds, dazu der Seiteninhalt.
async function written(bytes) {
  const doc = await PDFDocument.load(bytes);
  const { context } = doc;
  const page = doc.getPage(0).node;
  const text = async (stream) => {
    const { decodePDFRawStream } = await import('../vendor/pdf-lib/pdf-lib.esm.min.js');
    return new TextDecoder().decode(decodePDFRawStream(stream).decode());
  };
  const annots = await Promise.all(page.Annots().asArray().map(async (ref) => {
    const annot = context.lookup(ref);
    const form = annot.lookup(PDFName.of('AP')).lookup(PDFName.of('N'));
    return [annot.lookup(PDFName.of('Rect')).toString(), await text(form)];
  }));
  const contents = page.lookup(PDFName.of('Contents'), PDFArray).asArray();
  return { annots, last: await text(context.lookup(contents.at(-1))) };
}

test('Mit gemerkter Drehung ändert späteres Drehen nichts am Geschriebenen', async () => {
  const before = await written(await exported(elements(0), 0));
  for (const addRotation of [90, 180, 270]) {
    assertEqual(await written(await exported(elements(0), addRotation)), before, `${addRotation}°`);
  }
});

test('Ohne gemerkte Drehung gilt die der Seite beim Lesen', async () => {
  const plain = await written(await exported(elements(), 180));
  assertEqual(plain, await written(await exported(elements(180), 180)));
});

test('Gedrehtes Blatt: der Text dreht mit', async () => {
  const bytes = await exported(elements(0).slice(0, 1), 90);
  const box = (await renderPage(bytes, 0)).box([95, 680, 175, 705]);
  assert(box.height > 50 && box.width < 14, JSON.stringify(box));
});

test('Krummes /Rotate: geschrieben wie beim nächsten Vielfachen von 90, das danach in der Datei steht', async () => {
  const angle = async (bytes) => (await PDFDocument.load(bytes)).getPage(0).getRotation().angle;
  for (const [rotate, straight] of [[80, 90], [30, 0], [-80, 270]]) {
    for (const addRotation of [0, 90]) {
      const bytes = await exported(elements(), addRotation, await makeTurnedPdf(rotate));
      const expected = await exported(elements(), addRotation, await makeTurnedPdf(straight));
      const result = await written(bytes);
      assert(!JSON.stringify(result).includes('NaN'), `${rotate}: NaN`);
      assertEqual(result, await written(expected), `${rotate} + ${addRotation}`);
      assertEqual(await angle(bytes), (straight + addRotation) % 360);
    }
  }
});

// Was die Zeichner am Bildschirm zeigen, ist das Blatt von 0° als Ganzes gedreht.
const screen = (rotation) => makeTransform({ box: [0, 0, 595, 842], rotation, scale: 1 });
function measure(node) {
  const root = svg('svg', { width: 900, height: 900 }, node);
  Object.assign(root.style, { position: 'absolute', left: 0, top: 0, display: 'block' });
  document.body.append(root);
  const origin = root.getBoundingClientRect();
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left - origin.left, r.top - origin.top, r.right - origin.left, r.bottom - origin.top];
  };
  const result = {
    ink: [...node.querySelectorAll('text, polyline')].map(box),
    bounds: box(node.querySelector('.bounds')),
  };
  root.remove();
  return result;
}

test('Zeichner: Text und Häkchen drehen mit, Rahmen samt Inhalt', () => {
  const [text, mark] = elements(0);
  for (const [draw, el] of [[drawText, text], [drawMark, mark]]) {
    const flat = measure(draw(el, screen(0)));
    for (const rotation of [90, 180, 270]) {
      const turned = measure(draw(el, screen(rotation)));
      // Dieselbe Fläche im PDF, am gedrehten Bildschirm.
      const back = (b) => {
        const pts = [[b[0], b[1]], [b[2], b[3]]].map((p) => screen(rotation).toScreen(screen(0).toPdf(p)));
        const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
        return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      };
      assertClose(turned.bounds, back(flat.bounds), 0.5);
      turned.ink.forEach((box, i) => assertClose(box, back(flat.ink[i]), 3));
    }
  }
});

test('Zeichner: ohne gemerkte Drehung bleibt es aufrecht', () => {
  const [text] = elements();
  const { bounds: [x0, y0, x1, y1] } = measure(drawText(text, screen(90)));
  assert(x1 - x0 > 5 * (y1 - y0), 'nicht aufrecht');
  assertEqual(drawText(text, screen(90)).querySelector('[transform]'), null);
});
