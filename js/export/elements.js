// Je Elementtyp ein Renderer: macht aus dem Modell-Element PDF-Operatoren und
// die Angaben für die Anmerkung.
//
// Renderer: fn(el, ctx) -> { subtype, rect, ops, resources, extra } oder null,
// oder eine Liste davon (mehrere Anmerkungen zu einem Element).
//   rect       [x0, y0, x1, y1] im Benutzerraum der Seite; ausserhalb wird abgeschnitten.
//   ops        Inhaltsoperatoren im Benutzerraum, ohne umschliessendes q/Q. Texte
//              nur als <hex> (encodeText); Ressourcennamen nur einmal je Renderer
//              vergeben, sie werden beim Einbetten bei Bedarf umbenannt.
//   resources  { Font: { Name: ref }, ExtGState: { Name: {...} } }
//   content    true: immer in den Seiteninhalt, nie Anmerkung (subtype entfällt)
//   whenFlat   bleibt auch beim Einbetten Anmerkung und bekommt dann diese
//              zusätzlichen Einträge.
//   suffix     nur in Listen: /NM wird „<id>-<suffix>“, sonst die id des Elements.
//   grouped    nur in Listen: gehört als Gruppe zur ersten Anmerkung des Elements.
//   extra      weitere Einträge der Anmerkung, wie für doc.context.obj (Texte als
//              PDFHexString/PDFString); überschreibt auch die Standardeinträge.
// ctx: { doc, fonts: { helv }, images, state, rotation, userUnit, pageScale, warn(msg) };
//   rotation ist die Drehung, für die das Element aufrecht ist (siehe turn.js), und upright().
//   images: Map imageId -> eingebettetes PDFImage (für Bilder mit bytes).
//   userUnit, pageScale: /UserUnit und Massstab der Seite des Elements (für Masse).
import { PDFHexString, PDFString } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';
import { fitRect } from '../coords.js';
import { inkCurves } from '../ink.js';
import { turnPoint } from '../exif.js';
import { cloudOps, cloudBounds, BUMP, STROKE, LABEL_SIZE } from '../cloudpath.js';
import { renderMeasure } from './measure.js';
import {
  toWritable, layoutText, upright, frameOf, boundsOf, nums, fillColor, strokeColor, polylineOps,
  LINE_HEIGHT, BASELINE,
} from './pdfops.js';

const renderers = new Map();

export function registerRenderer(type, fn) {
  renderers.set(type, fn);
}

export function renderElement(el, ctx) {
  return renderers.get(el.type)?.(el, ctx) ?? null;
}

const contentsOf = (text) => PDFHexString.fromText(text.normalize('NFC'));

// --- Freier Text ---

// Fläche eines freien Texts im Benutzerraum: [x0, y0, x1, y1].
export function textRect(el, rotation) {
  const lines = layoutText(toWritable(el.text).text, el.size, el.w);
  const width = Math.max(el.w, ...lines.map((line) => line.width));
  const { point } = upright([el.x, el.y], rotation);
  return boundsOf([point(0, 0), point(width, lines.length * el.size * LINE_HEIGHT)]);
}

registerRenderer('text', (el, { fonts, rotation, warn }) => {
  // Ersetzt wird nur im Gezeichneten; /Contents behält den Text.
  const { text, replaced } = toWritable(el.text);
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
      Contents: contentsOf(el.text),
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

// --- Bemerkung ---

export const NOTE_SIZE = 20; // pt
export const NOTE_FILL = [1, 0.85, 0.2];
export const NOTE_BORDER = [0.2, 0.2, 0.2];
// Symbol in einem Quadrat der Seitenlänge NOTE_SIZE, u nach rechts, v nach
// unten: Rand (samt Strich innen) und Schriftzeilen.
export const NOTE_FRAME = [[0.5, 0.5], [19.5, 0.5], [19.5, 19.5], [0.5, 19.5]];
export const NOTE_LINES = [[[4, 6], [16, 6]], [[4, 10], [16, 10]], [[4, 14], [12, 14]]];

// x, y ist am Bildschirm die linke obere Ecke. Text-Anmerkungen zeigen
// Programme immer aufrecht, festgehalten an der Ecke oben links ihres /Rect (wie
// NoZoom und NoRotate). Darum liegt /Rect auch auf gedrehten Seiten ungedreht
// unter diesem Anker. pdf.js ohne Anmerkungsebene dreht es mit der Seite mit.
// el.size: Seitenlänge des Symbols, sonst NOTE_SIZE.
registerRenderer('note', (el) => {
  const { point } = upright([el.x, el.y]);
  const k = (el.size ?? NOTE_SIZE) / NOTE_SIZE;
  const path = (points) => polylineOps(points.map(([u, v]) => point(u * k, v * k)));
  return {
    subtype: 'Text',
    rect: boundsOf([point(0, 0), point(NOTE_SIZE * k, NOTE_SIZE * k)]),
    ops: [
      fillColor(NOTE_FILL), strokeColor(NOTE_BORDER), `${nums(k)} w 1 J 1 j`,
      `${path(NOTE_FRAME)}\nh\nB`,
      ...NOTE_LINES.map((line) => `${path(line)}\nS`),
    ].join('\n'),
    resources: {},
    extra: {
      // Zeilenwechsel im PDF: \r.
      Contents: PDFHexString.fromText(el.text.replace(/\r\n|\n/g, '\r')),
      ...(el.author && { T: PDFHexString.fromText(el.author) }), // Ersteller
      Name: 'Comment',
      Open: false,
      C: NOTE_FILL,
      F: 28, // Print, NoZoom, NoRotate
    },
    whenFlat: { F: 220 }, // Print, ReadOnly, Locked; weiter NoZoom, NoRotate
  };
});

// --- Linie und Pfeil, Rechteck, Oval, Freihand ---

const HEAD_ANGLE = (25 * Math.PI) / 180;

// Offene Pfeilspitze am Ende der Linie: [Schenkel, Spitze, Schenkel].
export function arrowHead({ x1, y1, x2, y2, width }) {
  const length = Math.max(8, 4 * width);
  const back = Math.atan2(y1 - y2, x1 - x2);
  const leg = (angle) => [x2 + length * Math.cos(angle), y2 + length * Math.sin(angle)];
  return [leg(back - HEAD_ANGLE), [x2, y2], leg(back + HEAD_ANGLE)];
}

const BEZIER_CIRCLE = 0.5523;

// Vier Bögen, beginnend rechts.
function ellipseOps([x0, y0, x1, y1]) {
  const [cx, cy, rx, ry] = [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2];
  const at = (u, v) => [cx + u * rx, cy + v * ry];
  const k = BEZIER_CIRCLE;
  return [
    `${nums(at(1, 0))} m`,
    `${nums(at(1, k), at(k, 1), at(0, 1))} c`,
    `${nums(at(-k, 1), at(-1, k), at(-1, 0))} c`,
    `${nums(at(-1, -k), at(-k, -1), at(0, -1))} c`,
    `${nums(at(k, -1), at(1, -k), at(1, 0))} c`,
    's',
  ].join('\n');
}

// points: alles, was die Striche berühren; ringsum kommt die halbe Breite dazu.
function shape(el, subtype, points, ops, extra, cap = '1 J 1 j') {
  const [x0, y0, x1, y1] = boundsOf(points);
  const half = el.width / 2;
  return {
    subtype,
    rect: [x0 - half, y0 - half, x1 + half, y1 + half],
    ops: [strokeColor(el.color), `${nums(el.width)} w ${cap}`, ...ops].join('\n'),
    resources: {},
    extra: { C: el.color, BS: { W: el.width }, ...extra },
  };
}

registerRenderer('line', (el) => {
  const ends = [[el.x1, el.y1], [el.x2, el.y2]];
  const head = el.arrow ? arrowHead(el) : [];
  return shape(el, 'Line', [...ends, ...head],
    [ends, head].filter((path) => path.length > 0).map((path) => `${polylineOps(path)}\nS`),
    { L: ends.flat(), ...(el.arrow && { LE: ['None', 'OpenArrow'] }) });
});

// Ecken spitz, wie am Bildschirm.
registerRenderer('rect', (el) => {
  const [x0, y0, x1, y1] = el.rect;
  return shape(el, 'Square', [[x0, y0], [x1, y1]], [`${nums(x0, y0, x1 - x0, y1 - y0)} re`, 'S'], {}, '0 J 0 j');
});

registerRenderer('ellipse', (el) => {
  const [x0, y0, x1, y1] = el.rect;
  return shape(el, 'Circle', [[x0, y0], [x1, y1]], [ellipseOps(el.rect)], {});
});

// Geglättet wie die Unterschrift; die Bögen bleiben innerhalb der Punkte.
registerRenderer('ink', (el) => shape(el, 'Ink', el.points, [strokeOps(el.points)], { InkList: [el.points.flat()] }));

// --- Änderungswolke ---

// Die Beschriftung als freier Text in der Farbe der Wolke, umbrochen bei
// label.w; ohne diese Angabe so breit wie ihre längste Zeile.
export function labelElement({ label, color, rotation }) {
  const size = label.size ?? LABEL_SIZE;
  const w = label.w ?? Math.max(...layoutText(label.text, size, Infinity).map((line) => line.width));
  return { type: 'text', ...label, size, w, color, rotation };
}

// Wolke mit Pfeil (label.arrow): das Textfeld bekommt einen Rahmen, und ein Pfeil
// zeigt von ihm auf die Wolke. Alles im Benutzerraum, rotation wie beim Text.
// Liefert { frame: [x0, y0, x1, y1], line: { x1, y1, x2, y2 } oder null } oder null.
export function leaderOf(el, rotation) {
  if (!el.label?.arrow || !el.label.text) return null;
  const text = labelElement({ ...el, rotation });
  const pad = text.size * 0.35;
  const [a0, b0, a1, b1] = textRect(text, rotation);
  const frame = [a0 - pad, b0 - pad, a1 + pad, b1 + pad];
  const [x0, y0, x1, y1] = el.rect;
  // Je Achse: Überlappen sich Rahmen und Wolke, die Mitte davon; sonst die
  // einander zugewandten Kanten.
  const axis = (f0, f1, c0, c1) => {
    const [low, high] = [Math.max(f0, c0), Math.min(f1, c1)];
    if (low <= high) return [(low + high) / 2, (low + high) / 2, true];
    return f1 < c0 ? [f1, c0, false] : [f0, c1, false];
  };
  const [fx, cx, overX] = axis(frame[0], frame[2], x0, x1);
  const [fy, cy, overY] = axis(frame[1], frame[3], y0, y1);
  const length = Math.hypot(fx - cx, fy - cy);
  // So weit reichen die Bögen über das Rechteck hinaus: dort steht die Spitze.
  const reach = x0 - cloudBounds(el.rect, el.bump ?? BUMP, el.width ?? STROKE)[0];
  // Liegt das Textfeld auf oder dicht an der Wolke, bleibt nur der Rahmen.
  if ((overX && overY) || length < 3 * reach) return { frame, line: null };
  const back = reach / length;
  return { frame, line: { x1: fx, y1: fy, x2: cx + (fx - cx) * back, y2: cy + (fy - cy) * back } };
}

// Polygon mit Wolkenrand; die Beschriftung ist eine eigene FreeText-Anmerkung.
// Als Rechteck mit Wolkenrand wäre sie in PDFgear anfassbar, würde dort aber
// beim Bearbeiten zum blossen Rechteck (ausprobiert).
registerRenderer('cloud', (el, ctx) => {
  const [x0, y0, x1, y1] = el.rect;
  const { bump = BUMP, width = STROKE } = el;
  const polygon = {
    subtype: 'Polygon',
    rect: cloudBounds(el.rect, bump, width),
    ops: [strokeColor(el.color), `${nums(width)} w 1 J 1 j`, cloudOps(el.rect, bump), 'S'].join('\n'),
    resources: {},
    extra: {
      Vertices: [x0, y1, x1, y1, x1, y0, x0, y0],
      BE: { S: 'C', I: 1 },
      IT: 'PolygonCloud',
      C: el.color,
      BS: { W: width },
    },
  };
  if (!el.label?.text) return polygon;
  // Eine Gruppe (/IRT, /RT /Group). Darin gilt für andere Programme der Text
  // der Hauptanmerkung, darum steht er auch beim Polygon.
  polygon.extra.Contents = contentsOf(el.label.text);
  const label = { ...renderElement(labelElement(el), ctx), suffix: 'label', grouped: true };
  const leader = leaderOf(el, ctx.rotation);
  if (!leader) return [polygon, label];
  // Der Rahmen gehört zum Erscheinungsbild des Textfelds, der Pfeil ist eine Linie.
  const [f0, g0, f1, g1] = leader.frame;
  const half = width / 2;
  label.rect = [f0 - half, g0 - half, f1 + half, g1 + half];
  label.ops = [`q ${strokeColor(el.color)} ${nums(width)} w ${nums(f0, g0, f1 - f0, g1 - g0)} re S Q`, label.ops].join('\n');
  if (!leader.line) return [polygon, label];
  const arrow = renderElement({ type: 'line', ...leader.line, arrow: true, color: el.color, width }, ctx);
  return [polygon, label, { ...arrow, suffix: 'arrow', grouped: true }];
});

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
  // Ein Foto mit offenem Schloss wird eine Stempel-Anmerkung: Es liegt über den
  // Formularfeldern und lässt sich in anderen Programmen verschieben. Fixiert,
  // im Fotorahmen und als Unterschrift steht es fest im Seiteninhalt.
  const free = el.type === 'image' && !el.locked && !el.frame;
  const result = free ? { rect: el.rect, subtype: 'Stamp', extra: { Name: 'Foto' } } : { rect: el.rect, content: true };
  if (source.strokes) {
    const ops = [
      strokeColor(source.color),
      `${nums(source.pen * (right - left))} w 1 J 1 j`,
      ...source.strokes.map((stroke) => strokeOps(stroke.map(([u, v]) => at(u, v)))),
    ];
    return { ...result, ops: ops.join('\n'), resources: {} };
  }
  // Das Bild füllt das Einheitsquadrat mit y nach oben; ein gedreht abgelegtes
  // Original (orientation, siehe images.js) wird dabei aufgerichtet.
  const stored = (s, t) => at(...turnPoint(source.orientation ?? 1, [s, t]));
  const [x, y] = stored(0, 1);
  const [ax, ay] = stored(1, 1);
  const [bx, by] = stored(0, 0);
  return {
    ...result,
    ops: `${nums(ax - x, ay - y, bx - x, by - y, x, y)} cm\n/Img Do`,
    resources: { XObject: { Img: images.get(el.imageId).ref } },
  };
}

registerRenderer('signature', picture);
registerRenderer('image', picture);

// --- Masse ---

registerRenderer('measure', renderMeasure);
