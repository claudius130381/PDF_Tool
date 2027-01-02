// Wolkenrand um ein Rechteck (rein). Bildschirm und Export zeichnen dieselben
// Bögen; gerechnet wird in PDF-Punkten (y nach oben).

// Werte des Briefs: gelten am A4 an Breite und für Elemente ohne eigene Angaben.
export const BUMP = 14; // pt, angestrebte Breite eines Bogens
export const STROKE = 1; // pt
export const LABEL_SIZE = 12; // pt
const K = 0.5523; // Steuerpunkte eines Viertelkreises

// Je Kante: Laufrichtung und Richtung nach aussen. Ohne Division durch die
// Länge, damit auch ein winziges Rechteck keine NaN ergibt.
const EDGES = [
  { along: [1, 0], out: [0, 1] }, // oben, nach rechts
  { along: [0, -1], out: [1, 0] }, // rechts, nach unten
  { along: [-1, 0], out: [0, -1] }, // unten, nach links
  { along: [0, 1], out: [-1, 0] }, // links, nach oben
];

const between = (value, min, max) => Math.max(min, Math.min(value, max));

// Um so viel wächst Neues (Text, Häkchen, Bemerkung, Strich), wenn die Seite
// beim Massstab scale (CSS-Pixel je Punkt) klein zu sehen ist: auf einem grossen
// Plan bleibt es lesbar, auf einer A4-Seite in üblicher Ansicht ist es 1.
export const planFactor = (scale) => between(0.6 / scale, 1, 8);

// Grössen einer neuen Wolke beim Massstab scale (CSS-Pixel je Punkt): herausgezoomt
// (grosse Pläne) wachsen sie, damit Bogen, Strich und Schrift zu sehen bleiben.
export const cloudSizes = (scale) => ({
  bump: between(14 / scale, BUMP, 72),
  width: between(1.5 / scale, STROKE, 8),
  size: Math.round(between(14 / scale, LABEL_SIZE, 96)),
});

// Halbkreise im Uhrzeigersinn, beginnend oben links: je Kante mindestens zwei,
// alle einer Kante gleich gross.
export function cloudArcs([ax, ay, bx, by], bump = BUMP) {
  const [x0, x1] = [Math.min(ax, bx), Math.max(ax, bx)];
  const [y0, y1] = [Math.min(ay, by), Math.max(ay, by)];
  const corners = [[x0, y1], [x1, y1], [x1, y0], [x0, y0]];
  return EDGES.flatMap((_, edge) => {
    const [sx, sy] = corners[edge];
    const [ex, ey] = corners[(edge + 1) % 4];
    const length = Math.abs(ex - sx) + Math.abs(ey - sy);
    const n = Math.max(2, Math.round(length / bump));
    const at = (i) => [sx + ((ex - sx) * i) / n, sy + ((ey - sy) * i) / n];
    return Array.from({ length: n }, (__, i) => ({
      from: at(i), to: at(i + 1), center: at(i + 0.5), r: length / n / 2, edge,
    }));
  });
}

// Jeder Halbkreis als zwei kubische Béziers [Steuerpunkt, Steuerpunkt, Ende].
function curves(arcs) {
  return arcs.flatMap(({ center: [cx, cy], r, edge, to }) => {
    const { along: [dx, dy], out: [ox, oy] } = EDGES[edge];
    const point = (a, o) => [cx + (dx * a + ox * o) * r, cy + (dy * a + oy * o) * r];
    return [
      [point(-1, K), point(-K, 1), point(0, 1)],
      [point(K, 1), point(1, K), to],
    ];
  });
}

const round = (value) => String(Number(value.toFixed(3)));

// path(map) -> Anfang und Kurven als Zeichenketten, jeder Punkt durch map.
function path(rect, bump, map) {
  const arcs = cloudArcs(rect, bump);
  const text = (point) => map(point).map(round).join(' ');
  return { start: text(arcs[0].from), curves: curves(arcs).map((curve) => curve.map(text).join(' ')) };
}

// Geschlossener Pfad als PDF-Operatoren, ohne ihn zu zeichnen.
export function cloudOps(rect, bump = BUMP) {
  const { start, curves: parts } = path(rect, bump, (point) => point);
  return [`${start} m`, ...parts.map((part) => `${part} c`), 'h'].join('\n');
}

// Derselbe Pfad für SVG; transform wie viewer.transformFor.
export function cloudSvgPath(rect, bump, transform) {
  const { start, curves: parts } = path(rect, bump, (point) => transform.toScreen(point));
  return `M ${start} ${parts.map((part) => `C ${part}`).join(' ')} Z`;
}

const reach = (rect, bump) => Math.max(...cloudArcs(rect, bump).map((arc) => arc.r));

// So weit vom Rechteck steht die Beschriftung: der grösste Bogen und ein
// Viertel der Schriftgrösse.
export const labelOffset = (rect, bump, size) => reach(rect, bump) + size / 4;

// Abstand eines Punkts vom Rand, exakt je Halbkreis. Den Pfad abzutasten
// (getPointAtLength) dauert bei grossen Wolken Sekunden.
export function cloudDistance(rect, bump, [x, y]) {
  let best = Infinity;
  for (const { from, to, center: [cx, cy], r } of cloudArcs(rect, bump)) {
    // Aussen ist links von from -> to.
    const outside = (to[0] - from[0]) * (y - cy) - (to[1] - from[1]) * (x - cx) >= 0;
    best = Math.min(best, outside
      ? Math.abs(Math.hypot(x - cx, y - cy) - r)
      : Math.min(Math.hypot(x - from[0], y - from[1]), Math.hypot(x - to[0], y - to[1])));
  }
  return best;
}

// Das Rechteck samt Bögen und Strich: so weit nach aussen reicht die Wolke.
// bump / 2 + width; nur wo eine kurze Kante grössere Bögen erzwingt, so viel
// mehr, dass nichts abgeschnitten wird.
export function cloudBounds(rect, bump, width) {
  const grow = Math.max(bump / 2, reach(rect, bump)) + width;
  const [x0, y0, x1, y1] = rect;
  return [Math.min(x0, x1) - grow, Math.min(y0, y1) - grow, Math.max(x0, x1) + grow, Math.max(y0, y1) + grow];
}
