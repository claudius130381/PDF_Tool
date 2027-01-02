// Änderungswolke im gespeicherten PDF: Einträge, Bild, gedrehte und grosse Seiten.
import { test, assert, assertEqual, assertClose } from './runner.js';
import {
  cloudArcs, cloudOps, cloudSvgPath, cloudBounds, cloudDistance, cloudSizes,
} from '../js/cloudpath.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { makeTransform } from '../js/coords.js';
import { makeTextPdf, makeRotatedPdf, makePlanPdf } from './fixtures.js';
import { annotsOf, renderPage } from './pdf-reader.js';
import { PDFDocument, PDFName, PDFDict } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const RED = [0.85, 0, 0];
const cloud = (fields, label) => ({
  id: 'el-1', pageId: 'p1', type: 'cloud', rect: [100, 500, 240, 570], color: RED, width: 1, ...fields,
  label: { x: 246, y: 570, text: 'Rev. B', size: 12, ...label },
});
const exported = async (src, elements, options) => (
  exportPdf({ ...createState(src, 'a.pdf', 1), elements }, options));

const NORMALS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
// Scheitel jedes Bogens: dort liegt der Rand am weitesten aussen.
const apexes = (rect) => cloudArcs(rect, 14).map(({ center: [x, y], r, edge }) => (
  [x + NORMALS[edge][0] * r, y + NORMALS[edge][1] * r]));
const spot = ([x, y], by = 1.5) => [x - by, y - by, x + by, y + by];
const missing = (view, rect) => apexes(rect).filter((apex) => view.red(spot(apex)) === 0);

test('Winzig und sehr gross: endliche Zahlen, sinnvolle Bogenzahl', () => {
  for (const rect of [[5, 5, 5, 5], [0, 0, 0.001, 300]]) {
    const ops = cloudOps(rect, 14);
    assert(!/NaN|Infinity|e-/.test(ops), ops);
  }
  const a0 = cloudArcs([0, 0, 3370, 2384], 14);
  assertEqual(a0.length, 2 * (241 + 170));
  for (const { r } of a0) assert(r > 6.5 && r < 7.5, `${r}`);
});

test('Verdrehtes Rechteck ergibt denselben Rand', () => {
  assertEqual(cloudOps([140, 70, 0, 0], 14), cloudOps([0, 0, 140, 70], 14));
});

test('Bildschirmpfad ist der Exportpfad, durch die Ansicht abgebildet', () => {
  const transform = makeTransform({ box: [0, 0, 200, 100], rotation: 0, scale: 2 });
  const numbers = (text) => text.match(/-?\d+(\.\d+)?/g).map(Number);
  const screen = numbers(cloudSvgPath([10, 10, 80, 50], 14, transform));
  const file = numbers(cloudOps([10, 10, 80, 50], 14));
  assertClose(screen, file.map((value, i) => (i % 2 ? (100 - value) * 2 : value * 2)), 0.01);
});

test('Abstand vom Rand: gerechnet, nicht abgetastet', () => {
  const rect = [0, 0, 140, 70]; // Bögen mit Radius 7
  assertClose(cloudDistance(rect, 14, [7, 77]), 0); // Scheitel oben
  assertClose(cloudDistance(rect, 14, [7, 80]), 3);
  assertClose(cloudDistance(rect, 14, [7, 70]), 7); // Mitte eines Stücks
  assertClose(cloudDistance(rect, 14, [-10, 7]), 3); // links aussen
});

test('Grösse folgt dem Massstab, mit den Werten des Briefs als Untergrenze', () => {
  const sizes = (scale) => { const { bump, width, size } = cloudSizes(scale); return [bump, width, size]; };
  assertEqual(sizes(1.65), [14, 1, 12]); // A4 an Breite am Mac
  assertEqual(sizes(4), [14, 1, 12]);
  assertEqual(sizes(1), [14, 1.5, 14]);
  assertClose(sizes(0.25), [56, 6, 56]);
  assertEqual(sizes(0.155), [72, 8, 90]);
  assertEqual(sizes(0.05), [72, 8, 96]);
});

test('Gespeicherte Grössen gelten, fehlende sind die des Briefs', async () => {
  const big = cloud({ rect: [300, 200, 1500, 1000], bump: 72, width: 8 }, { x: 360, y: 940, w: 1080, size: 90 });
  const { bytes } = await exported(await makePlanPdf(), [big]);
  const [polygon, label] = await annotsOf(bytes, 0);
  assertClose(polygon.rect, cloudBounds([300, 200, 1500, 1000], 72, 8));
  assertClose(label.rect, [360, 940 - 1.2 * 90, 1440, 940]);
  const view = await renderPage(bytes, 0, { scale: 0.5 });
  const apex = cloudArcs([300, 200, 1500, 1000], 72)[0];
  const [x, y] = [apex.center[0], apex.center[1] + apex.r];
  assert(apex.r > 30 && view.red(spot([x, y], 2)) > 0, 'kein grosser Bogen');
  assert(view.red([x - 2, y - 3.5, x + 2, y + 3.5]) >= 4, 'Strich nicht 8 pt');
  const box = view.redBox([360, 830, 900, 940]);
  assert(box.height > 55 && box.height < 80, JSON.stringify(box)); // Versalhöhe von 90 pt
  const plain = await exported(await makeTextPdf(1), [cloud({ width: undefined }, { size: undefined })]);
  const annots = await annotsOf(plain.bytes, 0);
  assertClose(annots[0].rect, [92, 492, 248, 578]);
  assertClose(annots[1].rect[3] - annots[1].rect[1], 14.4);
});

test('Polygon: Ecken, Wolkenrand-Eintrag, Rect, Namen', async () => {
  const { bytes } = await exported(await makeTextPdf(1), [cloud({}, { text: 'Änderung Ω' })]);
  const doc = await PDFDocument.load(bytes);
  const [polygon, label] = doc.getPage(0).node.Annots().asArray().map((ref) => doc.context.lookup(ref, PDFDict));
  const get = (dict, key) => String(dict.lookup(PDFName.of(key)));
  // Rechteck mit Wolkenrand: RD ist der Abstand des Rechtecks [100 500 240 570] zu Rect.
  assertEqual([get(polygon, 'Subtype'), get(polygon, 'RD'), get(polygon, 'Rect')], ['/Square', '[ 8 8 8 8 ]', '[ 92 492 248 578 ]']);
  const effect = polygon.lookup(PDFName.of('BE'), PDFDict);
  assertEqual([get(effect, 'S'), get(effect, 'I')], ['/C', '1']);
  assertEqual([polygon, label].map((d) => d.lookup(PDFName.of('NM')).decodeText()), ['el-1', 'el-1-label']);
  const contents = label.lookup(PDFName.of('Contents'));
  assert(contents.toString().startsWith('<FEFF'), contents.toString());
  assertEqual(contents.decodeText(), 'Änderung Ω');
  assertEqual(polygon.lookup(PDFName.of('Contents')).decodeText(), 'Änderung Ω');
});

test('Wolke und Beschriftung sind für andere Programme eine Gruppe', async () => {
  const { bytes } = await exported(await makeTextPdf(1), [cloud(), cloud({ id: 'el-2' })]);
  const [first, firstLabel, second, secondLabel] = await annotsOf(bytes, 0);
  assertEqual([firstLabel.inReplyTo, firstLabel.replyType], [first.id, 'Group']);
  assertEqual([secondLabel.inReplyTo, first.inReplyTo], [second.id, null]);
  // In der Gruppe gilt der Text der Hauptanmerkung.
  assertEqual([first.contentsObj.str, firstLabel.contentsObj.str], ['Rev. B', 'Rev. B']);
});

test('Fremde Zeichen in der Beschriftung: eine Warnung je Export', async () => {
  const two = [cloud({}, { text: '✓' }), cloud({ id: 'el-2' }, { text: '😀' })];
  for (const flatten of [false, true]) {
    assertEqual((await exported(await makeTextPdf(1), two, { flatten })).warnings, [MSG.CHAR_REPLACED]);
  }
});

test('Wo eine kurze Kante grössere Bögen erzwingt, wird nichts abgeschnitten', () => {
  const rect = [0, 0, 34.9, 140]; // zwei Bögen mit Radius 8.7
  assertClose(cloudBounds(rect, 14, 1)[0], -(34.9 / 4 + 1), 0.01);
});

for (const flatten of [false, true]) {
  const mode = flatten ? 'eingebettet' : 'als Anmerkung';
  test(`Bild ${mode}: Rand entlang der Bögen, Schrift daneben, innen frei`, async () => {
    const { bytes } = await exported(await makeTextPdf(1), [cloud({ rect: [300, 300, 440, 370] }, { x: 456, y: 370 })], { flatten });
    const view = await renderPage(bytes, 0, { scale: 3 });
    assertEqual(missing(view, [300, 300, 440, 370]), []);
    assert(view.red([456, 356, 492, 370]) > 20, 'keine Beschriftung');
    assertEqual([view.ink([310, 310, 430, 360]), view.ink([300, 400, 500, 450])], [0, 0]);
  });

  test(`Gedrehte Seite ${mode}: Rand am Ort, Schrift aufrecht`, async () => {
    // /Rotate 90: die Zeile läuft im Benutzerraum nach oben, die Oberkante zeigt nach links.
    const element = cloud({ rect: [200, 300, 270, 440] }, { x: 200, y: 450, text: 'Messingzug' });
    const { bytes } = await exported(await makeRotatedPdf(), [element], { flatten });
    const view = await renderPage(bytes, 0, { scale: 3 });
    assertEqual(missing(view, [200, 300, 270, 440]), []);
    const box = view.box([198, 449, 230, 560]);
    assert(box.width > 45 && box.height < 14, JSON.stringify(box));
    assertEqual(view.ink([215, 320, 255, 420]), 0);
  });

  test(`Plan A1 ${mode}: Rand und Beschriftung sichtbar`, async () => {
    const element = cloud({ rect: [1000, 800, 1600, 1200], width: 2 }, { x: 1606, y: 1200 });
    const { bytes } = await exported(await makePlanPdf(), [element], { flatten });
    const view = await renderPage(bytes, 0, { scale: 1 });
    assertEqual(missing(view, [1000, 800, 1600, 1200]), []);
    assert(view.red([1606, 1186, 1645, 1200]) > 10, 'keine Beschriftung');
    assertEqual(view.red([1100, 900, 1500, 1100]), 0);
    assertEqual((await annotsOf(bytes, 0)).length, flatten ? 0 : 2);
  });
}
