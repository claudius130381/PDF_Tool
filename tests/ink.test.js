import { test, assert, assertEqual, assertClose } from './runner.js';
import { normalizeInk, inkCurves } from '../js/ink.js';

test('Striche werden auf den Umriss samt Stiftbreite normiert', () => {
  const ink = normalizeInk([[[10, 20], [110, 70]], [[60, 45]]], 2);
  assertEqual([ink.width, ink.height, ink.pen], [102, 52, 2 / 102]);
  assertClose(ink.strokes[0].flat(), [1 / 102, 1 / 52, 101 / 102, 51 / 52], 1e-4);
  assertClose(ink.strokes[1].flat(), [0.5, 0.5], 1e-4);
});

test('Leer oder nur ein Tupfer gilt nicht als Unterschrift', () => {
  assertEqual(normalizeInk([], 2.5), null);
  assertEqual(normalizeInk([[[5, 5]]], 2.5), null);
  assertEqual(normalizeInk([[[5, 5], [8, 9]]], 2.5), null);
  assert(normalizeInk([[[5, 5], [40, 5]]], 2.5), 'waagrechter Strich zählt');
});

test('Glättung: Bögen durch die Mitten, Anfang und Ende bleiben', () => {
  assertEqual(inkCurves([[0, 0], [10, 0], [10, 10]]), { start: [0, 0], curves: [[[10, 0], [10, 10]]] });
  assertEqual(inkCurves([[0, 0], [10, 0], [10, 10], [20, 10]]).curves, [[[10, 0], [10, 5]], [[10, 10], [20, 10]]]);
  assertEqual(inkCurves([[0, 0], [10, 0]]).curves, [[[5, 0], [10, 0]]]);
  assertEqual(inkCurves([[3, 4]]), { start: [3, 4], curves: [[[3, 4], [3, 4]]] });
});
