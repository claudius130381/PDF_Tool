// Einrasten: Suchraster über Abschnitte (js/snap.js).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { createSnapIndex } from '../js/snap.js';

// Zwei Diagonalen kreuzen sich bei (50, 50); ein dritter Abschnitt endet bei (53, 50).
const CROSS = [[0, 0, 100, 100], [0, 100, 100, 0]];

// Wiederholbare Zufallszahlen in [0, 1).
function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function randomSegments(count, width, height, length, seed) {
  const next = random(seed);
  return Array.from({ length: count }, () => {
    const x = next() * width;
    const y = next() * height;
    return [x, y, x + (next() - 0.5) * length, y + (next() - 0.5) * length];
  });
}

// Dieselbe Regel ohne Raster: alle Enden, dann alle Kreuzungen aller Paare.
function slowSearch(segments) {
  const ends = segments.flatMap((s) => [[s[0], s[1]], [s[2], s[3]]]);
  const crossings = [];
  for (let i = 0; i < segments.length; i += 1) {
    for (let j = i + 1; j < segments.length; j += 1) {
      const [a, b] = [segments[i], segments[j]];
      const det = (a[2] - a[0]) * (b[3] - b[1]) - (a[3] - a[1]) * (b[2] - b[0]);
      if (Math.abs(det) < 1e-12) continue;
      const t = ((b[0] - a[0]) * (b[3] - b[1]) - (b[1] - a[1]) * (b[2] - b[0])) / det;
      const u = ((b[0] - a[0]) * (a[3] - a[1]) - (b[1] - a[1]) * (a[2] - a[0])) / det;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) crossings.push([a[0] + t * (a[2] - a[0]), a[1] + t * (a[3] - a[1])]);
    }
  }
  return ([x, y], radius) => {
    const far = (p) => Math.hypot(p[0] - x, p[1] - y);
    const pick = (points, kind) => {
      const hits = points.filter((p) => far(p) <= radius).sort((a, b) => far(a) - far(b));
      return hits.length ? { point: hits[0], kind } : null;
    };
    return pick(ends, 'end') ?? pick(crossings, 'cross');
  };
}

test('Einrasten: Kreuzung zweier Linien', () => {
  const index = createSnapIndex(CROSS);
  assertEqual(index.size, 2);
  const hit = index.nearest([51, 48], 5);
  assertEqual(hit.kind, 'cross');
  assertClose(hit.point, [50, 50], 1e-9);
});

test('Einrasten: Ende geht vor Kreuzung, auch wenn die Kreuzung näher liegt', () => {
  const index = createSnapIndex([...CROSS, [53, 50, 80, 50]]);
  assertEqual(index.nearest([50.5, 50], 5), { point: [53, 50], kind: 'end' });
  assertEqual(index.nearest([49, 50], 3).kind, 'cross'); // das Ende liegt ausserhalb
});

test('Einrasten: von zwei Enden gewinnt das nähere', () => {
  const index = createSnapIndex([[10, 10, 40, 10], [12, 14, 40, 30]]);
  assertEqual(index.nearest([11, 13], 6), { point: [12, 14], kind: 'end' });
  assertEqual(index.nearest([10, 11], 6), { point: [10, 10], kind: 'end' });
});

test('Einrasten: ausserhalb des Radius nichts', () => {
  const index = createSnapIndex([...CROSS, [200, 200, 300, 200]]);
  assertEqual(index.nearest([50, 60], 5), null);
  assertEqual(index.nearest([250, 203], 5), null); // neben der Linie, aber weder Ende noch Kreuzung
  assertEqual(index.nearest([194, 200], 5), null);
  assertEqual(index.nearest([195, 200], 5), { point: [200, 200], kind: 'end' }); // genau auf dem Rand
  assertEqual(index.nearest([5000, -5000], 5), null);
  assertEqual(index.nearest([50, 50], 0).kind, 'cross');
});

test('Einrasten: Linien, die sich erst in der Verlängerung träfen, kreuzen sich nicht', () => {
  const index = createSnapIndex([[0, 0, 40, 40], [100, 0, 60, 40], [0, 80, 100, 80], [0, 82, 100, 82]]);
  assertEqual(index.nearest([50, 50], 8), null);
  assertEqual(index.nearest([50, 81], 8), null); // parallel
});

test('Einrasten: zusätzliche Punkte zählen als Ende', () => {
  const index = createSnapIndex(CROSS);
  assertEqual(index.nearest([51, 50], 5, [[54, 50]]), { point: [54, 50], kind: 'end' });
  assertEqual(index.nearest([51, 50], 5, [[70, 50]]).kind, 'cross');
  assertEqual(index.nearest([99, 99], 5, [[98, 99]]), { point: [98, 99], kind: 'end' });
  assertEqual(index.nearest([99.5, 99.5], 5, [[98, 99]]), { point: [100, 100], kind: 'end' });
  assertEqual(index.nearest([-500, -500], 5, [[-501, -500]]), { point: [-501, -500], kind: 'end' });
});

test('Einrasten: ohne Linien nur die zusätzlichen Punkte', () => {
  const index = createSnapIndex([]);
  assertEqual(index.size, 0);
  assertEqual(index.nearest([10, 10], 5), null);
  assertEqual(index.nearest([10, 10], 5, [[12, 10]]), { point: [12, 10], kind: 'end' });
});

test('Einrasten: Abschnitt der Länge 0 ist ein Ende und kreuzt nichts', () => {
  const index = createSnapIndex([[20, 20, 20, 20], [0, 50, 100, 50], [50, 50, 50, 50]]);
  assertEqual(index.nearest([22, 21], 5), { point: [20, 20], kind: 'end' });
  assertEqual(index.nearest([51, 52], 5), { point: [50, 50], kind: 'end' });
  assertEqual(index.nearest([30, 51], 5), null);
});

test('Einrasten: unbrauchbare Abschnitte werden übergangen', () => {
  const index = createSnapIndex([[NaN, 0, 10, 10], [0, 0, Infinity, 5], ...CROSS]);
  assertEqual(index.size, 2);
  assertEqual(index.nearest([50, 50], 2).kind, 'cross');
});

test('Einrasten: lange Linien über viele Zellen, negative Koordinaten', () => {
  const index = createSnapIndex([[-3000, -2000, 5000, 3000], [-3000, 3000, 5000, -2000], [4000, 0, 4000, 4000]]);
  const hit = index.nearest([1001, 501], 4);
  assertEqual(hit.kind, 'cross');
  assertClose(hit.point, [1000, 500], 1e-6);
  assertClose(index.nearest([4001, 2376], 4).point, [4000, 2375], 1e-6);
  assertEqual(index.nearest([-3001, -2001], 4), { point: [-3000, -2000], kind: 'end' });
});

test('Einrasten: das Raster findet dasselbe wie die Suche über alle Paare', () => {
  const segments = randomSegments(1500, 1200, 800, 300, 7);
  const slow = slowSearch(segments);
  const index = createSnapIndex(segments);
  const next = random(99);
  const kinds = { end: 0, cross: 0, none: 0 };
  for (let i = 0; i < 300; i += 1) {
    const at = [next() * 1300 - 50, next() * 900 - 50];
    const radius = 1 + next() * 6;
    const expected = slow(at, radius);
    const actual = index.nearest(at, radius);
    kinds[expected?.kind ?? 'none'] += 1;
    assertEqual(actual?.kind ?? null, expected?.kind ?? null, `bei ${at}`);
    if (expected) assertClose(actual.point, expected.point, 1e-6);
  }
  assert(kinds.end > 20 && kinds.cross > 20 && kinds.none > 20, `zu einseitig: ${JSON.stringify(kinds)}`);
});

// Zeitgrenzen: reichlich bemessen, damit ein langsamer Rechner nicht wackelt.
test('Einrasten: 150 000 Abschnitte, Aufbau und 1000 Abfragen bleiben schnell', () => {
  const segments = randomSegments(150_000, 2384, 1684, 30, 3);
  let begun = performance.now();
  const index = createSnapIndex(segments);
  const build = performance.now() - begun;
  assertEqual(index.size, 150_000);
  const next = random(5);
  const points = Array.from({ length: 1000 }, () => [next() * 2384, next() * 1684]);
  begun = performance.now();
  let hits = 0;
  for (const point of points) if (index.nearest(point, 6)) hits += 1;
  const query = performance.now() - begun;
  assert(hits > 500, `nur ${hits} Treffer`);
  assert(build < 1500, `Aufbau dauert ${Math.round(build)} ms`);
  assert(query < 300, `1000 Abfragen dauern ${Math.round(query)} ms`);
});

test('Einrasten: dichte Schraffur aus langen Linien hängt nicht', () => {
  const segments = [];
  for (let i = 0; i < 20_000; i += 1) segments.push([i * 0.12, 0, i * 0.12 + 800, 1684]);
  for (let i = 0; i < 20_000; i += 1) segments.push([0, i * 0.08, 2384, i * 0.08 + 300]);
  let begun = performance.now();
  const index = createSnapIndex(segments);
  const build = performance.now() - begun;
  begun = performance.now();
  for (let i = 0; i < 200; i += 1) index.nearest([400 + i * 5, 700 + i], 8);
  const query = performance.now() - begun;
  assert(build < 3000, `Aufbau dauert ${Math.round(build)} ms`);
  assert(query < 1000, `200 Abfragen dauern ${Math.round(query)} ms`);
  const hit = index.nearest([1200, 842], 0.5);
  assertEqual(hit.kind, 'cross');
  assert(Math.hypot(hit.point[0] - 1200, hit.point[1] - 842) <= 0.5);
});
