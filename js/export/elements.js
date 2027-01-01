// Je Elementtyp ein Renderer: macht aus dem Modell-Element PDF-Operatoren und
// die Angaben für die Anmerkung.
//
// Renderer: fn(el, ctx) -> { subtype, rect, ops, resources, extra } oder null.
//   rect       [x0, y0, x1, y1] im Benutzerraum der Seite; ausserhalb wird abgeschnitten.
//   ops        Inhaltsoperatoren im Benutzerraum, ohne umschliessendes q/Q. Texte
//              nur als <hex> (encodeText); Ressourcennamen nur einmal je Renderer
//              vergeben, sie werden beim Einbetten bei Bedarf umbenannt.
//   resources  { Font: { Name: ref }, ExtGState: { Name: {...} } }
//   content    true: immer in den Seiteninhalt, nie Anmerkung (subtype entfällt)
//   extra      weitere Einträge der Anmerkung, wie für doc.context.obj (Texte als
//              PDFHexString/PDFString); überschreibt auch die Standardeinträge.
// ctx: { doc, fonts: { helv }, images, state, rotation, warn(msg) }; rotation ist
//   die gesamte Drehung der Seite am Bildschirm (Datei und App), siehe upright().
//   images: Map imageId -> eingebettetes PDFImage (für Bilder mit bytes).
import { PDFHexString, PDFString } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';
import { fitRect } from '../coords.js';
import { inkCurves } from '../ink.js';
import {
  toWinAnsi, layoutText, upright, frameOf, boundsOf, nums, fillColor, strokeColor, polylineOps,
  LINE_HEIGHT, BASELINE,
} from './pdfops.js';

const renderers = new Map();

export function registerRenderer(type, fn) {
  renderers.set(type, fn);
}

export function renderElement(el, ctx) {
  return renderers.get(el.type)?.(el, ctx) ?? null;
}

// --- Freier Text ---

registerRenderer('text', (el, { fonts, rotation, warn }) => {
  const { text, replaced } = toWinAnsi(el.text);
  if (replaced) warn(MSG.CHAR_REPLACED);
  const lines = layoutText(text, el.size, el.w);
  const width = Math.max(el.w, ...lines.map((line) => line.width));
  const leading = el.size * LINE_HEIGHT;
  const { point, textMatrix } = upright([el.x, el.y], rotation);
  const font = `/Helv ${nums(el.size)} Tf`;
  return {
    subtype: 'FreeText',
    rect: boundsOf([point(0, 0), point(width, lines.length * leading)]),
    ops: [
      'BT',
      font,
      fillColor(el.color),
      `${nums(leading)} TL`,
      `${nums(textMatrix(0, el.size * BASELINE))} Tm`,
      lines.map((line) => `${fonts.helv.encodeText(line.text)} Tj`).join('\nT*\n'),
      'ET',
    ].join('\n'),
    resources: { Font: { Helv: fonts.helv.ref } },
    extra: {
      Contents: PDFHexString.fromText(text),
      DA: PDFString.of(`${fillColor(el.color)} ${font}`),
      BS: { W: 0 }, // sonst zeichnen manche Programme beim Ändern einen Rahmen
    },
  };
});

// --- Häkchen und Kreuz ---

// Linienzüge in einem Quadrat der Seitenlänge 1, v nach unten.
const MARK_STROKES = {
  check: [[[0.1, 0.55], [0.38, 0.85], [0.9, 0.15]]],
  cross: [[[0.15, 0.15], [0.85, 0.85]], [[0.85, 0.15], [0.15, 0.85]]],
};

// x, y des Elements ist am Bildschirm die linke obere Ecke des Quadrats.
export const markStrokes = ({ kind, size }) => (
  MARK_STROKES[kind].map((stroke) => stroke.map(([u, v]) => [u * size, v * size])));

export const markWidth = ({ size }) => size / 8;

registerRenderer('mark', (el, { rotation }) => {
  const { point } = upright([el.x, el.y], rotation);
  const strokes = markStrokes(el).map((stroke) => stroke.map(([u, v]) => point(u, v)));
  const width = markWidth(el);
  return {
    subtype: 'Ink',
    rect: boundsOf([point(0, 0), point(el.size, el.size)]),
    ops: [strokeColor(el.color), `${nums(width)} w 1 J 1 j`, ...strokes.map((s) => `${polylineOps(s)}\nS`)].join('\n'),
    resources: {},
    extra: { InkList: strokes.map((stroke) => stroke.flat()), C: el.color, BS: { W: width } },
  };
});

// --- Leuchtstift, Unterstreichen, Durchstreichen ---

export const MARKUP_LINE_WIDTH = 1; // pt

// Die Linie eines Quads (oben links, oben rechts, unten links, unten rechts):
// an der Unterkante oder auf halber Höhe.
export function markupLine(type, [ax, ay, bx, by, cx, cy, dx, dy]) {
  const up = type === 'strike' ? 0.5 : 0;
  return [[cx + up * (ax - cx), cy + up * (ay - cy)], [dx + up * (bx - dx), dy + up * (by - dy)]];
}

const corners = (quad) => [0, 2, 4, 6].map((i) => [quad[i], quad[i + 1]]);

function markup(el, subtype, ops, resources = {}) {
  const [x0, y0, x1, y1] = boundsOf(el.quads.flatMap(corners));
  return {
    subtype,
    // Mit etwas Rand: die Linie steht über, und pdf.js verwirft QuadPoints ausserhalb.
    rect: [x0 - MARKUP_LINE_WIDTH, y0 - MARKUP_LINE_WIDTH, x1 + MARKUP_LINE_WIDTH, y1 + MARKUP_LINE_WIDTH],
    ops: ops.join('\n'),
    resources,
    extra: { QuadPoints: el.quads.flat(), C: el.color },
  };
}

// Multiply: dunkle Schrift bleibt unter der Farbe dunkel. Alle Quads in einem
// Füllen, damit sich Überlappungen nicht doppelt färben.
registerRenderer('highlight', (el) => {
  const paths = el.quads.map((quad) => {
    const [tl, tr, bl, br] = corners(quad);
    return `${polylineOps([tl, tr, br, bl])}\nh`;
  });
  return markup(el, 'Highlight', ['/Multiply gs', fillColor(el.color), ...paths, 'f'],
    { ExtGState: { Multiply: { Type: 'ExtGState', BM: 'Multiply' } } });
});

for (const [type, subtype] of [['underline', 'Underline'], ['strike', 'StrikeOut']]) {
  registerRenderer(type, (el) => markup(el, subtype, [
    strokeColor(el.color),
    `${nums(MARKUP_LINE_WIDTH)} w`,
    ...el.quads.map((quad) => `${polylineOps(markupLine(type, quad))}\nS`),
  ]));
}

// --- Unterschriften und Fotos ---

// Quadratische Bögen gibt es im PDF nicht: als kubische mit gleichem Verlauf.
function strokeOps(points) {
  // Einen Pfad der Länge null (getippter Punkt) malt Canvas, also auch pdf.js,
  // nicht einmal mit runden Enden: ein Hauch Länge.
  const [x0, y0] = points[0];
  const dot = points.every(([x, y]) => x === x0 && y === y0);
  const { start, curves } = inkCurves(dot ? [[x0, y0], [x0 + 0.01, y0]] : points);
  const towards = ([x, y], [cx, cy]) => [x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y)];
  let from = start;
  const parts = curves.map(([control, end]) => {
    const part = `${nums(towards(from, control), towards(end, control), end)} c`;
    from = end;
    return part;
  });
  return [`${nums(start)} m`, ...parts, 'S'].join('\n');
}

// Eingepasst in den Rahmen und am Bildschirm aufrecht. Gezeichnetes (strokes,
// siehe ink.js) als Vektorpfade, sonst das Bild aus bytes.
function picture(el, { state, images, rotation }) {
  const source = state.images[el.imageId];
  if (!source) return null;
  const frame = frameOf(el.rect, rotation);
  const [left, top, right, bottom] = fitRect(source.width, source.height, [0, 0, frame.width, frame.height]);
  const at = (u, v) => frame.point(left + u * (right - left), top + v * (bottom - top));
  const result = { rect: el.rect, content: true };
  if (source.strokes) {
    const ops = [
      strokeColor(source.color),
      `${nums(source.pen * (right - left))} w 1 J 1 j`,
      ...source.strokes.map((stroke) => strokeOps(stroke.map(([u, v]) => at(u, v)))),
    ];
    return { ...result, ops: ops.join('\n'), resources: {} };
  }
  // Das Bild füllt das Einheitsquadrat mit y nach oben.
  const [x, y] = at(0, 1);
  const [ax, ay] = at(1, 1);
  const [bx, by] = at(0, 0);
  return {
    ...result,
    ops: `${nums(ax - x, ay - y, bx - x, by - y, x, y)} cm\n/Img Do`,
    resources: { XObject: { Img: images.get(el.imageId).ref } },
  };
}

registerRenderer('signature', picture);
registerRenderer('image', picture);
