import { test, assertEqual, assertClose } from './runner.js';
import { mapCoordinates, resizePatch, resizeBox } from '../js/geometry.js';
import { makeTransform } from '../js/coords.js';

const box = [0, 0, 600, 800];
const at = (rotation, scale = 2) => makeTransform({ box, rotation, scale });

test('Verschieben: alle Koordinaten eines Elements wandern mit', () => {
  const shift = ([x, y]) => [x + 5, y - 3];
  assertEqual(mapCoordinates({ type: 'text', x: 1, y: 2, w: 9 }, shift), { x: 6, y: -1 });
  assertEqual(mapCoordinates({ type: 'line', x1: 0, y1: 0, x2: 10, y2: 10 }, shift), { x1: 5, y1: -3, x2: 15, y2: 7 });
  assertEqual(mapCoordinates({ type: 'ink', points: [[0, 0], [1, 1]] }, shift), { points: [[5, -3], [6, -2]] });
  assertEqual(mapCoordinates({ type: 'strike', quads: [[0, 1, 2, 3, 4, 5, 6, 7]] }, shift), { quads: [[5, -2, 7, 0, 9, 2, 11, 4]] });
  assertEqual(mapCoordinates({ type: 'cloud', rect: [0, 0, 10, 10], label: { x: 1, y: 1, text: 'a', size: 12 } }, shift),
    { rect: [5, -3, 15, 7], label: { x: 6, y: -2, text: 'a', size: 12 } });
});

test('Rahmen an einer Ecke ziehen: die gegenüberliegende bleibt stehen', () => {
  const from = { left: 100, top: 100, width: 40, height: 20 };
  assertEqual(resizeBox(from, { right: true, bottom: true }, 10, 5), { left: 100, top: 100, width: 50, height: 25 });
  assertEqual(resizeBox(from, { right: false, bottom: false }, 10, 5), { left: 110, top: 105, width: 30, height: 15 });
  // Mindestgrösse statt Umklappen.
  assertEqual(resizeBox(from, { right: true, bottom: true }, -500, -500), { left: 100, top: 100, width: 12, height: 12 });
  assertEqual(resizeBox(from, { right: false, bottom: true }, 40, 0, true), { left: 100, top: 100, width: 40, height: 20 });
  assertEqual(resizeBox(from, { right: true, bottom: true }, 40, 0, true), { left: 100, top: 100, width: 80, height: 40 });
  // Mit festem Verhältnis ist die kürzere Seite mindestens so gross wie erlaubt.
  assertEqual(resizeBox(from, { right: true, bottom: true }, -500, -500, true), { left: 100, top: 100, width: 24, height: 12 });
});

for (const rotation of [0, 90, 180, 270]) {
  test(`Grösse ändern auf einer um ${rotation}° gedrehten Seite`, () => {
    const transform = at(rotation);
    const rect = [100, 200, 200, 250];
    const from = transform.rectToScreen(rect);
    const to = { ...from, width: from.width * 2, height: from.height * 3 };
    const patch = resizePatch({ type: 'rect', rect }, transform, from, to);
    const result = transform.rectToScreen(patch.rect);
    assertClose([result.left, result.top, result.width, result.height], [to.left, to.top, to.width, to.height]);
    assertEqual([patch.rect[0] < patch.rect[2], patch.rect[1] < patch.rect[3]], [true, true]);

    // Text: nur die Breite; links ziehen verschiebt den Anker.
    const anchor = transform.toPdf([300, 300]);
    const el = { type: 'text', x: anchor[0], y: anchor[1], w: 100, size: 12 };
    const text = resizePatch(el, transform, { left: 300, top: 300, width: 200, height: 30 }, { left: 250, top: 280, width: 250, height: 50 });
    assertClose([...transform.toScreen([text.x, text.y]), text.w], [250, 300, 125]);

    const mark = resizePatch({ type: 'mark', x: anchor[0], y: anchor[1], size: 14 }, transform,
      { left: 300, top: 300, width: 28, height: 28 }, { left: 272, top: 272, width: 56, height: 56 });
    assertClose([...transform.toScreen([mark.x, mark.y]), mark.size], [272, 272, 28]);
  });
}
