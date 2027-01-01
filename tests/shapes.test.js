// Bemerkung und Zeichenelemente: Export (rein, mit pdf.js zurückgelesen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { simplifyPoints } from '../js/tools/shapes.js';
import { annotsOf, renderPage } from './pdf-reader.js';
import {
  PDFDocument, PDFName, degrees,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const BLACK = [0, 0, 0];
const RED = [0.85, 0, 0];

async function blank(rotation = 0) {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).setRotation(degrees(rotation));
  return doc.save();
}

async function exported(elements, { flatten = false, rotation = 0 } = {}) {
  const state = createState(await blank(rotation), 'a.pdf', 1);
  state.elements = elements.map((el, i) => ({ id: `el${i}`, pageId: 'p1', ...el }));
  return (await exportPdf(state, { flatten })).bytes;
}

// Die Anmerkungen der ersten Seite als pdf-lib-Dictionaries.
async function dictsOf(bytes) {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.Annots();
  return Array.from({ length: annots?.size() ?? 0 }, (_, i) => annots.lookup(i));
}

const entry = (dict, key) => dict.lookup(PDFName.of(key));
const numbers = (array) => array.asArray().map((n) => n.asNumber());
const names = (array) => array.asArray().map((n) => n.decodeText());

// Pixel in einem Quadrat der Kantenlänge 2r um den PDF-Punkt.
const around = (page, [x, y], r = 1.5) => page.ink([x - r, y - r, x + r, y + r]);

const line = (arrow, extra) => ({
  type: 'line', x1: 100, y1: 600, x2: 300, y2: 600, arrow, color: BLACK, width: 2, ...extra,
});
const rect = { type: 'rect', rect: [100, 400, 300, 500], color: RED, width: 4 };
const ellipse = { type: 'ellipse', rect: [100, 200, 300, 300], color: BLACK, width: 2 };
const ink = { type: 'ink', points: [[350, 600], [400, 650], [450, 600], [500, 650]], color: BLACK, width: 4 };
const note = { type: 'note', x: 400, y: 500, text: 'Prüfen – Öffnung ✓ 🙂\nzweite Zeile' };

test('simplifyPoints: 100 Punkte auf einer Geraden werden 2, Ecken bleiben', () => {
  const straight = Array.from({ length: 100 }, (_, i) => [i, 2 * i]);
  assertEqual(simplifyPoints(straight), [[0, 0], [99, 198]]);
  assertEqual(simplifyPoints([[0, 0], [5, 0.2], [10, 0], [10, 10]]), [[0, 0], [10, 0], [10, 10]]);
  assertEqual(simplifyPoints([[0, 0], [5, 2], [10, 0]], 3), [[0, 0], [10, 0]]);
  // Geschlossen (Anfang = Ende) und sehr kurz.
  assertEqual(simplifyPoints([[0, 0], [10, 0], [0, 0]]), [[0, 0], [10, 0], [0, 0]]);
  assertEqual(simplifyPoints([[1, 1]]), [[1, 1]]);
});

test('Linie: Line mit /L, Farbe, Breite und Erscheinungsbild', async () => {
  const bytes = await exported([line(false)]);
  const [annot] = await annotsOf(bytes, 0);
  assertEqual([annot.subtype, annot.hasAppearance], ['Line', true]);
  assertClose(annot.rect, [99, 599, 301, 601]);
  const [dict] = await dictsOf(bytes);
  assertEqual(numbers(entry(dict, 'L')), [100, 600, 300, 600]);
  assertEqual(numbers(entry(dict, 'C')), BLACK);
  assertEqual(entry(entry(dict, 'BS'), 'W').asNumber(), 2);
  assertEqual(names(entry(dict, 'LE') ?? { asArray: () => [] }), []);
  const page = await renderPage(bytes, 0);
  assert(around(page, [200, 600]) > 0, 'Linie fehlt');
  assertEqual(page.ink([100, 606, 300, 620]), 0);
});

test('Pfeil: OpenArrow, zwei Schenkel von max(8, 4 × Breite) unter 25°, /Rect umfasst sie', async () => {
  for (const width of [1, 4]) {
    const bytes = await exported([line(true, { width })]);
    const [annot] = await annotsOf(bytes, 0);
    assertEqual([annot.subtype, annot.hasAppearance, annot.lineEndings], ['Line', true, ['None', 'OpenArrow']]);
    assertEqual(names(entry((await dictsOf(bytes))[0], 'LE')), ['None', 'OpenArrow']);
    const length = Math.max(8, 4 * width);
    const angle = (25 * Math.PI) / 180;
    const [dx, dy] = [length * Math.cos(angle), length * Math.sin(angle)];
    assertClose(annot.rect, [100 - width / 2, 600 - dy - width / 2, 300 + width / 2, 600 + dy + width / 2]);
    const page = await renderPage(bytes, 0, { scale: 4 });
    for (const side of [1, -1]) {
      assert(around(page, [300 - dx * 0.8, 600 + side * dy * 0.8], 0.5) > 0, `Schenkel ${side} fehlt`);
    }
    assertEqual(page.ink([300 - dx, 600 + dy + width, 300, 600 + dy + width + 5]), 0);
  }
});

test('Rechteck: Square, /Rect samt halber Strichstärke, innen leer', async () => {
  const bytes = await exported([rect]);
  const [annot] = await annotsOf(bytes, 0);
  assertEqual([annot.subtype, annot.hasAppearance, [...annot.color]], ['Square', true, [217, 0, 0]]);
  assertClose(annot.rect, [98, 398, 302, 502]);
  const [dict] = await dictsOf(bytes);
  assertEqual([entry(entry(dict, 'BS'), 'W').asNumber(), entry(dict, 'IC')], [4, undefined]);
  const page = await renderPage(bytes, 0);
  for (const point of [[200, 500], [200, 400], [100, 450], [300, 450], [100, 500]]) assert(around(page, point) > 0, `${point}`);
  assertEqual(page.ink([104, 404, 296, 496]), 0);
});

test('Ellipse: Circle aus vier Bézier-Bögen, innen und in den Ecken leer', async () => {
  const bytes = await exported([ellipse]);
  const [annot] = await annotsOf(bytes, 0);
  assertEqual([annot.subtype, annot.hasAppearance], ['Circle', true]);
  assertClose(annot.rect, [99, 199, 301, 301]);
  const page = await renderPage(bytes, 0);
  // 45°: auf der Kurve, k = 0.5523 weicht weniger als 0.05 pt von der Ellipse ab.
  const diagonal = [200 + 100 * Math.SQRT1_2, 250 + 50 * Math.SQRT1_2];
  for (const point of [[200, 300], [200, 200], [100, 250], [300, 250], diagonal]) assert(around(page, point) > 0, `${point}`);
  assertEqual([page.ink([150, 230, 250, 270]), page.ink([101, 285, 120, 299])], [0, 0]);
});

test('Freihand: Ink mit /InkList, geglättet und mit runden Enden', async () => {
  const bytes = await exported([ink]);
  const [annot] = await annotsOf(bytes, 0);
  assertEqual([annot.subtype, annot.hasAppearance], ['Ink', true]);
  assertClose(annot.rect, [348, 598, 502, 652]);
  const [dict] = await dictsOf(bytes);
  assertEqual(entry(dict, 'InkList').asArray().map(numbers), [ink.points.flat()]);
  const page = await renderPage(bytes, 0);
  assert(around(page, [375, 625]) > 0, 'Strich fehlt');
  assert(around(page, [349, 599], 0.7) > 0, 'kein rundes Ende');
  // Geglättet: die Spitze bei (400, 650) wird nicht erreicht.
  assertEqual(page.ink([397, 647, 403, 653]), 0);
});

test('Bemerkung: Text mit /Contents (auch Sonderzeichen), Symbol 20×20 in Gelb', async () => {
  const bytes = await exported([note]);
  const [annot] = await annotsOf(bytes, 0);
  assertEqual([annot.subtype, annot.hasAppearance], ['Text', true]);
  // Zeilenwechsel im PDF: \r.
  assertEqual(annot.contentsObj.str, note.text.replace('\n', '\r'));
  // Ecke oben links ist der Anker: dort halten Programme das Symbol fest.
  assertClose(annot.rect, [400, 480, 420, 500]);
  const [dict] = await dictsOf(bytes);
  assertEqual([entry(dict, 'Name').decodeText(), entry(dict, 'Open').asBoolean()], ['Comment', false]);
  assertEqual([entry(dict, 'F').asNumber(), entry(entry(dict, 'AP'), 'N') !== undefined], [28, true]);
  const page = await renderPage(bytes, 0, { scale: 4 });
  const box = page.box([390, 470, 430, 510]);
  assertClose([box.left, box.top, box.width, box.height], [400, 342, 20, 20], 0.8);
});

test('Autor: jede Anmerkung trägt „PDF-Werk“, auch die Beschriftung der Wolke', async () => {
  const quads = [[100, 712, 200, 712, 100, 700, 200, 700]];
  const elements = [
    line(true), line(false), rect, ellipse, ink, note,
    { type: 'text', x: 100, y: 700, w: 200, text: 'Hallo', size: 12, color: BLACK },
    { type: 'mark', x: 50, y: 64, size: 14, kind: 'check', color: BLACK },
    { type: 'cloud', rect: [100, 500, 240, 570], color: RED, width: 1, label: { text: 'Tür', x: 250, y: 560 } },
    ...['highlight', 'underline', 'strike'].map((type) => ({ type, quads, color: RED })),
  ];
  const authors = async (options) => (await dictsOf(await exported(elements, options))).map((dict) => entry(dict, 'T')?.decodeText());
  assertEqual(await authors(), Array(elements.length + 1).fill('PDF-Werk'));
  assertEqual(await authors({ flatten: true }), ['PDF-Werk']);
});

test('Gedrehte Seite: Formen bleiben im Benutzerraum, das Symbol wird nicht mitgedreht', async () => {
  const bytes = await exported([rect, line(true), note], { rotation: 90 });
  const [square, arrow, text] = await annotsOf(bytes, 0);
  assertClose(square.rect, [98, 398, 302, 502]);
  assertEqual(arrow.subtype, 'Line');
  assertEqual(numbers(entry((await dictsOf(bytes))[1], 'L')), [100, 600, 300, 600]);
  assertClose(text.rect, [400, 480, 420, 500]);
});

test('Endgültig einbetten: nur die Bemerkung bleibt Anmerkung (/F 220), der Rest steht auf der Seite', async () => {
  const bytes = await exported([note, rect], { flatten: true });
  const annots = await annotsOf(bytes, 0);
  assertEqual(annots.map((a) => a.subtype), ['Text']);
  // 196 (Print, ReadOnly, Locked) und weiter NoZoom, NoRotate.
  assertEqual([annots[0].annotationFlags, annots[0].contentsObj.str], [196 | 24, note.text.replace('\n', '\r')]);
  const page = await renderPage(bytes, 0);
  assert(around(page, [200, 500]) > 0, 'Rechteck fehlt');
  assertEqual(page.ink([104, 404, 296, 496]), 0);
});

test('Endgültig einbetten: Pfeil, Ellipse und Freihand sehen gleich aus wie als Anmerkung', async () => {
  const elements = [line(true, { width: 4 }), ellipse, ink];
  const bytes = await exported(elements, { flatten: true });
  assertEqual(await annotsOf(bytes, 0), []);
  const [flat, annotated] = [await renderPage(bytes, 0), await renderPage(await exported(elements), 0)];
  for (const area of [[80, 570, 320, 630], [80, 180, 320, 320], [330, 580, 520, 670]]) {
    assert(flat.ink(area) > 100, `leer: ${area}`);
    // Wo ein rundes Ende den Rand des /Rect berührt, glättet das Beschneiden
    // der Anmerkung einzelne Pixel anders.
    assertEqual(flat.box(area), annotated.box(area));
    assertClose(flat.ink(area), annotated.ink(area), 0.003 * annotated.ink(area));
  }
});
