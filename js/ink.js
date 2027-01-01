// Handschrift als Vektorpfade (rein): Normieren und Glätten, gleich für die
// Zeichenfläche, den Bildschirm und den Export. Punkte [x, y], y nach unten.

export const MIN_INK = 10; // px; was kleiner ist, ist ein versehentlicher Tupfer

const round = (value) => Math.round(value * 1e5) / 1e5;
const middle = ([ax, ay], [bx, by]) => [(ax + bx) / 2, (ay + by) / 2];

// Schneidet auf die gezeichnete Fläche (samt Stiftbreite pen) zu. Liefert
// { strokes mit Punkten in 0…1, width, height, pen als Anteil der Breite }
// oder null, wenn nichts Nennenswertes gezeichnet ist. width und height sagen
// nur noch das Seitenverhältnis.
export function normalizeInk(strokes, pen) {
  const points = strokes.flat();
  if (points.length === 0) return null;
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  if (Math.max(x1 - x0, y1 - y0) < MIN_INK) return null;
  const [left, top, width, height] = [x0 - pen / 2, y0 - pen / 2, x1 - x0 + pen, y1 - y0 + pen];
  return {
    strokes: strokes.map((stroke) => stroke.map(([x, y]) => [round((x - left) / width), round((y - top) / height)])),
    width,
    height,
    pen: pen / width,
  };
}

// Glatter Linienzug als quadratische Bögen: jeder gemessene Punkt ist ein
// Steuerpunkt, die Bögen enden in den Mitten dazwischen.
// Liefert { start, curves: [[Steuerpunkt, Ende]] }.
export function inkCurves(points) {
  const [start, second = start] = points;
  if (points.length < 3) {
    return { start, curves: [[points.length < 2 ? start : middle(start, second), second]] };
  }
  const last = points.length - 2;
  return {
    start,
    curves: points.slice(1, -1).map((point, i) => (
      [point, i + 1 === last ? points.at(-1) : middle(point, points[i + 2])])),
  };
}

// Das d eines SVG-Pfads; ein einzelner Punkt wird mit runden Enden zum Tupfen.
export function svgPath(points) {
  const { start, curves } = inkCurves(points);
  return `M ${start.join(' ')} ${curves.map(([control, end]) => `Q ${control.join(' ')} ${end.join(' ')}`).join(' ')}`;
}
