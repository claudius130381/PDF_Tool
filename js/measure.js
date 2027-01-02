// Masse auf Plänen (rein, ohne DOM): Massstab, Einheiten, Werte und alles, was
// von einem Mass zu zeichnen ist. Punkte sind PDF-Punkte im Benutzerraum der
// Seite (y nach oben). Bildschirm und Datei zeichnen nur, was hier herauskommt.
import { BASELINE, LINE_HEIGHT, boundsOf, layoutText } from './export/pdfops.js';

export const MM_PER_POINT = 25.4 / 72;
export const UNITS = { mm: 1, cm: 10, m: 1000 }; // mm je Einheit
export const DEFAULT_DECIMALS = { mm: 0, cm: 1, m: 2 };

const TEXT_GAP = 0.3; // Abstand der Zahl von der Masslinie, mal Schriftgrösse
const DIGIT_MIDDLE = 0.35; // Mitte einer Ziffer über der Grundlinie, mal Schriftgrösse
const TOTAL_GAP = 2; // Abstand der Linie fürs Gesamtmass, mal Schriftgrösse
const ARC_RADIUS = 3; // Bogen beim Winkel, mal Schriftgrösse (höchstens so lang wie ein Schenkel)
const ARC_STEP = Math.PI / 36; // 5° je Teilstück des Bogens
const EPS = 1e-9;
const SAME_POINT = 0.01; // pt: näher beieinander zählt als derselbe Punkt
const MIN_POINTS = { distance: 2, chain: 2, area: 1, angle: 3 }; // darunter gibt es nichts zu zeichnen

const add = ([x, y], [dx, dy], by = 1) => [x + dx * by, y + dy * by];
const sub = ([ax, ay], [bx, by]) => [ax - bx, ay - by];
const dot = ([ax, ay], [bx, by]) => ax * bx + ay * by;
const cross = ([ax, ay], [bx, by]) => ax * by - ay * bx;
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const radians = (degrees) => (degrees * Math.PI) / 180;
// Quer zur Richtung, nach links (bei Text: nach oben).
const leftOf = ([x, y]) => [-y, x];

// --- Massstab und Eingaben ---

const positive = (value) => value > 0 && Number.isFinite(value);
// Nur mit einem solchen Massstab gibt es eine Zahl.
const usable = (scale) => positive(scale?.ratio);

export function parseScale(text) {
  // Komma gilt wie der Punkt als Dezimalzeichen.
  const match = /^\s*(\d+(?:[.,]\d+)?)\s*:\s*(\d+(?:[.,]\d+)?)\s*$/.exec(text);
  if (!match) return null;
  const [paper, real] = [match[1], match[2]].map((part) => Number(part.replace(',', '.')));
  const ratio = real / paper;
  return positive(paper) && positive(ratio) ? { ratio, calibrated: false } : null;
}

// '1:100' oder '2:1'; digits: höchstens so viele Nachkommastellen.
function ratioText(ratio, digits) {
  const short = (value) => String(Number(value.toFixed(digits)));
  return ratio >= 1 ? `1:${short(ratio)}` : `${short(1 / ratio)}:1`;
}

export function scaleLabel({ ratio, calibrated }) {
  return calibrated ? `≈ ${ratioText(ratio, 1)} (kalibriert)` : ratioText(ratio, 4);
}

// Ohne Einheit gilt Meter.
export function parseLength(text) {
  const match = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*(mm|cm|m)?\s*$/i.exec(text);
  if (!match) return null;
  const mm = Number(match[1].replace(',', '.')) * UNITS[(match[2] ?? 'm').toLowerCase()];
  return positive(mm) ? { mm } : null;
}

// --- Werte ---

// mm auf dem Blatt je Punkt.
const paperMm = (userUnit) => userUnit * MM_PER_POINT;

export function calibrate(a, b, userUnit, mm) {
  const ratio = mm / (length(a, b) * paperMm(userUnit));
  return positive(mm) && positive(ratio) ? { ratio, calibrated: true } : null;
}

export const distanceMm = (a, b, scale, userUnit) => length(a, b) * paperMm(userUnit) * scale.ratio;

// Richtung von a nach b mit der Länge 1; bei gleichen Punkten waagrecht.
function direction(a, b) {
  const size = length(a, b);
  return size < EPS ? [1, 0] : [(b[0] - a[0]) / size, (b[1] - a[1]) / size];
}

// Je Punkt sein Fusspunkt auf der Geraden durch die ersten zwei, entlang geordnet.
function feetOf(points) {
  const u = direction(points[0], points[1]);
  return points.map((point) => {
    const along = dot(sub(point, points[0]), u);
    return { point, along, foot: add(points[0], u, along) };
  }).sort((a, b) => a.along - b.along);
}

export const chainFeet = (points) => feetOf(points).map(({ foot }) => foot);

const edgesOf = (points) => points.map((point, i) => [point, points[(i + 1) % points.length]]);

// Doppelte Vorzeichenfläche (Gauss), um den ersten Punkt gerechnet.
const twiceArea = (points) => edgesOf(points).reduce(
  (sum, [a, b]) => sum + cross(sub(a, points[0]), sub(b, points[0])), 0);

export const areaMm2 = (points, scale, userUnit) => (
  (Math.abs(twiceArea(points)) / 2) * (paperMm(userUnit) * scale.ratio) ** 2);

export const perimeterMm = (points, scale, userUnit) => edgesOf(points).reduce(
  (sum, [a, b]) => sum + distanceMm(a, b, scale, userUnit), 0);

export function angleDegrees(a, vertex, b) {
  const [p, q] = [sub(a, vertex), sub(b, vertex)];
  return (Math.atan2(Math.abs(cross(p, q)), dot(p, q)) * 180) / Math.PI;
}

// Auf welcher Seite der Geraden a–b liegt p? 0: darauf.
function side(a, b, p) {
  const value = cross(sub(b, a), sub(p, a));
  return Math.abs(value) <= EPS * length(a, b) ? 0 : Math.sign(value);
}

// Liegt p, schon auf der Geraden, zwischen a und b?
const between = (a, b, p) => dot(sub(p, a), sub(p, b)) <= EPS;

function segmentsMeet([a, b], [c, d]) {
  const [s1, s2, s3, s4] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)];
  if (s1 * s2 < 0 && s3 * s4 < 0) return true;
  return (s1 === 0 && between(a, b, c)) || (s2 === 0 && between(a, b, d))
    || (s3 === 0 && between(c, d, a)) || (s4 === 0 && between(c, d, b));
}

// Kreuzen oder berühren sich Kanten des geschlossenen Umrisses?
export function selfIntersects(points) {
  // Zweimal derselbe Punkt nacheinander ist keine Kante.
  const corners = points.filter((point, i) => length(point, points[(i + 1) % points.length]) > EPS);
  const edges = edgesOf(corners);
  const n = edges.length;
  if (n < 3) return false;
  return edges.some((edge, i) => edges.some((other, j) => {
    if (j <= i) return false;
    const joined = j === i + 1 ? edge[1] : (i === 0 && j === n - 1 ? edge[0] : null);
    if (!joined) return segmentsMeet(edge, other);
    // Benachbarte Kanten: nur, wenn eine auf der anderen zurückläuft.
    const [p, q] = [edge, other].map(([a, b]) => (a === joined ? b : a));
    return side(joined, p, q) === 0 && dot(sub(p, joined), sub(q, joined)) > 0;
  }));
}

// --- Zahlen ---

export const formatLength = (mm, unit, decimals) => `${(mm / UNITS[unit]).toFixed(decimals)} ${unit}`;
export const formatArea = (mm2, unit, decimals) => `${(mm2 / UNITS[unit] ** 2).toFixed(decimals)} ${unit}²`;
export const formatAngle = (degrees, decimals) => `${degrees.toFixed(decimals)}°`;

// Weicht der Massstab des Masses von dem der Seite ab, steht er hinter der Zahl.
// Ohne „≈“: das kann die Schrift der Datei nicht schreiben.
function scaleSuffix({ ratio, calibrated }, pageScale) {
  if (!pageScale || pageScale.ratio === ratio) return '';
  return calibrated ? ` (~${ratioText(ratio, 1)})` : ` (${ratioText(ratio, 4)})`;
}

// --- Geometrie ---

const decimalsOf = (el) => el.decimals ?? DEFAULT_DECIMALS[el.unit];

const label = (text, at, angle) => ({ text, at, angle, anchor: 'middle' });

// Winkel im Benutzerraum, unter dem eine Zahl entlang u auf der um rotation
// gedrehten Ansicht von unten oder von rechts lesbar ist: dort in (−90°, 90°].
function readingAngle([x, y], rotation) {
  let seen = (Math.atan2(y, x) * 180) / Math.PI - rotation;
  while (seen > 90 + 1e-6) seen -= 180;
  while (seen <= -90 + 1e-6) seen += 180;
  return (seen + rotation + 360) % 360;
}

// Zahl mittig über der Strecke a–b.
function labelAlong(text, a, b, size, rotation) {
  const angle = readingAngle(direction(a, b), rotation);
  const up = leftOf([Math.cos(radians(angle)), Math.sin(radians(angle))]);
  const middle = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return label(text, add(middle, up, TEXT_GAP * size), angle);
}

// Strecke und Kettenmass: eine Masslinie, um offset nach links versetzt.
function lineGeometry(el, view, suffix) {
  const feet = feetOf(el.points);
  const u = direction(el.points[0], el.points[1]);
  const normal = leftOf(u);
  const offset = el.offset ?? 0;
  const shifted = (foot, by = offset) => add(foot, normal, by);
  // Schrägstrich unter 45° zur Masslinie.
  const slant = [(u[0] + normal[0]) / Math.SQRT2, (u[1] + normal[1]) / Math.SQRT2];
  const half = (3 * el.width + 4) / 2;
  const tick = (p) => [add(p, slant, -half), add(p, slant, half)];
  const ends = [feet[0].foot, feet.at(-1).foot];

  const strokes = [
    ends.map((foot) => shifted(foot)),
    ...feet.map(({ foot }) => tick(shifted(foot))),
    // Hilfslinien vom Messpunkt zur Masslinie.
    ...feet.map(({ point, foot }) => [point, shifted(foot)]).filter(([a, b]) => length(a, b) > SAME_POINT),
  ];
  const labels = [];
  // Ohne Massstab nie eine Zahl; ebenso, wenn die ersten zwei Punkte keine Richtung geben.
  if (!usable(el.scale) || length(el.points[0], el.points[1]) <= SAME_POINT) return { strokes, labels };

  const write = (a, b, by) => {
    const text = formatLength(distanceMm(a, b, el.scale, view.userUnit), el.unit, decimalsOf(el)) + suffix;
    labels.push(labelAlong(text, shifted(a, by), shifted(b, by), el.size, view.rotation));
  };
  for (let i = 1; i < feet.length; i += 1) {
    // Zwei Punkte mit demselben Fusspunkt geben keinen Abschnitt.
    if (feet[i].along - feet[i - 1].along > SAME_POINT) write(feet[i - 1].foot, feet[i].foot);
  }
  if (el.kind === 'chain' && el.total) {
    const further = offset + (offset < 0 ? -TOTAL_GAP : TOTAL_GAP) * el.size;
    strokes.push(
      ends.map((foot) => shifted(foot, further)),
      ...ends.map((foot) => tick(shifted(foot, further))),
      ...ends.map((foot) => [shifted(foot), shifted(foot, further)]),
    );
    write(ends[0], ends[1], further);
  }
  return { strokes, labels };
}

// Schwerpunkt der Fläche (nur für Umrisse, die sich nicht überschneiden).
function centroid(points) {
  const whole = twiceArea(points);
  const sum = edgesOf(points).reduce((total, [a, b]) => {
    const [p, q] = [sub(a, points[0]), sub(b, points[0])];
    return add(total, add(p, q), cross(p, q));
  }, [0, 0]);
  return add(points[0], sum, 1 / (3 * whole));
}

// Zeilen waagrecht zur Ansicht, als Block um center.
function labelBlock(lines, center, size, rotation) {
  const up = leftOf([Math.cos(radians(rotation)), Math.sin(radians(rotation))]);
  return lines.map((text, i) => {
    const raise = ((lines.length - 1) / 2 - i) * LINE_HEIGHT - DIGIT_MIDDLE;
    return label(text, add(center, up, raise * size), rotation);
  });
}

function areaGeometry(el, view, suffix) {
  const { points } = el;
  const strokes = [[...points, points[0]]];
  // Ohne Massstab, ohne Fläche oder mit gekreuztem Umriss keine Zahl.
  if (!usable(el.scale) || Math.abs(twiceArea(points)) < EPS || selfIntersects(points)) return { strokes, labels: [] };
  const lines = [formatArea(areaMm2(points, el.scale, view.userUnit), el.unit, decimalsOf(el)) + suffix];
  if (el.perimeter) lines.push(`U ${formatLength(perimeterMm(points, el.scale, view.userUnit), el.unit, decimalsOf(el))}${suffix}`);
  return { strokes, labels: labelBlock(lines, centroid(points), el.size, view.rotation) };
}

function angleGeometry(el, view) {
  const [a, vertex, b] = el.points;
  const strokes = [el.points];
  const legs = [length(vertex, a), length(vertex, b)];
  if (Math.min(...legs) < EPS) return { strokes, labels: [] };

  const from = Math.atan2(a[1] - vertex[1], a[0] - vertex[0]);
  const to = Math.atan2(b[1] - vertex[1], b[0] - vertex[0]);
  const sweep = Math.atan2(Math.sin(to - from), Math.cos(to - from)); // der kurze Weg
  const radius = Math.min(ARC_RADIUS * el.size, ...legs);
  const around = (angle, r) => add(vertex, [Math.cos(angle), Math.sin(angle)], r);
  if (Math.abs(sweep) > 1e-6) { // bei 0° gibt es keinen Bogen
    const steps = Math.ceil(Math.abs(sweep) / ARC_STEP);
    strokes.push(Array.from({ length: steps + 1 }, (_, i) => around(from + (sweep * i) / steps, radius)));
  }

  // Die Zahl steht auf der Winkelhalbierenden, so weit aussen, dass sie den
  // Bogen nicht berührt.
  const text = formatAngle(angleDegrees(a, vertex, b), el.decimals ?? 1);
  const middle = from + sweep / 2;
  const seen = middle - radians(view.rotation);
  const [{ width }] = layoutText(text, el.size, Infinity);
  const reach = (Math.abs(Math.cos(seen)) * width) / 2 + Math.abs(Math.sin(seen)) * DIGIT_MIDDLE * el.size;
  const center = around(middle, radius + TEXT_GAP * el.size + reach);
  return { strokes, labels: labelBlock([text], center, el.size, view.rotation) };
}

// Ecken des Rahmens einer Beschriftung.
function cornersOf({ text, at, angle }, size) {
  const along = [Math.cos(radians(angle)), Math.sin(radians(angle))];
  const [{ width }] = layoutText(text, size, Infinity);
  return [-width / 2, width / 2].flatMap((x) => [(BASELINE - LINE_HEIGHT) * size, BASELINE * size]
    .map((y) => add(add(at, along, x), leftOf(along), y)));
}

// view: { userUnit, rotation, pageScale? }; rotation ist die der Ansicht.
// -> { strokes: Linienzüge, labels: [{ text, at, angle, anchor }], bounds }
// at ist die Mitte der Grundlinie, angle in Grad im Benutzerraum.
export function measureGeometry(el, view) {
  if (el.points.length < MIN_POINTS[el.kind]) return { strokes: [], labels: [], bounds: [0, 0, 0, 0] };
  const suffix = usable(el.scale) ? scaleSuffix(el.scale, view.pageScale) : '';
  const build = { area: areaGeometry, angle: angleGeometry }[el.kind] ?? lineGeometry;
  const { strokes, labels } = build(el, view, suffix);
  const inked = strokes.flat().flatMap(([x, y]) => [[x - el.width, y - el.width], [x + el.width, y + el.width]]);
  const bounds = boundsOf([...inked, ...labels.flatMap((item) => cornersOf(item, el.size))]);
  return { strokes, labels, bounds };
}
