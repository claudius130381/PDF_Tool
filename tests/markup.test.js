// Markierungen: Textgeometrie (rein) und Export.
import { test, assert, assertEqual, assertClose } from './runner.js';
import {
  rectsToQuads, mergeLineRects, textSegments, textQuads, bandQuad,
} from '../js/textgeometry.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { makeTextPdf, makeRotatedPdf } from './fixtures.js';
import { annotsOf, withPage } from './pdf-reader.js';
import { PDFDocument, PDFName, PDFArray, PDFDict } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const YELLOW = [1, 0.92, 0.23];
const RED = [0.85, 0, 0];

test('rectsToQuads: oben links, oben rechts, unten links, unten rechts', () => {
  assertEqual(rectsToQuads([[10, 20, 110, 32]]), [[10, 32, 110, 32, 10, 20, 110, 20]]);
});

test('mergeLineRects fasst nur Rechtecke derselben Zeile zusammen', () => {
  assertEqual(mergeLineRects([[10, 20, 50, 32], [51, 20, 110, 32], [10, 40, 80, 52]]), [[10, 20, 110, 32], [10, 40, 80, 52]]);
  // Abstand 3 pt und halbe Überlappung reichen nicht.
  assertEqual(mergeLineRects([[0, 0, 10, 10], [13, 0, 20, 10]]).length, 2);
  assertEqual(mergeLineRects([[0, 0, 10, 10], [10, 5, 20, 15]]).length, 2);
  // Auch wenn erst das dritte die Lücke schliesst.
  assertEqual(mergeLineRects([[0, 0, 10, 10], [20, 0, 30, 10], [9, 0, 21, 10]]), [[0, 0, 30, 10]]);
});

// Jedes Zeichen 10 pt breit (Schrift 10 pt, item.width passend).
const measure = (text) => text.length;
const item = (str, x, y, { size = 10, angle = 0 } = {}) => {
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return {
    str, dir: 'ltr', width: str.length * 10, height: size, fontName: 'f',
    transform: [size * cos, size * sin, -size * sin, size * cos, x, y],
  };
};
const content = (...items) => ({ items, styles: { f: { ascent: 0.8, descent: -0.2, fontFamily: 'serif' } } });
const segments = (...items) => textSegments(content(...items), measure);

const round = (quads) => quads.map((quad) => quad.map((v) => Math.round(v * 10) / 10 + 0));

test('Innerhalb einer Zeile: auf Zeichengrenzen gerundet, auch rückwärts gezogen', () => {
  const text = segments(item('abcdefgh', 100, 500));
  const want = [[120, 508, 150, 508, 120, 498, 150, 498]];
  assertEqual(round(textQuads(text, [122, 503], [148, 503], 2)), want);
  assertEqual(round(textQuads(text, [148, 503], [122, 503], 2)), want);
});

test('Kein Text unter dem Startpunkt: null; leerer Bereich: nichts', () => {
  const text = segments(item('abc', 100, 500));
  assertEqual(textQuads(text, [100, 600], [130, 500], 2), null);
  assertEqual(textQuads(text, [111, 503], [112, 503], 2), []);
  assertEqual(textQuads([], [100, 503], [130, 503], 2), null);
});

test('Mehrere Zeilen: Rest der ersten, ganze mittlere, Anfang der letzten; andere Spalte bleibt', () => {
  const text = segments(
    item('aaaaaaaaaa', 100, 500), item('rechts', 400, 500),
    item('bbbbbbbbbbbb', 100, 485), item('rechts', 400, 485),
    item('cccccccccc', 100, 470),
  );
  assertEqual(round(textQuads(text, [150, 503], [140, 473], 2)), [
    [150, 508, 200, 508, 150, 498, 200, 498],
    [100, 493, 220, 493, 100, 483, 220, 483],
    [100, 478, 140, 478, 100, 468, 140, 468],
  ]);
  // Über das Zeilenende hinaus gezogen: bis zum Ende der Zeile.
  assertEqual(round(textQuads(text, [150, 503], [260, 503], 2)), [[150, 508, 200, 508, 150, 498, 200, 498]]);
});

test('Wortstücke einer Zeile ergeben ein Quad; Leerraum in Tabellen trennt', () => {
  const text = segments(item('abc', 100, 500), item(' ', 130, 500), item('def', 140, 500), item('xyz', 300, 500));
  assertEqual(round(textQuads(text, [100, 503], [170, 503], 2)), [[100, 508, 170, 508, 100, 498, 170, 498]]);
  assertEqual(textQuads(text, [100, 503], [330, 503], 2).length, 2);
});

// Zwei Spalten zu 100 pt, 10 pt Schrift, 12 pt Steg.
const column = (x, lines) => lines.map((str, i) => item(str, x, 500 - i * 12));

test('Schmaler Spaltensteg: ein Ziehen in der linken Spalte bleibt links', () => {
  const text = segments(
    ...column(100, ['aaaaaaaaaa', 'bbbbbbbbbb', 'cccccccccc']),
    ...column(212, ['dddddddddd', 'eeeeeeeeee', 'ffffffffff']),
  );
  assertEqual(round(textQuads(text, [150, 503], [140, 479], 2)), [
    [150, 508, 200, 508, 150, 498, 200, 498],
    [100, 496, 200, 496, 100, 486, 200, 486],
    [100, 484, 140, 484, 100, 474, 140, 474],
  ]);
});

test('Spaltensteg auch mit kurzen Zeilen und unter einer durchgehenden Überschrift', () => {
  const text = segments(
    item('Überschrift über beide Seiten', 100, 512),
    ...column(100, ['aaaaaaaaaa', 'bbb', 'cccccccccc', 'dddddddddd']),
    ...column(212, ['eeeeeeeeee', 'ffffffffff', 'gggggggggg', 'hhhhhhhhhh']),
  );
  assertEqual(textQuads(text, [150, 503], [140, 467], 2).filter((quad) => quad[2] > 201), []);
});

test('Lücken in einer Spalte (Blocksatz, Tabulator) trennen die Zeile nicht', () => {
  // Nur eine Zeile hat die Lücke von 12 pt, die anderen laufen durch.
  const text = segments(
    item('aaaaaaaaaaaaaaaaaaaa', 100, 512),
    item('bbbbbbbbbb', 100, 500), item('cccccccc', 212, 500),
    item('dddddddddddddddddddd', 100, 488),
    // Lücken an wechselnden Stellen, wie im Blocksatz.
    item('eeeee', 100, 476), item('fffffffffffff', 162, 476),
    item('ggggggggggg', 100, 464), item('hhhhhhh', 222, 464),
    item('iiiiiiii', 100, 452), item('jjjjjjjjjj', 192, 452),
  );
  for (const y of [503, 479, 467, 455]) {
    assertEqual(textQuads(text, [100, y], [292, y], 2).length, 1, `Zeile bei ${y} geteilt`);
  }
});

test('Weit hinter einer kurzen letzten Zeile gezogen bleibt es diese Zeile', () => {
  const text = segments(
    item('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 100, 500),
    item('bbb', 100, 488),
  );
  const want = [
    [150, 508, 500, 508, 150, 498, 500, 498],
    [100, 496, 130, 496, 100, 486, 130, 486],
  ];
  assertEqual(round(textQuads(text, [150, 503], [590, 491], 2)), want);
  // Auch knapp über ihrer Mitte, wo die lange Zeile näher an der Zeigerstelle liegt.
  assertEqual(round(textQuads(text, [150, 503], [590, 495], 2)), want);
  // Unterhalb des Absatzes: die letzte Zeile.
  assertEqual(round(textQuads(text, [150, 503], [590, 300], 2)), want);
});

test('Gedrehter Text: die Quads folgen der Schrift', () => {
  const up = Math.PI / 2;
  const text = segments(item('abcdef', 200, 100, { angle: up }));
  // Läuft nach oben, „oben“ der Schrift zeigt nach links.
  assertEqual(round(textQuads(text, [197, 110], [197, 140], 2)), [[192, 110, 192, 140, 202, 110, 202, 140]]);
});

test('Balken: entlang der Ziehstrecke, Oberkante am Bildschirm oben', () => {
  assertEqual(bandQuad([10, 100], [110, 100], 14, 'middle'), [10, 93, 110, 93, 10, 107, 110, 107]);
  assertEqual(bandQuad([110, 100], [10, 100], 14, 'middle'), [10, 93, 110, 93, 10, 107, 110, 107]);
  assertEqual(bandQuad([10, 100], [110, 100], 14, 'bottom'), [10, 86, 110, 86, 10, 100, 110, 100]);
});

// --- Export ---

const element = (type, quads, color, id = 'el-1') => ({ id, pageId: 'p1', type, quads, color });
const QUAD = [72, 782, 200, 782, 72, 767, 200, 767]; // über „Seite 1 Zeile 1“

async function exported(src, elements, { flatten = false } = {}) {
  return (await exportPdf({ ...createState(src, 'a.pdf', 1), elements }, { flatten })).bytes;
}

// Zählt Pixel je Farbklasse im PDF-Rechteck (ungedrehte A4-Seite).
const pixels = (bytes) => withPage(bytes, 0, async (page) => {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [viewport.width, viewport.height];
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  return ([x0, y0, x1, y1]) => {
    const [ax, ay] = viewport.convertToViewportPoint(x0, y1);
    const [bx, by] = viewport.convertToViewportPoint(x1, y0);
    const { data } = ctx.getImageData(Math.round(ax), Math.round(ay), Math.round(bx - ax), Math.round(by - ay));
    const count = { dark: 0, yellow: 0, red: 0, white: 0 };
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3);
      if (r < 90 && g < 90 && b < 90) count.dark += 1;
      else if (r > 220 && g > 200 && b < 120) count.yellow += 1;
      else if (r > 150 && g < 90 && b < 90) count.red += 1;
      else if (r > 240 && g > 240 && b > 240) count.white += 1;
    }
    return count;
  };
});

for (const [type, subtype, color] of [['highlight', 'Highlight', YELLOW], ['underline', 'Underline', RED], ['strike', 'StrikeOut', RED]]) {
  test(`Export ${type}: Anmerkung ${subtype} mit QuadPoints, Farbe und Erscheinungsbild`, async () => {
    const bytes = await exported(await makeTextPdf(1), [element(type, [QUAD], color)]);
    const annots = await annotsOf(bytes, 0);
    assertEqual(annots.map((a) => [a.subtype, a.hasAppearance]), [[subtype, true]]);
    assertClose([...annots[0].quadPoints], QUAD, 0.01);
    assertClose([...annots[0].color], color.map((v) => v * 255), 1.5);
  });

  test(`Export ${type} eingebettet: keine Anmerkung, sichtbar, Schrift bleibt`, async () => {
    const src = await makeTextPdf(1);
    const plain = (await pixels(src))([72, 767, 200, 782]);
    for (const flatten of [false, true]) {
      const bytes = await exported(src, [element(type, [QUAD], color)], { flatten });
      if (flatten) assertEqual((await annotsOf(bytes, 0)).length, 0);
      const at = await pixels(bytes);
      const marked = at([72, 767, 200, 782]);
      const control = at([72, 800, 200, 830]);
      assertEqual([control.yellow, control.red, control.dark], [0, 0, 0], 'Farbe daneben');
      if (type === 'highlight') {
        assert(marked.yellow > 2000, `kein Gelb: ${JSON.stringify(marked)}`);
        // Multiply: die Buchstaben bleiben so dunkel wie ohne Markierung.
        assert(marked.dark >= plain.dark * 0.95 && plain.dark > 100, `Schrift verdeckt: ${marked.dark} statt ${plain.dark}`);
      } else {
        const [y0, y1] = type === 'underline' ? [766, 768] : [773.5, 775.5];
        assert(at([150, y0, 200, y1]).red > 60, `keine Linie, flatten ${flatten}`);
        assertEqual(at([150, 778, 200, 782]).red, 0);
      }
    }
  });
}

test('Mehrere Zeilen sind eine Anmerkung mit mehreren Quads; Multiply steht in den Ressourcen', async () => {
  const quads = [QUAD, [72, 764, 160, 764, 72, 749, 160, 749]];
  const bytes = await exported(await makeTextPdf(1), [element('highlight', quads, YELLOW)]);
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.Annots();
  assertEqual(annots.size(), 1);
  const annot = annots.lookup(0, PDFDict);
  assertEqual(annot.lookup(PDFName.of('QuadPoints'), PDFArray).size(), 16);
  assertEqual(annot.lookup(PDFName.of('C'), PDFArray).toString(), '[ 1 0.92 0.23 ]');
  const form = annot.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'));
  const states = form.dict.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('ExtGState'), PDFDict);
  assertEqual(states.lookup(states.keys()[0], PDFDict).lookup(PDFName.of('BM')), PDFName.of('Multiply'));
});

test('Schräge Quads (Balken auf dem Scan) stehen unverändert in der Datei', async () => {
  const quad = [100, 110, 300, 150, 105, 96, 305, 136];
  const bytes = await exported(await makeRotatedPdf(), [element('highlight', [quad], YELLOW)]);
  const annot = (await PDFDocument.load(bytes)).getPage(0).node.Annots().lookup(0, PDFDict);
  const numbers = (key) => annot.lookup(PDFName.of(key), PDFArray).asArray().map((n) => n.asNumber());
  assertEqual(numbers('QuadPoints'), quad);
  const [x0, y0, x1, y1] = numbers('Rect');
  assert(x0 <= 100 && y0 <= 96 && x1 >= 305 && y1 >= 150, numbers('Rect').join(' '));
  assert((await annotsOf(bytes, 0))[0].quadPoints !== null, 'pdf.js verwirft die QuadPoints');
});
