// Raster und PDF der Fotoseiten.
import { test, assert, assertEqual, assertClose, assertThrows } from './runner.js';
import { gridCells, buildPhotoPagesPdf, captionElement } from '../js/photopages.js';
import { layoutText, LINE_HEIGHT } from '../js/export/pdfops.js';
import { fitRect } from '../js/coords.js';
import { MSG } from '../js/messages.js';
import { makePhoto, withExif } from './fixtures.js';
import { textItemsOf, withPage } from './pdf-reader.js';
import { imagesIn, colorsOn } from './photo-reader.js';

const photo = async (width = 400, height = 300, options) => (
  { bytes: await makePhoto(width, height, options), mime: options?.type ?? 'image/jpeg', width, height });

test('Raster', () => {
  for (const n of [1, 2, 4, 6]) {
    const c = gridCells(n);
    assertEqual(c.length, n);
    for (const k of c) {
      assert(k.x >= 36 && k.x + k.w <= 595.28 - 36 + 0.01);
      assert(k.captionY >= 36 && k.y + k.h <= 841.89 - 36 + 0.01);
      assertClose(k.y - k.captionY, 18);
    }
  }
});

test('Raster 4: zweite Zelle rechts von der ersten, dritte darunter', () => {
  const c = gridCells(4);
  assert(c[1].x > c[0].x);
  assertClose(c[1].y, c[0].y);
  assert(c[2].y < c[0].y);
  assertClose([c[1].x - c[0].x - c[0].w, c[0].captionY - c[2].y - c[2].h], [12, 12]);
});

test('5 Fotos im Raster 4: zwei A4-Seiten', async () => {
  const image = await photo();
  const { bytes, pageCount, warnings } = await buildPhotoPagesPdf(Array(5).fill({ image, caption: '' }), 4);
  assertEqual([pageCount, warnings], [2, []]);
  assertClose(await withPage(bytes, 1, (page) => page.view), [0, 0, 595.28, 841.89]);
});

test('Ohne Fotos: NO_IMAGES', async () => {
  await assertThrows(() => buildPhotoPagesPdf([], 4), 'NO_IMAGES');
});

test('Bildunterschrift mit fremdem Zeichen: eine Warnung, steht unter dem Foto', async () => {
  const image = await photo();
  const { bytes, warnings } = await buildPhotoPagesPdf([{ image, caption: 'Mast ✓' }, { image, caption: 'Ост' }], 2);
  assertEqual(warnings, [MSG.CHAR_REPLACED]);
  const items = await textItemsOf(bytes, 0);
  assertEqual(items.map((item) => item.str), ['Mast ?', '???']);
  const [cell] = gridCells(2);
  const [left, bottom] = fitRect(400, 300, [cell.x, cell.y, cell.x + cell.w, cell.y + cell.h]);
  const [x, y] = items[0].transform.slice(4);
  assertClose(x, left);
  assert(y < bottom && y > bottom - 18, `${y} nicht unter ${bottom}`);
});

test('Jedes Foto liegt eingepasst und aufrecht in seiner Zelle', async () => {
  for (const [width, height] of [[400, 300], [300, 400], [900, 200]]) {
    for (const perPage of [1, 2, 4, 6]) {
      const image = await photo(width, height);
      const { bytes } = await buildPhotoPagesPdf(Array(perPage).fill({ image, caption: '' }), perPage);
      const colors = await colorsOn(bytes, 0);
      for (const { x, y, w, h } of gridCells(perPage)) {
        const rect = fitRect(width, height, [x, y, x + w, y + h]);
        assert(rect[0] >= x - 0.01 && rect[1] >= y - 0.01 && rect[2] <= x + w + 0.01 && rect[3] <= y + h + 0.01);
        assertEqual(colors.corners(rect), ['rot', 'grün', 'blau', 'gelb'], `${width}×${height}, Raster ${perPage}:`);
        const gap = rect[0] - x > 4 ? [x + 1, (y + y + h) / 2] : [(x + x + w) / 2, y + h - 1];
        if (rect[0] - x > 4 || y + h - rect[3] > 4) assertEqual(colors.at(gap), 'weiss');
      }
    }
  }
});

test('Seitenaufbau meldet jedes Foto und lässt sich abbrechen', async () => {
  const image = await photo(200, 100, { type: 'image/png' });
  const items = Array(5).fill({ image });
  const steps = [];
  await buildPhotoPagesPdf(items, 2, { step: (...args) => steps.push(args) });
  assertEqual(steps, [[0, 5], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5]]);
  const stop = new AbortController();
  let last = 0;
  await assertThrows(() => buildPhotoPagesPdf(items, 2, {
    signal: stop.signal,
    step(done) {
      last = done;
      if (done === 2) setTimeout(() => stop.abort(), 0); // ein Klick kommt dazwischen an
    },
  }), 'abort');
  assertEqual(last, 2);
});

test('Gleiche Bytes liegen nur einmal in der Datei', async () => {
  const first = await photo();
  const again = { ...first, bytes: first.bytes.slice() };
  const other = await photo(400, 300, { hue: 20 });
  const { bytes } = await buildPhotoPagesPdf([first, again, other, first].map((image) => ({ image })), 2);
  assertEqual((await imagesIn(bytes)).length, 2);
});

test('Original mit EXIF-Drehung kommt aufrecht heraus', async () => {
  const raw = await makePhoto(400, 300);
  // Ausrichtung -> Ecken, wie man sie sehen soll.
  for (const [orientation, corners] of [
    [2, ['grün', 'rot', 'gelb', 'blau']], [3, ['gelb', 'blau', 'grün', 'rot']], [4, ['blau', 'gelb', 'rot', 'grün']],
    [5, ['rot', 'blau', 'grün', 'gelb']], [6, ['blau', 'rot', 'gelb', 'grün']],
    [7, ['gelb', 'grün', 'blau', 'rot']], [8, ['grün', 'gelb', 'rot', 'blau']],
  ]) {
    const [width, height] = orientation > 4 ? [300, 400] : [400, 300];
    const image = { bytes: withExif(raw, orientation), mime: 'image/jpeg', width, height, orientation };
    const { bytes } = await buildPhotoPagesPdf([{ image }], 1);
    const [{ x, y, w, h }] = gridCells(1);
    const colors = await colorsOn(bytes, 0);
    assertEqual(colors.corners(fitRect(width, height, [x, y, x + w, y + h])), corners, `Ausrichtung ${orientation}:`);
  }
});

test('captionElement: 10 pt, lange Texte werden kleiner statt länger als die Zeile', () => {
  const image = { width: 400, height: 300 };
  const [cell] = gridCells(6);
  const short = captionElement(cell, image, 'Mast 3');
  assertEqual([short.type, short.size, short.text], ['text', 10, 'Mast 3']);
  for (const text of ['Wort '.repeat(28), 'W'.repeat(140)]) {
    const long = captionElement(cell, image, text);
    const height = layoutText(long.text, long.size, long.w).length * long.size * LINE_HEIGHT;
    assert(long.size < 10 && height <= 18, `${long.size} pt, ${height} hoch`);
    assert(long.y - height >= cell.captionY - 0.01, 'ragt in die nächste Zeile');
  }
});
