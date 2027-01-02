// Linien eines Plans aus der Operatorliste von pdf.js (js/planlines.js).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { makePlanPdf, makeScanPdf, makeDensePlanPdf, makeFormPdf } from './fixtures.js';
import { PDFDocument, PDFName, StandardFonts } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { openPdf } from '../js/viewer.js';
import { readPlanLines, MAX_SEGMENTS } from '../js/planlines.js';
import { createSnapIndex } from '../js/snap.js';

async function linesOf(bytes, pageIndex = 0) {
  const doc = await openPdf(bytes);
  try {
    return await readPlanLines(await doc.pdf.getPage(pageIndex + 1));
  } finally {
    await doc.pdf.destroy();
  }
}

// Eine Seite mit genau diesem Inhalt; die Schrift heisst /F1.
async function pageWith(content, annotate = null) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 400]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.node.set(PDFName.of('Resources'), doc.context.obj({ Font: { F1: font.ref } }));
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)));
  if (annotate) annotate(doc, page);
  return doc.save();
}

// Ist der Abschnitt (in einer der beiden Richtungen) dabei?
function has(segments, wanted, eps = 0.1) {
  const near = (s, w) => s.every((v, i) => Math.abs(v - w[i]) <= eps);
  const back = [wanted[2], wanted[3], wanted[0], wanted[1]];
  return segments.some((s) => near(s, wanted) || near(s, back));
}

const sorted = (segments) => segments
  .map((s) => (s[0] < s[2] || (s[0] === s[2] && s[1] <= s[3]) ? s : [s[2], s[3], s[0], s[1]]))
  .map((s) => s.map((v) => Math.round(v * 100) / 100))
  .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);

for (const [what, options] of [
  ['gewöhnliche Seite', {}],
  ['versetztes Blatt', { cropOffset: [30, 40] }],
  ['UserUnit 2', { userUnit: 2 }],
  ['versetzt, UserUnit 2, gedreht', { cropOffset: [30, 40], userUnit: 2, rotate: 90 }],
]) {
  test(`Planlinien: Enden und Kreuzungen des Plans, ${what}`, async () => {
    const { bytes, ends, crossings } = await makePlanPdf(options);
    const { segments, tooMany } = await linesOf(bytes);
    assertEqual(tooMany, false);
    assertEqual(segments.length, 13);
    const index = createSnapIndex(segments);
    for (const end of ends) {
      const hit = index.nearest([end[0] + 0.6, end[1] - 0.5], 2);
      assertEqual(hit?.kind, 'end', `Ende ${end}`);
      assertClose(hit.point, end, 0.1);
    }
    for (const crossing of crossings) {
      const hit = index.nearest([crossing[0] - 0.7, crossing[1] + 0.4], 2);
      assertEqual(hit?.kind, 'cross', `Kreuzung ${crossing}`);
      assertClose(hit.point, crossing, 0.1);
    }
    const [dx, dy] = options.cropOffset ?? [0, 0];
    assertEqual(index.nearest([200 + dx, 300 + dy], 20), null); // leere Stelle
  });
}

test('Planlinien: Linie im Form-XObject und Linie unter cm liegen richtig', async () => {
  const { bytes } = await makePlanPdf({ cropOffset: [30, 40] });
  const { segments } = await linesOf(bytes);
  assert(has(segments, [630, 440, 730, 490]), 'Form-XObject');
  assert(has(segments, [930, 540, 930, 640]), 'unter cm gedreht');
  assert(has(segments, [130, 240, 130, 140]), 'schliessende Kante des Rechtecks (h)');
  assert(has(segments, [530, 140, 680, 140]) && has(segments, [680, 140, 680, 220]), 'Rechteck (re)');
  // Nach dem Form-XObject und nach Q gilt wieder die Matrix davor: nichts liegt doppelt verschoben.
  for (const s of segments) assert(s.every((v) => v >= 30 && v <= 1300), `ausserhalb: ${s}`);
});

test('Planlinien: gezeichnet heisst Strich oder Füllung, nicht Beschneidung und nicht Text', async () => {
  const { segments, tooMany } = await linesOf(await pageWith([
    '10 10 m 50 10 l S', // Strich
    '0 0 300 300 re W n', // nur Beschneidung
    '100 100 m 150 100 l 150 150 l f', // Füllung: drei Kanten, die letzte stillschweigend
    '200 100 m 250 100 l 250 150 l s', // schliessen und Strich
    '200 200 m 250 200 l 250 250 l S', // offen: zwei Kanten
    '60 60 m 90 60 l n', // gebaut, nie gezeichnet
    'BT /F1 12 Tf 20 350 Td (Raum 12) Tj ET',
    '20 300 m 40 300 l 20 320 m 40 320 l B', // zwei Teilpfade, gefüllt und gestrichen
  ].join('\n')));
  assertEqual(tooMany, false);
  assertEqual(sorted(segments), sorted([
    [10, 10, 50, 10],
    [100, 100, 150, 100], [150, 100, 150, 150], [150, 150, 100, 100],
    [200, 100, 250, 100], [250, 100, 250, 150], [250, 150, 200, 100],
    [200, 200, 250, 200], [250, 200, 250, 250],
    [20, 300, 40, 300], [40, 300, 20, 300], [20, 320, 40, 320], [40, 320, 20, 320],
  ]));
});

test('Planlinien: «s» schliesst nur den letzten Teilpfad, und nur wenn er offen ist', async () => {
  // Letzter Teilpfad ist ein Rechteck: der offene Winkel davor bleibt offen.
  const afterRect = await linesOf(await pageWith('0 0 m 10 0 l 10 10 l 20 20 30 30 re s'));
  assertEqual(afterRect.segments.length, 6);
  assert(!has(afterRect.segments, [10, 10, 0, 0]), 'Winkel vor dem Rechteck nicht geschlossen');
  // Letzter Teilpfad ist mit «h» schon geschlossen.
  const afterClose = await linesOf(await pageWith('0 0 m 10 0 l 10 10 l 100 100 m 110 100 l 110 110 l h s'));
  assertEqual(afterClose.segments.length, 5);
  assert(has(afterClose.segments, [110, 110, 100, 100]), 'Schlusskante aus «h»');
  assert(!has(afterClose.segments, [10, 10, 0, 0]), 'erster Winkel nicht geschlossen');
  // Letzter Teilpfad offen: nur er wird geschlossen.
  const lastOpen = await linesOf(await pageWith('0 0 m 10 0 l 10 10 l 100 100 m 110 100 l 110 110 l s'));
  assertEqual(lastOpen.segments.length, 5);
  assert(has(lastOpen.segments, [110, 110, 100, 100]), 'letzter Winkel geschlossen');
  assert(!has(lastOpen.segments, [10, 10, 0, 0]), 'erster Winkel bleibt offen');
  // Füllung schliesst stillschweigend jeden offenen Teilpfad.
  const filled = await linesOf(await pageWith('0 0 m 10 0 l 10 10 l 100 100 m 110 100 l 110 110 l h f'));
  assertEqual(filled.segments.length, 6);
  assert(has(filled.segments, [10, 10, 0, 0]), 'Füllung schliesst den ersten Winkel');
});

test('Planlinien: von Kurven zählen nur die Enden', async () => {
  const { segments } = await linesOf(await pageWith([
    '300 300 m 320 340 360 340 380 300 c S',
    '100 50 m 120 50 l 140 90 160 50 v 180 20 200 50 y S',
  ].join('\n')));
  assertEqual(sorted(segments), sorted([
    [300, 300, 300, 300], [380, 300, 380, 300],
    [100, 50, 120, 50], [120, 50, 120, 50], [160, 50, 160, 50], [160, 50, 160, 50], [200, 50, 200, 50],
  ]));
  const index = createSnapIndex(segments);
  assertEqual(index.nearest([381, 301], 3), { point: [380, 300], kind: 'end' });
  assertEqual(index.nearest([340, 330], 3), null); // auf dem Bogen: nichts
});

test('Planlinien: verschachtelte Matrizen', async () => {
  const { segments } = await linesOf(await pageWith([
    'q 2 0 0 2 100 50 cm',
    'q 1 0 0 1 10 0 cm 0 0 m 10 0 l S Q',
    '1 0 0 1 0 40 cm 0 0 m 10 0 l S', // wirkt innen: erst verschieben, dann vergrössern
    'Q',
    '0 0 m 10 0 l S',
  ].join('\n')));
  assertEqual(sorted(segments), sorted([[120, 50, 140, 50], [100, 130, 120, 130], [0, 0, 10, 0]]));
});

test('Planlinien: Anmerkungen und Formularfelder zählen nicht', async () => {
  const bare = await linesOf(await pageWith('10 10 m 50 10 l S', (doc, page) => {
    const look = doc.context.register(doc.context.stream('0 0 m 80 40 l S', {
      Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 80, 40],
    }));
    page.node.addAnnot(doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Line', Rect: [300, 200, 380, 240], L: [300, 200, 380, 240], F: 4, AP: { N: look },
    })));
  }));
  assertEqual(sorted(bare.segments), [[10, 10, 50, 10]]);
  // Das Formular hat gezeichnete Rahmen, aber keine Linie liegt schief in einem Feld.
  const form = await linesOf(await makeFormPdf());
  assertEqual(form.tooMany, false);
});

test('Planlinien: Seite nur mit Bild hat keine Linien', async () => {
  assertEqual(await linesOf(await makeScanPdf()), { segments: [], tooMany: false });
});

test('Planlinien: genau an der Obergrenze noch alles, eine Linie mehr ist zu viel', async () => {
  const one = await linesOf(await makeDensePlanPdf(1234));
  assertEqual([one.segments.length, one.tooMany], [1234, false]);
  assert(has(one.segments, [20, 20, 22, 22]) && has(one.segments, [20 + 233 * 2.3, 23, 22 + 233 * 2.3, 25]));
  const full = await linesOf(await makeDensePlanPdf(MAX_SEGMENTS));
  assertEqual([full.segments.length, full.tooMany], [MAX_SEGMENTS, false]);
  assertEqual(await linesOf(await makeDensePlanPdf(MAX_SEGMENTS + 1)), { segments: [], tooMany: true });
});

// Zeitgrenze reichlich: die Seite wird dabei von pdf.js vollständig gelesen.
test('Planlinien: 200 000 Linien sind zu viele, und das steht rasch fest', async () => {
  const doc = await openPdf(await makeDensePlanPdf(200_000));
  try {
    const page = await doc.pdf.getPage(1);
    const begun = performance.now();
    const result = await readPlanLines(page);
    const took = performance.now() - begun;
    assertEqual(result, { segments: [], tooMany: true });
    assert(took < 3000, `dauert ${Math.round(took)} ms`);
  } finally {
    await doc.pdf.destroy();
  }
});
