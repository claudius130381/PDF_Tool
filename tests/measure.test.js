// Rechnen und Geometrie der Masse (js/measure.js).
import { test, assert, assertEqual, assertClose } from './runner.js';
import {
  MM_PER_POINT, parseScale, scaleLabel, parseLength, calibrate, distanceMm, chainFeet, areaMm2,
  perimeterMm, angleDegrees, selfIntersects, formatLength, formatArea, formatAngle, measureGeometry,
} from '../js/measure.js';

const FLAT = { userUnit: 1, rotation: 0 };
const hundred = { ratio: 100, calibrated: false };
const dimension = (patch) => ({
  kind: 'distance', points: [[100, 100], [300, 100]], offset: 0, scale: hundred, unit: 'm', decimals: 2, width: 1, size: 10, ...patch,
});
const texts = (geometry) => geometry.labels.map((label) => label.text);
// Punkte auf dem Blatt für eine wahre Länge in mm.
const pt = (mm, ratio = 100) => mm / (MM_PER_POINT * ratio);

test('Massstab lesen', () => {
  assertEqual(parseScale('1:100'), { ratio: 100, calibrated: false });
  assertEqual(parseScale(' 1 : 2.5 '), { ratio: 2.5, calibrated: false });
  assertEqual(parseScale('2:1'), { ratio: 0.5, calibrated: false });
  // Komma als Dezimalzeichen wie bei der Länge; angezeigt wird mit Punkt.
  assertEqual(parseScale('1:2,5'), { ratio: 2.5, calibrated: false });
  assertEqual([parseScale('2,5:1').ratio, scaleLabel(parseScale('1 : 12,25'))], [0.4, '1:12.25']);
  for (const bad of ['', 'abc', '1:0', '0:5', '1:-2', '100', '1:1e999', '1:2,5,1', '1:,5', '1:2,', '1,000:1.5.2', `1:${'9'.repeat(400)}`]) assertEqual(parseScale(bad), null, bad);
});

test('Massstab anzeigen', () => {
  assertEqual([scaleLabel({ ratio: 100, calibrated: false }), scaleLabel({ ratio: 0.5, calibrated: false }),
    scaleLabel({ ratio: 98.6666, calibrated: true })], ['1:100', '2:1', '≈ 1:98.7 (kalibriert)']);
  assertEqual([scaleLabel({ ratio: 2.5, calibrated: false }), scaleLabel({ ratio: 2 / 3, calibrated: false })], ['1:2.5', '1.5:1']);
});

test('Strecke: 72 pt sind ein Zoll, mal Massstab und UserUnit', () => {
  const s = { ratio: 100, calibrated: false };
  assertClose(distanceMm([0, 0], [72, 0], s, 1), 2540, 1e-9);
  assertClose(distanceMm([10, 10], [10, 82], s, 2), 5080, 1e-9);
  assertEqual(formatLength(4250, 'm', 2), '4.25 m');
  assertEqual([formatLength(4254, 'cm', 1), formatLength(4254.4, 'mm', 0), formatLength(999.6, 'm', 0)], ['425.4 cm', '4254 mm', '1 m']);
});

test('Kalibrieren', () => {
  const s = calibrate([0, 0], [144, 0], 1, 5000);
  assertClose(distanceMm([0, 0], [144, 0], s, 1), 5000, 1e-9);
  assertClose(distanceMm([0, 0], [144, 0], calibrate([0, 0], [144, 0], 3, 5000), 3), 5000, 1e-9);
  assertEqual([s.calibrated, calibrate([1, 1], [1, 1], 1, 5000), calibrate([0, 0], [9, 0], 1, 0)], [true, null, null]);
  assertEqual([parseLength('5.00 m'), parseLength('250cm'), parseLength('5,2'), parseLength('-3 m'), parseLength('x')],
    [{ mm: 5000 }, { mm: 2500 }, { mm: 5200 }, null, null]);
  assertEqual([parseLength('5'), parseLength('40 mm'), parseLength(''), parseLength('0 m')], [{ mm: 5000 }, { mm: 40 }, null, null]);
});

test('Fläche, Umfang, Winkel', () => {
  const s = { ratio: 1, calibrated: false };
  const square = [[0, 0], [72, 0], [72, 72], [0, 72]];
  assertClose([areaMm2(square, s, 1), perimeterMm(square, s, 1)], [25.4 * 25.4, 4 * 25.4], 1e-9);
  assertClose(areaMm2([...square].reverse(), s, 1), 25.4 * 25.4, 1e-9); // Umlaufsinn egal
  assertClose(areaMm2(square, s, 2), 4 * 25.4 * 25.4, 1e-9);
  assertEqual(formatArea(12_400_000, 'm', 2), '12.40 m²');
  assertClose([angleDegrees([1, 0], [0, 0], [0, 1]), angleDegrees([1, 0], [0, 0], [-1, 0]), angleDegrees([1, 0], [0, 0], [1, -1])], [90, 180, 45], 1e-9);
  assertEqual([selfIntersects(square), selfIntersects([[0, 0], [72, 72], [72, 0], [0, 72]])], [false, true]);
  assertEqual(formatAngle(37.46, 1), '37.5°');
});

test('Umriss: Berühren und Zurücklaufen zählen als Überschneiden, doppelte Punkte nicht', () => {
  assertEqual(selfIntersects([[0, 0], [100, 0], [100, 100], [50, 0], [0, 100]]), true); // Ecke auf einer Kante
  assertEqual(selfIntersects([[0, 0], [100, 0], [50, 0], [50, 80]]), true); // Kante läuft in sich zurück
  assertEqual(selfIntersects([[0, 0], [50, 0], [100, 0]]), true); // alle auf einer Geraden
  assertEqual(selfIntersects([[0, 0], [100, 0], [100, 0], [100, 100], [0, 0]]), false);
  assertEqual(selfIntersects([[0, 0], [100, 0], [100, 100], [50, 40], [0, 100]]), false); // einspringende Ecke
});

test('Kettenmass: weitere Punkte senkrecht auf die erste Gerade bezogen, entlang geordnet', () => {
  assertClose(chainFeet([[0, 0], [100, 0], [40, 30], [160, -5]]).flat(), [0, 0, 40, 0, 100, 0, 160, 0], 1e-9);
});

test('Geometrie der Strecke: Zahl entlang der Linie, nie auf dem Kopf', () => {
  const el = { kind: 'distance', points: [[100, 100], [300, 100]], offset: 0, scale: { ratio: 100, calibrated: false }, unit: 'm', decimals: 2, width: 1, size: 10 };
  const flat = measureGeometry(el, { userUnit: 1, rotation: 0 });
  assertEqual([flat.labels.length, flat.labels[0].text, flat.labels[0].angle], [1, '7.06 m', 0]);
  const back = measureGeometry({ ...el, points: [[300, 100], [100, 100]] }, { userUnit: 1, rotation: 0 });
  assertEqual(back.labels[0].angle, 0); // umgekehrt gezogen: gleiche Leserichtung
  const up = measureGeometry({ ...el, points: [[100, 100], [100, 300]] }, { userUnit: 1, rotation: 0 });
  assertEqual(up.labels[0].angle, 90); // von rechts lesbar
  const turned = measureGeometry(el, { userUnit: 1, rotation: 180 });
  assertEqual(turned.labels[0].angle, 180); // auf der um 180° gedrehten Ansicht wieder aufrecht
  const off = measureGeometry({ ...el, offset: 20 }, { userUnit: 1, rotation: 0 });
  assert(off.strokes.length >= flat.strokes.length + 2, 'Hilfslinien fehlen');
  assertEqual(off.labels[0].text, '7.06 m'); // der Wert bleibt die Strecke zwischen den Punkten
});

test('Geometrie der Strecke: Masslinie, Endstriche, Hilfslinien und Lage der Zahl', () => {
  const { strokes, labels } = measureGeometry(dimension({ offset: 20 }), FLAT);
  assertEqual(strokes.length, 5);
  assertClose(strokes[0].flat(), [100, 120, 300, 120], 1e-9); // links der Richtung
  const half = (3 * 1 + 4) / 2 / Math.SQRT2;
  assertClose(strokes[1].flat(), [100 - half, 120 - half, 100 + half, 120 + half], 1e-9);
  assertClose(strokes.slice(3).flat(2), [100, 100, 100, 120, 300, 100, 300, 120], 1e-9);
  assertClose(labels[0].at, [200, 123], 1e-9);
  assertEqual(labels[0].anchor, 'middle');
});

test('Leserichtung auf gedrehten Ansichten: von unten oder von rechts', () => {
  const angles = (points) => [0, 90, 180, 270].map((rotation) => measureGeometry(dimension({ points }), { userUnit: 1, rotation }).labels[0].angle);
  // Winkel im Benutzerraum; auf der Ansicht bleibt davon (Winkel − Drehung) in (−90°, 90°].
  assertEqual(angles([[100, 100], [300, 100]]), [0, 180, 180, 0]);
  assertEqual(angles([[100, 100], [100, 300]]), [90, 90, 270, 270]);
  assertEqual(angles([[100, 100], [200, 200]]), [45, 45, 225, 225]);
});

test('Geometrie: UserUnit zählt mit, die Lage auf dem Blatt nicht', () => {
  assertEqual(texts(measureGeometry(dimension(), { userUnit: 2, rotation: 0 })), ['14.11 m']);
  assertEqual(texts(measureGeometry(dimension({ points: [[-500, -40], [-300, -40]] }), FLAT)), ['7.06 m']);
});

test('Ohne Massstab keine Zahl', () => {
  for (const kind of ['distance', 'chain', 'area']) {
    const geometry = measureGeometry(dimension({ kind, scale: undefined, points: [[0, 0], [90, 0], [90, 90]] }), FLAT);
    assertEqual(geometry.labels, [], kind);
    assert(geometry.strokes.length > 0, kind);
  }
});

test('Gleiche Punkte oder eine Fläche ohne Inhalt: keine Zahl', () => {
  assertEqual(measureGeometry(dimension({ points: [[5, 5], [5, 5]] }), FLAT).labels, []);
  for (const points of [[[0, 0], [90, 0]], [[5, 5], [5, 5], [5, 5]], [[0, 0], [90, 0], [90, 0]]]) {
    assertEqual(measureGeometry(dimension({ kind: 'area', points }), FLAT).labels, [], JSON.stringify(points));
  }
});

test('Abweichender Massstab steht hinter der Zahl', () => {
  const el = dimension({ points: [[0, 0], [pt(1200, 20), 0]], scale: { ratio: 20, calibrated: false } });
  assertEqual(texts(measureGeometry(el, { ...FLAT, pageScale: hundred })), ['1.20 m (1:20)']);
  assertEqual(texts(measureGeometry(el, { ...FLAT, pageScale: { ratio: 20, calibrated: false } })), ['1.20 m']);
  assertEqual(texts(measureGeometry(el, FLAT)), ['1.20 m']);
  // „≈“ kann die Schrift der Datei nicht schreiben.
  const odd = dimension({ points: [[0, 0], [pt(1200, 98.6666), 0]], scale: { ratio: 98.6666, calibrated: true } });
  assertEqual(texts(measureGeometry(odd, { ...FLAT, pageScale: hundred })), ['1.20 m (~1:98.7)']);
});

test('Geometrie des Kettenmasses: eine Zahl je Abschnitt, mit Gesamtmass eine mehr', () => {
  const el = dimension({ kind: 'chain', points: [[100, 100], [172, 100], [316, 136]] });
  const plain = measureGeometry(el, FLAT);
  assertEqual(texts(plain), ['2.54 m', '5.08 m']);
  assertClose(plain.labels.flatMap((label) => label.at), [136, 103, 244, 103], 1e-9);
  assertEqual(plain.strokes.length, 5); // Masslinie, drei Endstriche, eine Hilfslinie
  assertClose(plain.strokes[0].flat(), [100, 100, 316, 100], 1e-9);
  assertClose(plain.strokes[4].flat(), [316, 136, 316, 100], 1e-9);

  const total = measureGeometry({ ...el, total: true }, FLAT);
  assertEqual(texts(total), ['2.54 m', '5.08 m', '7.62 m']);
  assertClose(total.labels[2].at, [208, 123], 1e-9); // zweite Masslinie zwei Schriftgrössen daneben
  assert(total.strokes.some((s) => s.length === 2 && s[0][1] === 120 && s[1][1] === 120 && s[1][0] - s[0][0] === 216), 'Gesamtmasslinie fehlt');
  const below = measureGeometry({ ...el, total: true, offset: -10 }, FLAT);
  assertClose(below.labels[2].at, [208, 73], 1e-9); // weiter auf derselben Seite

  const doubled = measureGeometry({ ...el, points: [[100, 100], [172, 100], [172, 140]] }, FLAT);
  assertEqual(texts(doubled), ['2.54 m']); // gleicher Fusspunkt: kein Abschnitt „0.00 m“
});

test('Geometrie der Fläche: Zahl im Schwerpunkt, waagrecht zur Ansicht, Umfang als zweite Zeile', () => {
  const [w, h] = [pt(4000), pt(3100)];
  const el = dimension({ kind: 'area', points: [[0, 0], [w, 0], [w, h], [0, h]] });
  const plain = measureGeometry(el, FLAT);
  assertEqual(plain.strokes.length, 1);
  assertEqual(plain.strokes[0], [...el.points, el.points[0]]);
  assertEqual([texts(plain), plain.labels[0].angle], [['12.40 m²'], 0]);
  assertClose(plain.labels[0].at, [w / 2, h / 2 - 3.5], 1e-9);

  const both = measureGeometry({ ...el, perimeter: true }, FLAT);
  assertEqual(texts(both), ['12.40 m²', 'U 14.20 m']);
  assertClose(both.labels.flatMap((label) => label.at), [w / 2, h / 2 + 2.5, w / 2, h / 2 - 9.5], 1e-9);

  const turned = measureGeometry(el, { userUnit: 1, rotation: 90 });
  assertEqual(turned.labels[0].angle, 90);
  assertClose(turned.labels[0].at, [w / 2 + 3.5, h / 2], 1e-9);

  assertEqual(measureGeometry({ ...el, points: [[0, 0], [w, h], [w, 0], [0, h]] }, FLAT).labels, []);
});

test('Geometrie des Winkels: Schenkel, Bogen und Gradzahl, ohne Massstab', () => {
  const at = (degrees, length, [x, y] = [100, 100]) => [x + length * Math.cos(degrees * Math.PI / 180), y + length * Math.sin(degrees * Math.PI / 180)];
  const el = { kind: 'angle', points: [at(0, 100), [100, 100], at(37.5, 100)], decimals: 1, width: 1, size: 10 };
  const { strokes, labels } = measureGeometry(el, { ...FLAT, pageScale: hundred });
  assertEqual(strokes.length, 2);
  assertEqual(strokes[0], el.points);
  const arc = strokes[1];
  assert(arc.length > 4, 'Bogen ist kein Linienzug');
  assertClose([arc[0], arc.at(-1)].flat(), [...at(0, 30), ...at(37.5, 30)], 1e-9);
  assertClose(arc.map(([x, y]) => Math.hypot(x - 100, y - 100)), arc.map(() => 30), 1e-9);
  assertEqual([labels.length, labels[0].text, labels[0].angle], [1, '37.5°', 0]);
  const [x, y] = labels[0].at;
  assertClose(Math.atan2(y + 3.5 - 100, x - 100) * 180 / Math.PI, 18.75, 1e-9); // auf der Winkelhalbierenden
  assert(Math.hypot(x - 100, y + 3.5 - 100) > 30, 'Zahl liegt nicht ausserhalb des Bogens');

  // Der kurze Weg, auch über 180° hinweg; kurze Schenkel verkleinern den Bogen.
  const wrap = measureGeometry({ ...el, points: [at(170, 12), [100, 100], at(-170, 50)] }, FLAT);
  assertEqual(texts(wrap), ['20.0°']);
  assert(wrap.strokes[1].every(([px]) => px < 100), 'Bogen läuft den langen Weg');
  assertClose(Math.hypot(wrap.strokes[1][0][0] - 100, wrap.strokes[1][0][1] - 100), 12, 1e-9);
  assertEqual(measureGeometry({ ...el, points: [[100, 100], [100, 100], [200, 100]] }, FLAT).labels, []);
});

test('Kettenmass ohne Richtung (erste zwei Punkte gleich oder fast gleich): keine Zahl, kein Gesamtmass', () => {
  for (const second of [[0, 0], [0.006, 0.007]]) {
    const el = dimension({ kind: 'chain', points: [[0, 0], second, [100, 50]], total: true });
    const { strokes, labels } = measureGeometry(el, FLAT);
    assertEqual(labels, [], JSON.stringify(second));
    assert(!strokes.some((s) => s.some(([, y]) => Math.abs(y - 20) < 1)), 'Gesamtmasslinie gezeichnet');
  }
});

test('Zu wenige Punkte: nichts zu zeichnen, kein Fehler', () => {
  for (const [kind, points] of [['distance', []], ['distance', [[1, 1]]], ['chain', [[1, 1]]], ['area', []], ['angle', [[1, 1], [9, 9]]]]) {
    assertEqual(measureGeometry(dimension({ kind, points }), FLAT), { strokes: [], labels: [], bounds: [0, 0, 0, 0] }, `${kind} ${points.length}`);
  }
});

test('Ohne Angabe der Stellen gilt die Vorgabe der Einheit', () => {
  const line = (unit) => texts(measureGeometry(dimension({ unit, decimals: undefined, points: [[0, 0], [pt(1234), 0]] }), FLAT));
  assertEqual(['m', 'cm', 'mm'].flatMap(line), ['1.23 m', '123.4 cm', '1234 mm']);
  const square = [[0, 0], [pt(2000), 0], [pt(2000), pt(2000)], [0, pt(2000)]];
  const area = dimension({ kind: 'area', decimals: undefined, perimeter: true, points: square });
  assertEqual(texts(measureGeometry(area, FLAT)), ['4.00 m²', 'U 8.00 m']);
});

test('Unbrauchbarer Massstab: keine Zahl; der Winkel braucht keinen', () => {
  const bad = [undefined, {}, ...[0, -100, NaN, Infinity].map((ratio) => ({ ratio, calibrated: false }))];
  for (const scale of bad) {
    for (const kind of ['distance', 'chain', 'area']) {
      const el = dimension({ kind, scale, points: [[0, 0], [90, 0], [90, 90]] });
      const { strokes, labels } = measureGeometry(el, { ...FLAT, pageScale: hundred });
      assertEqual(labels, [], `${kind} ${scale?.ratio}`);
      assert(strokes.length > 0, kind);
    }
  }
  const angle = dimension({ kind: 'angle', scale: { ratio: 0 }, decimals: 1, points: [[90, 0], [0, 0], [0, 90]] });
  assertEqual(texts(measureGeometry(angle, FLAT)), ['90.0°']);
});

test('Winkel 0°: Zahl ohne Bogen', () => {
  const el = dimension({ kind: 'angle', decimals: 1, points: [[200, 100], [100, 100], [300, 100]] });
  const { strokes, labels } = measureGeometry(el, FLAT);
  assertEqual([strokes, labels.map((label) => label.text)], [[el.points], ['0.0°']]);
});

test('Rahmen umschliesst Striche und Beschriftungen', () => {
  const { bounds: [x0, y0, x1, y1] } = measureGeometry(dimension(), FLAT);
  const half = 7 / 2 / Math.SQRT2;
  assert(x0 <= 100 - half && x1 >= 300 + half && y0 <= 100 - half, `Striche fehlen: ${[x0, y0, x1, y1]}`);
  assert(y1 >= 103 + 7.2 && y1 < 120, `Zahl fehlt: ${y1}`);
  // Steht die Zahl über die Linie hinaus, wächst der Rahmen auch zur Seite.
  const short = measureGeometry(dimension({ points: [[100, 100], [110, 100]] }), FLAT).bounds;
  assert(short[0] < 90 && short[2] > 120, `Breite der Zahl fehlt: ${short}`);
  const upward = measureGeometry(dimension({ points: [[100, 100], [100, 110]] }), FLAT).bounds;
  assert(upward[1] < 90 && upward[3] > 120 && upward[0] <= 97 - 7.2, `gedrehte Zahl fehlt: ${upward}`);
});
