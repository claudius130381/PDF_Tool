// Wo auf der Seite welcher Text steht und was ein Ziehen davon markiert (rein).
// Gerechnet wird aus dem Textinhalt von pdf.js, nicht aus der Textauswahl des
// Browsers: die ist in Safari über Canvas unzuverlässig und kennt keine Drehung.
//
// Je Schriftrichtung gibt es ein eigenes Koordinatensystem: x läuft mit der
// Schrift, y zu ihrer Oberkante. Rechtecke [x0, y0, x1, y1] mit y0 unten.

const SAME_ANGLE = 0.035; // rad (2°)
const SAME_ROW = 0.5; // Abstand der Grundlinien, mal Schriftgrösse
const COLUMN_GAP = 1.5; // ab diesem Abstand (mal Schriftgrösse) eine neue Spalte
// Schmaler trennt nur ein Steg, der über mehrere Zeilen frei bleibt. Über dem
// Wortabstand, den pdf.js noch in ein Stück zusammenzieht (0.6).
const GUTTER_WIDTH = 0.8; // mal Schriftgrösse
const GUTTER_ROWS = 3; // so viele Zeilen mit Text links und rechts davon
const GUTTER_REACH = 3; // grösserer Zeilenabstand (mal Schriftgrösse) beendet ihn

// rects -> Quads in PDF-Reihenfolge: oben links, oben rechts, unten links, unten rechts.
export const rectsToQuads = (rects) => rects.map(([x0, y0, x1, y1]) => [x0, y1, x1, y1, x0, y0, x1, y0]);

// Gleiche Zeile: senkrecht mehr als zur Hälfte überlappt, Abstand unter 3 pt.
const sameLine = (a, b) => (
  Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > Math.min(a[3] - a[1], b[3] - b[1]) / 2
  && Math.max(a[0], b[0]) - Math.min(a[2], b[2]) < 3);

export function mergeLineRects(rects) {
  const merged = [];
  for (let rect of rects) {
    let at = merged.length;
    // Gewachsen kann das Rechteck weitere erreichen: suchen, bis keines passt.
    const next = () => merged.findIndex((other) => sameLine(other, rect));
    for (let i = next(); i >= 0; i = next()) {
      const [other] = merged.splice(i, 1);
      at = Math.min(i, at);
      rect = [
        Math.min(rect[0], other[0]), Math.min(rect[1], other[1]),
        Math.max(rect[2], other[2]), Math.max(rect[3], other[3]),
      ];
    }
    merged.splice(at, 0, rect);
  }
  return merged;
}

const local = ([x, y], [cos, sin]) => [x * cos + y * sin, y * cos - x * sin];
const world = ([x, y], [cos, sin]) => [x * cos - y * sin, x * sin + y * cos];

const within = (value, min, max, fallback) => (value >= min && value <= max ? value : fallback);

// Ein Textstück samt den Grenzen zwischen seinen Zeichen. Deren Lage schätzt
// measure(text, fontFamily) mit einer Ersatzschrift, auf die wahre Breite gestreckt.
function piece(item, style, frame, measure) {
  const [x, base] = local([item.transform[4], item.transform[5]], frame.direction);
  const size = Math.hypot(item.transform[2], item.transform[3]) || item.height;
  const chars = Array.from(item.str);
  const total = measure(item.str, style.fontFamily) || 1;
  const edges = Array.from({ length: chars.length + 1 }, (_, i) => {
    const part = i === 0 ? 0 : measure(chars.slice(0, i).join(''), style.fontFamily) / total;
    return x + (item.dir === 'rtl' ? 1 - part : part) * item.width;
  });
  return {
    x0: x,
    x1: x + item.width,
    lo: base + within(style.descent, -0.5, -0.01, -0.2) * size,
    hi: base + within(style.ascent, 0.5, 1.2, 0.8) * size,
    base,
    size,
    edges,
  };
}

// Grösster Teil von [left, right], den kein Stück der Zeile belegt, oder null.
function freePart(pieces, [left, right]) {
  let best = null;
  let from = left;
  for (const { x0, x1 } of [...pieces, { x0: right, x1: right }]) { // nach x0 sortiert
    const to = Math.min(x0, right);
    if (to > from && (!best || to - from > best[1] - best[0])) best = [from, to];
    from = Math.max(from, x1);
  }
  return best;
}

// Ist die Lücke gap in Zeile at Teil eines Spaltenstegs? Verfolgt den freien
// Streifen nach oben und unten und zählt die Zeilen mit Text auf beiden Seiten.
function isGutter(rows, at, gap, size) {
  let strip = gap;
  let count = 1;
  for (const step of [-1, 1]) {
    for (let i = at + step; rows[i]; i += step) {
      if (Math.abs(rows[i].base - rows[i - step].base) > GUTTER_REACH * size) break;
      const free = freePart(rows[i].pieces, strip);
      if (!free || free[1] - free[0] < GUTTER_WIDTH * size) break;
      strip = free;
      const { pieces } = rows[i];
      if (pieces.some(({ x1 }) => x1 <= strip[0]) && pieces.some(({ x0 }) => x0 >= strip[1])) count += 1;
    }
  }
  return count >= GUTTER_ROWS;
}

// Stücke einer Richtung -> Abschnitte in Lesereihenfolge: Zeile für Zeile von
// oben, je Zeile von links, getrennt an grossen Lücken und an Spaltenstegen.
function linesOf(pieces) {
  const rows = [];
  for (const next of [...pieces].sort((a, b) => b.base - a.base)) {
    const row = rows.at(-1);
    if (row && row.base - next.base <= SAME_ROW * Math.max(row.size, next.size)) row.pieces.push(next);
    else rows.push({ base: next.base, size: next.size, pieces: [next] });
  }
  for (const row of rows) row.pieces.sort((a, b) => a.x0 - b.x0);
  return rows.flatMap((row, at) => {
    const segments = [];
    for (const next of row.pieces) {
      const last = segments.at(-1);
      const space = last ? next.x0 - last.x1 : 0;
      const split = space >= COLUMN_GAP * next.size
        || (space >= GUTTER_WIDTH * next.size && isGutter(rows, at, [last.x1, next.x0], next.size));
      if (last && !split) {
        last.x1 = Math.max(last.x1, next.x1);
        last.lo = Math.min(last.lo, next.lo);
        last.hi = Math.max(last.hi, next.hi);
        last.edges.push(...next.edges);
      } else {
        segments.push({ ...next, row: at, edges: [...next.edges] });
      }
    }
    return segments;
  });
}

// textContent: Ergebnis von page.getTextContent() aus pdf.js. Senkrechte
// Schrift (ostasiatisch) wird nicht erfasst; dort entsteht ein Balken.
export function textSegments({ items, styles }, measure) {
  const frames = [];
  for (const item of items) {
    const style = styles[item.fontName] ?? {};
    if (!item.str?.trim() || !(item.width > 0) || style.vertical) continue;
    const angle = Math.atan2(item.transform[1], item.transform[0]);
    let frame = frames.find((other) => Math.abs(Math.atan2(Math.sin(angle - other.angle), Math.cos(angle - other.angle))) < SAME_ANGLE);
    if (!frame) {
      frame = { angle, direction: [Math.cos(angle), Math.sin(angle)], pieces: [] };
      frames.push(frame);
    }
    frame.pieces.push(piece(item, style, frame, measure));
  }
  return frames.flatMap((frame) => linesOf(frame.pieces).map((segment) => ({ ...segment, direction: frame.direction })));
}

const gap = (value, min, max) => Math.max(min - value, 0, value - max);

// Der Abschnitt mit dem kleinsten Abstand zum Punkt (im System seiner Richtung).
function nearest(segments, point) {
  let best = null;
  for (const segment of segments) {
    const [x, y] = local(point, segment.direction);
    const away = Math.hypot(gap(x, segment.x0, segment.x1), gap(y, segment.lo, segment.hi));
    if (!best || away < best.away) best = { segment, away, x };
  }
  return best;
}

// Wo das Ziehen endet: zuerst die Zeile, dann darin nach x. So bleibt es auch
// weit hinter einer kurzen Zeile bei dieser. In Frage kommt nur, was waagrecht
// zwischen dem Anfang und dem Zeiger liegt, also nicht die Nachbarspalte.
function endOf(peers, anchor, point) {
  const [x, y] = local(point, anchor.direction);
  const left = Math.min(anchor.x0, x);
  const right = Math.max(anchor.x1, x);
  const reach = peers.filter((segment) => segment.x1 > left && segment.x0 < right);
  const off = ({ lo, hi }) => [gap(y, lo, hi), Math.abs(y - (lo + hi) / 2)];
  const [{ row }] = reach.toSorted((a, b) => off(a)[0] - off(b)[0] || off(a)[1] - off(b)[1]);
  const aside = ({ x0, x1 }) => gap(x, x0, x1);
  const [segment] = reach.filter((other) => other.row === row).sort((a, b) => aside(a) - aside(b));
  return { segment, x };
}

const snap = (edges, x) => edges.reduce((best, edge) => (Math.abs(edge - x) < Math.abs(best - x) ? edge : best));

// Quads des Texts zwischen den PDF-Punkten from und to, wie eine Textauswahl:
// Rest der ersten Zeile, ganze mittlere, Anfang der letzten. null, wenn unter
// from (auf tolerance Punkte genau) kein Text liegt.
export function textQuads(segments, from, to, tolerance) {
  const start = nearest(segments, from);
  if (!start || start.away > tolerance) return null;
  const { direction } = start.segment;
  const peers = segments.filter((segment) => segment.direction === direction);
  const end = endOf(peers, start.segment, to);
  const [a, b] = [start, end]
    .map(({ segment, x }) => ({ i: peers.indexOf(segment), x: snap(segment.edges, x), segment }))
    .sort((p, q) => p.i - q.i || p.x - q.x);
  // Mittlere Abschnitte zählen nur in der Spalte, durch die gezogen wurde.
  const left = Math.min(a.segment.x0, b.segment.x0);
  const right = Math.max(a.segment.x1, b.segment.x1);
  const rects = peers.slice(a.i, b.i + 1).flatMap((segment, n) => {
    const i = a.i + n;
    if (i > a.i && i < b.i && (segment.x1 <= left || segment.x0 >= right)) return [];
    const x0 = i === a.i ? a.x : segment.x0;
    const x1 = i === b.i ? b.x : segment.x1;
    return x1 - x0 < 0.5 ? [] : [[x0, segment.lo, x1, segment.hi]];
  });
  return rectsToQuads(mergeLineRects(rects)).map((quad) => (
    [0, 2, 4, 6].flatMap((i) => world([quad[i], quad[i + 1]], direction))));
}

// Balken ohne Text, in Bildschirmkoordinaten (y nach unten), von a nach b und
// height hoch. anchor 'middle': die Strecke ist seine Mitte, 'bottom': seine
// Unterkante. „Oben“ ist am Bildschirm oben, egal in welche Richtung gezogen.
export function bandQuad(a, b, height, anchor) {
  const [from, to] = b[0] < a[0] || (b[0] === a[0] && b[1] < a[1]) ? [b, a] : [a, b];
  const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
  const up = [(to[1] - from[1]) / length, (from[0] - to[0]) / length];
  const [above, below] = anchor === 'middle' ? [height / 2, -height / 2] : [height, 0];
  return [above, below].flatMap((by) => [from, to].flatMap(([x, y]) => [x + up[0] * by, y + up[1] * by]));
}
