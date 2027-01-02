// Masse im gespeicherten PDF: die Strecke als Mass-Anmerkung (/Line mit /Measure),
// eingebettet als Seiteninhalt, und das Wiederlesen der eigenen Daten.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { takeElements } from '../js/export/roundtrip.js';
import { createState } from '../js/model.js';
import { measureGeometry } from '../js/measure.js';
import { makePlanPdf, makeScanPdf } from './fixtures.js';
import { annotsOf, textItemsOf, withPage } from './pdf-reader.js';
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFStream, decodePDFRawStream,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const RED = [0.85, 0, 0];
const scaleOf = (ratio, calibrated = false) => ({ ratio, calibrated });
const distance = (points, fields = {}) => ({
  id: 'el-m', pageId: 'p1', type: 'measure', kind: 'distance', points, offset: 0, scale: scaleOf(100),
  unit: 'm', decimals: 2, color: RED, width: 1, size: 10, ...fields,
});
const textEl = { id: 'el-t', pageId: 'p1', type: 'text', x: 700, y: 700, w: 100, text: 'eins', size: 12, color: [0, 0, 0] };
const rectEl = { id: 'el-r', pageId: 'p1', type: 'rect', rect: [700, 500, 800, 600], color: [0, 0, 1], width: 2 };

// Wie takeElements ein Element zurückgibt: die Seite steht am Schluss.
const back = ({ pageId, ...el }) => ({ ...el, pageId });

// Zustand mit einer Seite; pageScale: ihr Massstab.
function stateOf(bytes, elements, pageScale = scaleOf(100)) {
  const state = createState(bytes, 'plan.pdf', 1);
  const pages = pageScale ? [{ ...state.pages[0], scale: pageScale }] : state.pages;
  return { ...state, pages, elements };
}
const exported = async (bytes, elements, { pageScale, ...options } = {}) => (
  (await exportPdf(stateOf(bytes, elements, pageScale), options)).bytes);

// pdf-lib-Objekt als gewöhnlicher Wert.
function plain(value) {
  if (value instanceof PDFArray) return value.asArray().map((item) => plain(value.context.lookup(item)));
  if (value instanceof PDFDict) {
    // Ohne den Verweis auf die Seite: von dort ginge es im Kreis.
    return Object.fromEntries([...value.entries()].filter(([key]) => key !== PDFName.of('P'))
      .map(([key, item]) => [key.decodeText(), plain(value.context.lookup(item))]));
  }
  if (value instanceof PDFStream) return '<stream>';
  if (value instanceof PDFNumber) return value.asNumber();
  if (value instanceof PDFName) return value.decodeText();
  if (value?.decodeText) return value.decodeText();
  if (value?.asBoolean) return value.asBoolean();
  return value;
}

// Die Anmerkungen der ersten Seite: [{ dict: gewöhnliche Werte, ops: ihr Erscheinungsbild }].
async function annotations(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const annots = doc.getPage(0).node.Annots();
  return Array.from({ length: annots?.size() ?? 0 }, (_, i) => {
    const dict = annots.lookup(i);
    const look = dict.lookup(PDFName.of('AP'))?.lookup(PDFName.of('N'));
    return {
      dict: plain(dict),
      ops: look instanceof PDFStream ? new TextDecoder().decode(decodePDFRawStream(look).decode()) : null,
      bbox: look instanceof PDFStream ? plain(look.dict.lookup(PDFName.of('BBox'))) : null,
    };
  });
}
const lineOf = async (bytes) => (await annotations(bytes)).find(({ dict }) => dict.Subtype === 'Line');

// Die eigenen Daten der Datei (Info-Eintrag), oder null.
async function dataOf(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const raw = doc.getInfoDict().lookup(PDFName.of('PDFWerk'));
  return raw ? JSON.parse(raw.decodeText()) : null;
}

// Aus den Operatoren: Punkte der Striche, Textmatrizen und geschriebene Texte.
function readOps(ops) {
  const points = [...ops.matchAll(/(-?[\d.]+) (-?[\d.]+) [ml]\b/g)].map((match) => [Number(match[1]), Number(match[2])]);
  const matrices = [...ops.matchAll(/((?:-?[\d.]+ ){6})Tm/g)].map((match) => match[1].trim().split(' ').map(Number));
  const texts = [...ops.matchAll(/<([0-9A-Fa-f]*)> Tj/g)]
    .map((match) => match[1].match(/../g).map((hex) => String.fromCharCode(parseInt(hex, 16))).join(''));
  return { points, matrices, texts };
}

const inside = ([x, y], [x0, y0, x1, y1], room = 0) => x >= x0 - room && x <= x1 + room && y >= y0 - room && y <= y1 + room;

// Zeichnet die erste Seite samt Anmerkungen und liefert den Umriss alles Roten
// im Benutzerraum der Seite: [x0, y0, x1, y1] (Seite nicht gedreht).
const redBounds = (bytes, scale = 2) => withPage(bytes, 0, async (page, info) => {
  const viewport = page.getViewport({ scale: scale / page.userUnit });
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.ceil(viewport.width), height: Math.ceil(viewport.height) });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < canvas.width * canvas.height; i += 1) {
    const [r, g, b] = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    if (!(r > 120 && r - g > 40 && r - b > 40)) continue;
    const [x, y] = [i % canvas.width, Math.floor(i / canvas.width)];
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x + 1);
    box[3] = Math.max(box[3], y + 1);
  }
  const [left, , , top] = info.box;
  return [left + box[0] / scale, top - box[3] / scale, left + box[2] / scale, top - box[1] / scale];
});

test('Strecke: /Line mit /IT /LineDimension, Zahl, Massstab und Zahlenformat', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends; // die 200-pt-Kante
  const { dict, ops } = await lineOf(await exported(plan.bytes, [distance([p, q])]));
  assertEqual([dict.Type, dict.Subtype, dict.IT, dict.Contents, dict.NM, dict.T], ['Annot', 'Line', 'LineDimension', '7.06 m', 'el-m', 'PDF-Werk']);
  assertEqual([dict.L, dict.LE, dict.Cap, dict.C, dict.BS, dict.F], [[...p, ...q], ['Slash', 'Slash'], true, RED, { W: 1 }, 4]);
  assertEqual(['LL', 'LLE', 'LLO'].filter((key) => key in dict), [], 'Hilfslinien ohne Versatz');
  const { Measure: measure } = dict;
  assertEqual([measure.Type, measure.Subtype, measure.R], ['Measure', 'RL', '1 mm = 100 mm']);
  const [x] = measure.X;
  assertEqual([x.Type, x.U, x.D, x.F, x.RD, x.RT], ['NumberFormat', 'm', 100, 'D', '.', '']);
  assertClose(x.C * 200, 7.056, 0.005);
  assertClose(x.C, (25.4 / 72) * 100 / 1000, 1e-9);
  // Länge und Fläche rechnen ab der Einheit von X nicht neu um.
  assertEqual([measure.D.length, measure.D[0].U, measure.D[0].C, measure.D[0].D], [1, 'm', 1, 100]);
  assertEqual([measure.A.length, measure.A[0].U, measure.A[0].C], [1, 'm²', 1]);
  // Das Erscheinungsbild: rote Striche mit runden Enden und Verbindungen, die Zahl als Text.
  assert(ops.includes('0.85 0 0 RG') && ops.includes('1 w 1 J 1 j'), ops);
  assertEqual(readOps(ops).texts, ['7.06 m']);
});

test('Strecke: die Masslinie versetzt schreibt /LL; Einheit und Stellen stehen im Format', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  // Nach links der Richtung versetzt: im PDF zählt /LL im Uhrzeigersinn, also negativ.
  const left = await lineOf(await exported(plan.bytes, [distance([p, q], { offset: 30, unit: 'cm', decimals: 1 })]));
  assertEqual([left.dict.LL, left.dict.LLE, left.dict.LLO, left.dict.Contents], [-30, 0, 0, '705.6 cm']);
  const [x] = left.dict.Measure.X;
  assertEqual([x.U, x.D], ['cm', 10]);
  assertClose(x.C * 200, 705.6, 0.05);
  assertEqual(left.dict.Measure.A[0].U, 'cm²');
  const right = await lineOf(await exported(plan.bytes, [distance([p, q], { offset: -12.5, unit: 'mm', decimals: 0 })]));
  assertEqual([right.dict.LL, right.dict.Contents, right.dict.Measure.X[0].D], [12.5, '7056 mm', 1]);
  // /L bleibt die gemessene Strecke.
  assertEqual([left.dict.L, right.dict.L], [[...p, ...q], [...p, ...q]]);
});

test('Strecke: die Datei zeichnet genau die Geometrie aus measureGeometry, nichts ragt über /Rect', async () => {
  const plan = await makePlanPdf();
  const cases = [
    distance([plan.ends[0], plan.ends[1]]),
    distance([plan.ends[0], plan.ends[2]], { offset: 40, width: 3, size: 14 }), // schräg, versetzt, dick
    distance([plan.ends[1], plan.ends[2]], { offset: -25 }), // senkrecht
  ];
  for (const el of cases) {
    const { dict, ops, bbox } = await lineOf(await exported(plan.bytes, [el]));
    const geometry = measureGeometry(el, { userUnit: 1, rotation: 0, pageScale: scaleOf(100) });
    assertClose(dict.Rect, geometry.bounds, 0.001);
    assertEqual(bbox, dict.Rect);
    const { points, matrices, texts } = readOps(ops);
    assertClose(points.flat(), geometry.strokes.flat(2), 0.001);
    // Jeder Strich liegt samt halber Breite und runden Enden im Rahmen.
    for (const point of points) assert(inside(point, dict.Rect, -el.width / 2), `${point} ragt über ${dict.Rect}`);
    assertEqual(texts, geometry.labels.map((label) => label.text));
    const [label] = geometry.labels;
    const turn = (label.angle * Math.PI) / 180;
    assertClose(matrices[0].slice(0, 4), [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn)], 1e-4);
    // Der Text beginnt links der Mitte seiner Grundlinie und liegt im Rahmen.
    const [, , , , tx, ty] = matrices[0];
    const half = Math.hypot(label.at[0] - tx, label.at[1] - ty);
    assert(half > el.size && half < 3 * el.size, `halbe Breite der Zahl ${half}`);
    assertClose([tx + half * Math.cos(turn), ty + half * Math.sin(turn)], label.at, 0.01);
    assert(inside([tx, ty], dict.Rect) && inside(label.at, dict.Rect), 'Zahl ausserhalb des Rahmens');
  }
});

test('Strecke: gezeichnet liegt nichts Rotes ausserhalb von /Rect, und die Striche reichen bis an die Enden', async () => {
  const scan = await makeScanPdf();
  const el = distance([[120, 300], [380, 420]], { offset: 30 });
  for (const flatten of [false, true]) {
    const bytes = await exported(scan, [el], { flatten });
    const { bounds } = measureGeometry(el, { userUnit: 1, rotation: 0, pageScale: scaleOf(100) });
    const red = await redBounds(bytes);
    assert(red[0] >= bounds[0] - 0.6 && red[1] >= bounds[1] - 0.6 && red[2] <= bounds[2] + 0.6 && red[3] <= bounds[3] + 0.6,
      `Rot ${red} ausserhalb ${bounds} (eingebettet: ${flatten})`);
    // Links und rechts bestimmen die Striche den Umriss, nicht die Schrift.
    assertClose([red[0], red[2]], [bounds[0] + 0.5, bounds[2] - 0.5], 1.2);
  }
});

test('Strecke: UserUnit 2 und versetztes Blatt schreiben die wahre Länge, die Anmerkung liegt auf der Kante', async () => {
  const crop = [30, 40];
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: crop });
  const [p, q] = plan.ends;
  assertEqual(p, [130, 140]);
  const bytes = await exported(plan.bytes, [distance([p, q])]);
  const { dict, ops } = await lineOf(bytes);
  assertEqual([dict.Contents, dict.L, dict.Measure.R], ['14.11 m', [...p, ...q], '1 mm = 100 mm']);
  assertClose(dict.Measure.X[0].C * 200, 14.111, 0.005);
  assertEqual(readOps(ops).texts, ['14.11 m']);
  const geometry = measureGeometry(distance([p, q]), { userUnit: 2, rotation: 0, pageScale: scaleOf(100) });
  assertClose(dict.Rect, geometry.bounds, 0.001);
  // Gezeichnet: das Rote beginnt und endet an den Enden der Kante (halber Endstrich daneben).
  const red = await redBounds(bytes);
  assertClose([red[0], red[2]], [p[0] - 2.5, q[0] + 2.5], 1.5);
  assert(red[1] > p[1] - 5 && red[1] < p[1] && red[3] > p[1] + 5 && red[3] < p[1] + 20, `Höhe des Roten: ${red}`);
  // pdf.js sieht die Anmerkung an derselben Stelle.
  const [seen] = (await annotsOf(bytes, 0)).filter((annot) => annot.subtype === 'Line');
  assertClose(seen.rect, geometry.bounds, 0.001);
  // Eingebettet steht dieselbe Zahl im Seiteninhalt.
  const flat = await exported(plan.bytes, [distance([p, q])], { flatten: true });
  assert((await textItemsOf(flat, 0)).some((item) => item.str === '14.11 m'), 'Zahl fehlt im Seiteninhalt');
});

test('Strecke: auf der gedrehten Seite gleicher Wert, die Zahl von rechts lesbar wie am Bildschirm', async () => {
  const plan = await makePlanPdf({ rotate: 90 });
  const [p, q] = plan.ends; // waagrecht im Benutzerraum, am Bildschirm senkrecht
  const el = distance([p, q]);
  const { dict, ops } = await lineOf(await exported(plan.bytes, [el]));
  const geometry = measureGeometry(el, { userUnit: 1, rotation: 90, pageScale: scaleOf(100) });
  assertEqual(dict.Contents, '7.06 m');
  assertClose(dict.Rect, geometry.bounds, 0.001);
  assertEqual(geometry.labels[0].angle, 180);
  assertClose(readOps(ops).matrices[0].slice(0, 4), [-1, 0, 0, -1], 1e-6);
  // Ohne Drehung steht sie aufrecht.
  const upright = await lineOf(await exported((await makePlanPdf()).bytes, [el]));
  assertClose(readOps(upright.ops).matrices[0].slice(0, 4), [1, 0, 0, 1], 1e-6);
  // In der App gedreht (addRotation) gilt dieselbe Regel.
  const state = stateOf((await makePlanPdf()).bytes, [el]);
  state.pages = [{ ...state.pages[0], addRotation: 90 }];
  const turned = await lineOf((await exportPdf(state)).bytes);
  assertClose(readOps(turned.ops).matrices[0].slice(0, 4), [-1, 0, 0, -1], 1e-6);
});

test('Strecke: kalibrierter Massstab schreibt /R mit vier gültigen Stellen; abweichender steht hinter der Zahl', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const odd = scaleOf(98.7654321, true);
  const own = await lineOf(await exported(plan.bytes, [distance([p, q], { scale: odd })], { pageScale: odd }));
  assertEqual([own.dict.Measure.R, own.dict.Contents], ['1 mm = 98.77 mm', '6.97 m']);
  assertClose(own.dict.Measure.X[0].C * 200, 6.9684, 0.0005); // gerechnet wird mit dem genauen Wert
  // Seite 1:100, Mass kalibriert: ohne „≈“, das die Schrift nicht schreiben kann.
  const other = await lineOf(await exported(plan.bytes, [distance([p, q], { scale: odd })]));
  assertEqual([other.dict.Contents, readOps(other.ops).texts], ['6.97 m (~1:98.8)', ['6.97 m (~1:98.8)']]);
  const detail = await lineOf(await exported(plan.bytes, [distance([p, q], { scale: scaleOf(20) })]));
  assertEqual([detail.dict.Contents, readOps(detail.ops).texts, detail.dict.Measure.R], ['1.41 m (1:20)', ['1.41 m (1:20)'], '1 mm = 20 mm']);
  // Vergrösserung 2:1 und ein krummer getippter Massstab.
  const large = await lineOf(await exported(plan.bytes, [distance([p, q], { scale: scaleOf(0.5), unit: 'mm', decimals: 1 })], { pageScale: scaleOf(0.5) }));
  assertEqual([large.dict.Measure.R, large.dict.Contents], ['2 mm = 1 mm', '35.3 mm']);
  const typed = await lineOf(await exported(plan.bytes, [distance([p, q], { scale: scaleOf(12345) })], { pageScale: scaleOf(12345) }));
  assertEqual(typed.dict.Measure.R, '1 mm = 12345 mm');
});

test('Strecke ohne gültigen Massstab: Striche, aber keine Zahl, auch nicht in der Datei', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  for (const scale of [undefined, scaleOf(0), scaleOf(NaN)]) {
    const bytes = await exported(plan.bytes, [distance([p, q], { scale })]);
    const { dict, ops } = await lineOf(bytes);
    assertEqual(['Contents', 'Measure'].filter((key) => key in dict), [], `Massstab ${JSON.stringify(scale)}`);
    assertEqual([readOps(ops).texts, /BT|Tj/.test(ops), readOps(ops).points.length > 0], [[], false, true]);
    const flat = await exported(plan.bytes, [distance([p, q], { scale })], { flatten: true });
    assertEqual((await textItemsOf(flat, 0)).filter((item) => /\d/.test(item.str)), []);
  }
});

test('Endgültig einbetten: Striche und Zahl im Seiteninhalt, keine Anmerkung; der Massstab der Seite bleibt in den Daten', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const bytes = await exported(plan.bytes, [distance([p, q]), textEl], { flatten: true });
  assertEqual(await annotations(bytes), []);
  assert((await textItemsOf(bytes, 0)).some((item) => item.str === '7.06 m'), 'pdf.js liest die Zahl nicht');
  assertEqual(await dataOf(bytes), { v: 2, elements: [], scales: [{ page: 0, scale: scaleOf(100) }] });
  const taken = await takeElements(await PDFDocument.load(bytes, { updateMetadata: false }));
  assertEqual([taken.elements, taken.scales], [[], [{ page: 0, scale: scaleOf(100) }]]);
  assertEqual(await dataOf(taken.bytes), null);
  assert((await textItemsOf(taken.bytes, 0)).some((item) => item.str === '7.06 m'), 'Zahl nach dem Lesen weg');
});

test('Version der Daten: 2 mit Mass oder Massstab, sonst weiter 1', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const plainFile = await exported(plan.bytes, [textEl, rectEl], { pageScale: null });
  const before = await dataOf(plainFile);
  assertEqual([before.v, Object.keys(before), before.elements.map((item) => Object.keys(item))], [1, ['v', 'elements'], [['page', 'ids', 'el'], ['page', 'ids', 'el']]]);
  assertEqual(await dataOf(await exported(plan.bytes, [], { pageScale: null })), null);
  // Nur ein Massstab.
  assertEqual(await dataOf(await exported(plan.bytes, [])), { v: 2, elements: [], scales: [{ page: 0, scale: scaleOf(100) }] });
  const scaled = await dataOf(await exported(plan.bytes, [textEl]));
  assertEqual([scaled.v, scaled.elements.length, scaled.scales], [2, 1, [{ page: 0, scale: scaleOf(100) }]]);
  // Ein Mass (sein Massstab steht bei ihm), auch wenn die Seite keinen mehr trägt.
  const bytes = await exported(plan.bytes, [distance([p, q]), textEl], { pageScale: null });
  const data = await dataOf(bytes);
  assertEqual([data.v, 'scales' in data, data.elements.map(({ el }) => el.type)], [2, false, ['measure', 'text']]);
  const { dict } = await lineOf(bytes);
  const [measured] = data.elements;
  assertEqual(measured.mark, `${dict.Rect.map((value) => Math.round(value * 100) / 100).join(' ')}|7.06 m`);
  assertEqual([measured.ids, measured.page, measured.el.scale, 'pageId' in measured.el], [['el-m'], 0, scaleOf(100), false]);
  assert(!('mark' in data.elements[1]), 'Kennung bei einem Text');
});

test('Wiederlesen: Mass und Massstab kommen zurück, die Anmerkung verschwindet aus der Datei', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: [30, 40] });
  const el = distance([plan.ends[0], plan.ends[1]], { offset: 20, unit: 'cm', decimals: 1 });
  const bytes = await exported(plan.bytes, [el, textEl, rectEl], { pageScale: scaleOf(50) });
  const taken = await takeElements(await PDFDocument.load(bytes, { updateMetadata: false }));
  assertEqual(taken.elements, [el, textEl, rectEl].map(back));
  assertEqual(taken.scales, [{ page: 0, scale: scaleOf(50) }]);
  assertEqual([await annotations(taken.bytes), await dataOf(taken.bytes)], [[], null]);
  // Nochmals gespeichert: dieselbe Anmerkung, nicht doppelt.
  const again = await exported(taken.bytes, taken.elements, { pageScale: taken.scales[0].scale });
  const lines = (await annotations(again)).filter(({ dict }) => dict.Subtype === 'Line');
  assertEqual([lines.length, lines[0].dict.Contents], [1, '1411.1 cm (1:100)']);
});

test('Nur Massstäbe in der Datei: takeElements liefert sie ohne Elemente', async () => {
  const plan = await makePlanPdf();
  const bytes = await exported(plan.bytes, [], { pageScale: scaleOf(98.7654321, true) });
  const taken = await takeElements(await PDFDocument.load(bytes, { updateMetadata: false }));
  assertEqual([taken.elements, taken.scales], [[], [{ page: 0, scale: scaleOf(98.7654321, true) }]]);
  assertEqual(await dataOf(taken.bytes), null);
  // Ohne alles: weiter null.
  assertEqual(await takeElements(await PDFDocument.load(plan.bytes)), null);
});

// Die Leseregel der Fassung vor den Massen (roundtrip.js, Stufe 1), wörtlich.
function readDataStage1(doc) {
  const VERSION = 1;
  const raw = doc.getInfoDict().lookup(PDFName.of('PDFWerk'));
  if (!raw?.decodeText) return null;
  const data = JSON.parse(raw.decodeText());
  return data?.v === VERSION && Array.isArray(data.elements) ? data.elements : null;
}

test('Ältere Fassung der App: sie liest aus einer Datei mit Mass nichts und lässt die Anmerkungen stehen', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const bytes = await exported(plan.bytes, [distance([p, q]), textEl]);
  assertEqual(readDataStage1(await PDFDocument.load(bytes, { updateMetadata: false })), null);
  // Eine Datei ohne Mass und Massstab liest sie weiter.
  const old = await exported(plan.bytes, [textEl], { pageScale: null });
  assertEqual(readDataStage1(await PDFDocument.load(old, { updateMetadata: false })).length, 1);
  // Sie öffnet die Datei ohne Elemente und speichert: Mass und Text bleiben als Anmerkungen.
  const saved = (await exportPdf(createState(bytes, 'plan.pdf', 1))).bytes;
  const kept = await annotations(saved);
  assertEqual(kept.map(({ dict }) => dict.Subtype), ['Line', 'FreeText']);
  const [{ dict, ops }] = kept;
  assertEqual([dict.IT, dict.Contents, dict.Measure.R, dict.NM], ['LineDimension', '7.06 m', '1 mm = 100 mm', 'el-m']);
  assertEqual(readOps(ops).texts, ['7.06 m']);
  assertEqual(await dataOf(saved), null);
});

// Ändert die Anmerkung des Masses wie ein anderes Programm.
async function changedElsewhere(bytes, change) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const annots = doc.getPage(0).node.Annots();
  const line = Array.from({ length: annots.size() }, (_, i) => annots.lookup(i))
    .find((dict) => dict.lookup(PDFName.of('Subtype')) === PDFName.of('Line'));
  change(line, doc);
  return doc.save({ updateFieldAppearances: false });
}

test('In einem anderen Programm verändert: das Mass bleibt fremde Anmerkung, die übrigen Elemente kommen', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const bytes = await exported(plan.bytes, [textEl, distance([p, q]), rectEl]);
  const changes = {
    'um 5 pt verschoben': (line, doc) => {
      const rect = line.lookup(PDFName.of('Rect')).asArray().map((value) => value.asNumber());
      line.set(PDFName.of('Rect'), doc.context.obj(rect.map((value, i) => value + (i % 2 ? 0 : 5))));
    },
    'Text geändert': (line) => line.set(PDFName.of('Contents'), PDFHexString.fromText('9.99 m')),
    'Text entfernt': (line) => line.delete(PDFName.of('Contents')),
  };
  for (const [name, change] of Object.entries(changes)) {
    const foreign = await changedElsewhere(bytes, change);
    const taken = await takeElements(await PDFDocument.load(foreign, { updateMetadata: false }));
    assertEqual(taken.elements, [textEl, rectEl].map(back), name);
    assertEqual(taken.scales, [{ page: 0, scale: scaleOf(100) }], name);
    const left = await annotations(taken.bytes);
    assertEqual(left.map(({ dict }) => [dict.Subtype, dict.NM]), [['Line', 'el-m']], name);
    assertEqual(left[0].dict.Measure.R, '1 mm = 100 mm', name);
    // Beim nächsten Speichern bleibt sie, wie das andere Programm sie hinterliess.
    const again = await exported(taken.bytes, taken.elements);
    const [line] = (await annotations(again)).filter(({ dict }) => dict.Subtype === 'Line');
    const [was] = (await annotations(foreign)).filter(({ dict }) => dict.Subtype === 'Line');
    assertEqual([line.dict.Rect, line.dict.Contents, line.ops], [was.dict.Rect, was.dict.Contents, was.ops], name);
    assertEqual((await dataOf(again)).elements.map(({ el }) => el.type), ['text', 'rect'], name);
  }
  // Unverändert kommt es zurück.
  const same = await changedElsewhere(bytes, () => {});
  const taken = await takeElements(await PDFDocument.load(same, { updateMetadata: false }));
  assertEqual(taken.elements.map((el) => el.type), ['text', 'measure', 'rect']);
});

test('Kaputte Daten: ein Mass ohne brauchbaren Massstab oder ohne Kennung wird kein Element; kaputte Massstäbe fallen weg', async () => {
  const plan = await makePlanPdf();
  const [p, q] = plan.ends;
  const bytes = await exported(plan.bytes, [distance([p, q]), textEl]);
  const rewritten = async (change) => {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const data = JSON.parse(doc.getInfoDict().lookup(PDFName.of('PDFWerk')).decodeText());
    change(data);
    doc.getInfoDict().set(PDFName.of('PDFWerk'), PDFHexString.fromText(JSON.stringify(data)));
    return takeElements(doc);
  };
  const broken = {
    'Massstab 1:0': (data) => { data.elements[0].el.scale = scaleOf(0); },
    'ohne Massstab': (data) => { delete data.elements[0].el.scale; },
    'ein Punkt': (data) => { data.elements[0].el.points = [[1, 2]]; },
    'fremde Einheit': (data) => { data.elements[0].el.unit = 'km'; },
    'ohne Kennung': (data) => { delete data.elements[0].mark; },
  };
  for (const [name, change] of Object.entries(broken)) {
    const taken = await rewritten(change);
    assertEqual(taken.elements, [back(textEl)], name);
    assertEqual((await annotations(taken.bytes)).map(({ dict }) => dict.Subtype), ['Line'], name);
  }
  const scales = await rewritten((data) => {
    data.scales = [{ page: 0, scale: scaleOf(-5) }, { page: 7, scale: scaleOf(20) }, null, { page: 0, scale: { ratio: 50 } }];
  });
  assertEqual([scales.elements.length, scales.scales], [2, []]);
  const none = await rewritten((data) => { data.scales = 'x'; });
  assertEqual([none.elements.length, none.scales], [2, []]);
  // Eine unbekannte Fassung der Daten wird nicht gelesen.
  assertEqual(await rewritten((data) => { data.v = 3; }), null);
});
