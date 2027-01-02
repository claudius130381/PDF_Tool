// Einrasten (rein, ohne DOM): Suchraster über die Abschnitte eines Plans.
// Abschnitte sind [x1, y1, x2, y2] im Benutzerraum der Seite; ein Abschnitt der
// Länge 0 ist ein einzelner Punkt (Ende einer Kurve).

const CELL = 32; // Kantenlänge einer Zelle in pt
const MAX_CELLS = 1 << 18; // darüber werden die Zellen grösser
const MAX_CROSSING = 96; // höchstens so viele Abschnitte werden paarweise auf Kreuzungen geprüft
const EPS = 1e-9;

const usable = (s) => Number.isFinite(s[0]) && Number.isFinite(s[1]) && Number.isFinite(s[2]) && Number.isFinite(s[3]);

// Quadrat des Abstands von (px, py) zum Abschnitt.
function distance2(s, px, py) {
  const dx = s[2] - s[0];
  const dy = s[3] - s[1];
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - s[0]) * dx + (py - s[1]) * dy) / length2)) : 0;
  const x = s[0] + t * dx - px;
  const y = s[1] + t * dy - py;
  return x * x + y * y;
}

// Schnittpunkt zweier Abschnitte oder null (auch bei parallelen).
function crossing(a, b) {
  const ax = a[2] - a[0];
  const ay = a[3] - a[1];
  const bx = b[2] - b[0];
  const by = b[3] - b[1];
  const det = ax * by - ay * bx;
  if (Math.abs(det) <= EPS * (Math.hypot(ax, ay) * Math.hypot(bx, by))) return null;
  const cx = b[0] - a[0];
  const cy = b[1] - a[1];
  const t = (cx * by - cy * bx) / det;
  const u = (cx * ay - cy * ax) / det;
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
  return [a[0] + t * ax, a[1] + t * ay];
}

// segments: [[x1, y1, x2, y2], …]. Liefert { nearest, size }.
// nearest([x, y], radius, extra = []) -> { point, kind: 'end' | 'cross' } | null.
// extra sind weitere Punkte (schon gesetzte Messpunkte), sie zählen als Ende.
// Enden gehen vor Kreuzungen; bei gleicher Art gewinnt der nähere.
export function createSnapIndex(segments) {
  const list = segments.filter(usable);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of list) {
    minX = Math.min(minX, s[0], s[2]);
    maxX = Math.max(maxX, s[0], s[2]);
    minY = Math.min(minY, s[1], s[3]);
    maxY = Math.max(maxY, s[1], s[3]);
  }
  if (!list.length) minX = minY = maxX = maxY = 0;
  let cell = CELL;
  while ((Math.floor((maxX - minX) / cell) + 1) * (Math.floor((maxY - minY) / cell) + 1) > MAX_CELLS) cell *= 2;
  const cols = Math.floor((maxX - minX) / cell) + 1;
  const rows = Math.floor((maxY - minY) / cell) + 1;
  const col = (x) => Math.max(0, Math.min(cols - 1, Math.floor((x - minX) / cell)));
  const row = (y) => Math.max(0, Math.min(rows - 1, Math.floor((y - minY) / cell)));

  // Ruft visit(Zelle) für jede Zelle, die der Abschnitt berührt: Spalte für
  // Spalte nur die Zeilen, durch die er dort läuft.
  function eachCell(s, visit) {
    const left = s[0] <= s[2] ? s : [s[2], s[3], s[0], s[1]];
    const c0 = col(left[0]);
    const c1 = col(left[2]);
    const dx = left[2] - left[0];
    for (let c = c0; c <= c1; c += 1) {
      let ya = left[1];
      let yb = left[3];
      if (c1 > c0) {
        const xa = Math.max(left[0], minX + c * cell);
        const xb = Math.min(left[2], minX + (c + 1) * cell);
        ya = left[1] + ((xa - left[0]) / dx) * (left[3] - left[1]);
        yb = left[1] + ((xb - left[0]) / dx) * (left[3] - left[1]);
      }
      const r0 = row(Math.min(ya, yb));
      const r1 = row(Math.max(ya, yb));
      for (let r = r0; r <= r1; r += 1) visit(r * cols + c);
    }
  }

  // Zellen als zwei flache Felder: start[z] … start[z + 1] sind die Abschnitte der Zelle z.
  const start = new Uint32Array(cols * rows + 1);
  for (const s of list) eachCell(s, (z) => { start[z + 1] += 1; });
  for (let z = 0; z < cols * rows; z += 1) start[z + 1] += start[z];
  const members = new Uint32Array(start[cols * rows]);
  const filled = start.slice(0, cols * rows);
  list.forEach((s, i) => eachCell(s, (z) => { members[filled[z]] = i; filled[z] += 1; }));

  const seen = new Uint32Array(list.length); // Marke der Abfrage, in der der Abschnitt zuletzt vorkam
  let stamp = 0;

  function nearest([x, y], radius, extra = []) {
    const limit = radius * radius;
    let best = null;
    let bestD = Infinity;
    const offer = (px, py) => {
      const d = (px - x) * (px - x) + (py - y) * (py - y);
      if (d <= limit && d < bestD) {
        bestD = d;
        best = [px, py];
      }
    };
    for (const point of extra) offer(point[0], point[1]);

    const close = []; // Abschnitte mit Länge, die durch den Fangkreis laufen
    const inside = x + radius >= minX && x - radius <= maxX && y + radius >= minY && y - radius <= maxY;
    if (list.length && inside && radius >= 0) {
      stamp += 1;
      if (stamp > 0xfffffff0) {
        seen.fill(0);
        stamp = 1;
      }
      const c1 = col(x + radius);
      const r1 = row(y + radius);
      for (let r = row(y - radius); r <= r1; r += 1) {
        for (let c = col(x - radius); c <= c1; c += 1) {
          const z = r * cols + c;
          for (let k = start[z]; k < start[z + 1]; k += 1) {
            const i = members[k];
            if (seen[i] === stamp) continue;
            seen[i] = stamp;
            const s = list[i];
            offer(s[0], s[1]);
            offer(s[2], s[3]);
            if (s[0] === s[2] && s[1] === s[3]) continue;
            const d = distance2(s, x, y);
            if (d <= limit) close.push({ s, d });
          }
        }
      }
    }
    if (best) return { point: best, kind: 'end' };

    // Eine Kreuzung im Fangkreis liegt auf zwei Abschnitten, die beide durch ihn laufen.
    if (close.length > MAX_CROSSING) {
      close.sort((a, b) => a.d - b.d);
      close.length = MAX_CROSSING;
    }
    for (let i = 0; i < close.length; i += 1) {
      for (let j = i + 1; j < close.length; j += 1) {
        const point = crossing(close[i].s, close[j].s);
        if (point) offer(point[0], point[1]);
      }
    }
    return best ? { point: best, kind: 'cross' } : null;
  }

  return { nearest, size: list.length };
}
