// Fotos lesen und verkleinern.
import { test, assert, assertEqual, assertThrows, skip } from './runner.js';
import {
  QUALITY, fitSize, estimateBytes, prepareImage, prepareImages, previewImage, inspectImage,
} from '../js/images.js';
import { canEmbed } from '../js/export/images.js';
import { readImageHeader, turnPoint, withoutMetadata } from '../js/exif.js';
import {
  makePhoto, withExif, jpegSegment, afterStart, gpsSegment, withPngChunk, withPngExif, animated, includesBytes, GPS_BYTES,
} from './fixtures.js';

const fileOf = (bytes, name = 'foto.jpg', type = 'image/jpeg') => new File([bytes], name, { type });
const textFile = () => new File(['kein Bild'], 'notiz.txt', { type: 'text/plain' });
const sameBytes = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

// Farben in den vier Ecken des Bilds, wie der Browser es zeigt.
async function cornersOf({ bytes, mime }) {
  const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
  const canvas = document.createElement('canvas');
  const { width, height } = bitmap;
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const at = (x, y) => {
    const [r, g, b] = ctx.getImageData(Math.floor(x * width), Math.floor(y * height), 1, 1).data;
    if (r > 200 && g > 150) return 'gelb';
    return { [r]: 'rot', [g]: 'grün', [b]: 'blau' }[Math.max(r, g, b)];
  };
  return [at(0.1, 0.1), at(0.9, 0.1), at(0.1, 0.9), at(0.9, 0.9)];
}

test('fitSize', () => {
  assertEqual(fitSize(4000, 3000, 1000), { w: 1000, h: 750 });
  assertEqual(fitSize(3000, 4000, 2000), { w: 1500, h: 2000 });
  assertEqual(fitSize(800, 600, 1000), { w: 800, h: 600 });
  assertEqual(fitSize(5000, 1, 1000), { w: 1000, h: 1 });
});

test('Schätzung', () => {
  assertEqual(estimateBytes(4000, 3000, 5_000_000, 'original'), 5_000_000);
  assertEqual(estimateBytes(4000, 3000, 5_000_000, 'klein'), 90_000);
  assertEqual(estimateBytes(100, 100, 500, 'mittel'), 500);
});

test('Qualitätsstufen', () => {
  assertEqual([QUALITY.klein, QUALITY.mittel, QUALITY.original.jpeg], [{ maxSide: 1000, jpeg: 0.6 }, { maxSide: 2000, jpeg: 0.8 }, 0.92]);
  assertEqual(QUALITY.original.maxSide === Infinity, true);
});

test('Klein verkleinert auf 1000 px, Original lässt die Bytes unverändert', async () => {
  const bytes = await makePhoto(4000, 3000);
  const small = await prepareImage(fileOf(bytes), 'klein');
  assertEqual([small.width, small.height, small.mime], [1000, 750, 'image/jpeg']);
  const { width, height } = readImageHeader(small.bytes);
  assertEqual([width, height], [1000, 750]);
  const original = await prepareImage(fileOf(bytes), 'original');
  assertEqual([original.width, original.height, original.mime, original.orientation], [4000, 3000, 'image/jpeg', undefined]);
  assert(sameBytes(original.bytes, bytes), 'Bytes verändert');
});

test('Sehr grosses Foto (8000×6000) in allen Stufen', async () => {
  const bytes = await makePhoto(8000, 6000, { quality: 0.8 });
  const sizes = [];
  for (const quality of ['klein', 'mittel', 'original']) {
    const image = await prepareImage(fileOf(bytes), quality);
    sizes.push(image.bytes.length);
    assertEqual(image.width, Math.min(8000, QUALITY[quality].maxSide));
  }
  assert(sizes[0] * 2 < sizes[1] && sizes[1] * 2 < sizes[2], `Grössen ${sizes}`);
});

test('Nie vergrössern', async () => {
  const image = await prepareImage(fileOf(await makePhoto(400, 300)), 'mittel');
  assertEqual([image.width, image.height], [400, 300]);
});

test('EXIF-Ausrichtung: verkleinert steht das Foto aufrecht, genau einmal gedreht', async () => {
  const raw = await makePhoto(1600, 1200);
  // Ecken nach dem Anwenden der Ausrichtung.
  const expected = {
    1: ['rot', 'grün', 'blau', 'gelb'],
    3: ['gelb', 'blau', 'grün', 'rot'],
    6: ['blau', 'rot', 'gelb', 'grün'],
    8: ['grün', 'gelb', 'rot', 'blau'],
  };
  for (const [orientation, corners] of Object.entries(expected)) {
    const image = await prepareImage(fileOf(withExif(raw, Number(orientation))), 'klein');
    assertEqual([image.width, image.height], orientation > 4 ? [750, 1000] : [1000, 750], `Ausrichtung ${orientation}:`);
    assertEqual(await cornersOf(image), corners, `Ausrichtung ${orientation}:`);
    assertEqual(readImageHeader(image.bytes).orientation, 1);
  }
});

test('Original mit EXIF-Drehung: Bytes unverändert, aufrechte Masse, Ausrichtung vermerkt', async () => {
  for (const littleEndian of [false, true]) {
    const bytes = withExif(await makePhoto(800, 600), 6, { littleEndian });
    const image = await prepareImage(fileOf(bytes), 'original');
    assertEqual([image.width, image.height, image.orientation], [600, 800, 6]);
    assert(sameBytes(image.bytes, bytes), 'Bytes verändert');
    assertEqual([readImageHeader(withoutMetadata(bytes)).orientation, readImageHeader(bytes).orientation], [1, 6]);
    const preview = await previewImage(image, 400);
    assertEqual([preview.width, preview.height, await cornersOf(preview)], [300, 400, ['blau', 'rot', 'gelb', 'grün']]);
  }
});

const text = (value) => new TextEncoder().encode(value);

test('withoutMetadata: JPEG verliert EXIF, XMP, IPTC, Kommentar und Angehängtes, sonst nichts', async () => {
  const raw = await makePhoto(400, 300);
  const icc = jpegSegment(0xe2, text('ICC_PROFILE\0\x01\x01profil'));
  const adobe = jpegSegment(0xee, text('Adobe\0\x64\0\0\0\0\x01'));
  const bytes = afterStart(raw, jpegSegment(0xe0, text('JFXX\0\x10vorschau')), jpegSegment(0xe0, text('Hersteller')),
    jpegSegment(0xee, text('Hersteller')), gpsSegment(6), jpegSegment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x/>')), icc,
    jpegSegment(0xe2, text('MPF\0verweis')), jpegSegment(0xed, text('Photoshop 3.0\0')), jpegSegment(0xfe, text('Kommentar')), adobe);
  // iPhones hängen weitere Bilder mit eigenem EXIF hinten an.
  const whole = new Uint8Array([...bytes, ...afterStart(raw, gpsSegment(1))]);
  const clean = withoutMetadata(whole);
  const expected = afterStart(raw, icc, adobe);
  assert(sameBytes(clean, expected), `${clean.length} statt ${expected.length} Bytes`);
  assertEqual([includesBytes(whole, GPS_BYTES), includesBytes(clean, GPS_BYTES)], [true, false]);
});

test('withoutMetadata: auch zwischen den Durchgängen eines JPEG', async () => {
  const raw = await makePhoto(64, 64);
  const end = raw.length - 2;
  const scans = new Uint8Array([...raw.subarray(0, end), ...gpsSegment(1), ...raw.subarray(end)]);
  assert(sameBytes(withoutMetadata(scans), raw), 'Segment nach den Bilddaten übersehen');
});

test('withoutMetadata: PNG verliert Texte, EXIF und Zeit, sonst nichts', async () => {
  const raw = await makePhoto(200, 100, { type: 'image/png' });
  const kept = withPngChunk(raw, 'pHYs', '\0\0\x0b\x13\0\0\x0b\x13\x01');
  let bytes = kept;
  for (const type of ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']) bytes = withPngChunk(bytes, type, 'Ort: Mast 3');
  const clean = withoutMetadata(bytes);
  assert(sameBytes(clean, kept), `${clean.length} statt ${kept.length} Bytes`);
  assertEqual(readImageHeader(clean).complete, true);
});

const pngFile = (bytes) => fileOf(bytes, 'a.png', 'image/png');

test('Animiertes PNG: „Original“ behält verlustfrei das erste Bild', async () => {
  const raw = await makePhoto(200, 100, { type: 'image/png', alpha: true });
  const bytes = animated(raw);
  assertEqual(await canEmbed({ bytes, mime: 'image/png' }), true);
  assert(sameBytes(withoutMetadata(bytes), raw), 'mehr oder weniger als die Animation entfernt');
  assertEqual((await prepareImage(pngFile(bytes), 'original')).mime, 'image/png');
});

test('PNG, das pdf-lib nicht lesen kann, wird in „Original“ neu kodiert', async () => {
  const raw = await makePhoto(200, 100, { type: 'image/png', alpha: true });
  const bytes = withPngChunk(raw, 'hIST', '\0\x01'); // ohne Palette: pdf-lib bricht ab
  assertEqual(await canEmbed({ bytes, mime: 'image/png' }), false);
  const image = await prepareImage(pngFile(bytes), 'original');
  assertEqual([image.mime, image.width, image.height, await canEmbed(image)], ['image/png', 200, 100, true]);
  const bitmap = await createImageBitmap(new Blob([image.bytes]));
  const ctx = new OffscreenCanvas(200, 100).getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  assertEqual(ctx.getImageData(100, 50, 1, 1).data[3], 0, 'Durchsichtigkeit verloren:');
});

test('PNG mit eXIf-Ausrichtung: aufrecht in jeder Stufe, Original bleibt PNG', async () => {
  const raw = await makePhoto(400, 300, { type: 'image/png', alpha: true });
  const expected = {
    1: ['rot', 'grün', 'blau', 'gelb'], 2: ['grün', 'rot', 'gelb', 'blau'], 3: ['gelb', 'blau', 'grün', 'rot'],
    4: ['blau', 'gelb', 'rot', 'grün'], 5: ['rot', 'blau', 'grün', 'gelb'], 6: ['blau', 'rot', 'gelb', 'grün'],
    7: ['gelb', 'grün', 'blau', 'rot'], 8: ['grün', 'gelb', 'rot', 'blau'],
  };
  for (const [orientation, corners] of Object.entries(expected)) {
    const bytes = withPngExif(raw, Number(orientation));
    assertEqual(readImageHeader(bytes).orientation, Number(orientation));
    for (const quality of ['original', 'klein']) {
      const image = await prepareImage(pngFile(bytes), quality);
      const what = `Ausrichtung ${orientation}, ${quality}:`;
      assertEqual([image.mime, image.width, image.height, image.orientation],
        [quality === 'original' ? 'image/png' : 'image/jpeg', ...(orientation > 4 ? [300, 400] : [400, 300]), undefined], what);
      // Ohne eXIf, damit nicht der Browser dreht.
      assertEqual(await cornersOf({ ...image, bytes: withoutMetadata(image.bytes) }), corners, what);
    }
  }
});

test('withoutMetadata: null, wenn sich die Datei nicht sicher zerlegen lässt', async () => {
  const raw = await makePhoto(64, 64);
  assertEqual(withoutMetadata(afterStart(raw, gpsSegment(1), [0, 1, 2])), null);
  assertEqual(withoutMetadata(raw.slice(0, raw.length - 2)), null);
  assertEqual(withoutMetadata(text('hallo')), null);
});

test('Nicht zerlegbares JPEG: „Original“ kodiert in voller Grösse neu, aufrecht und ohne Ort', async () => {
  const raw = await makePhoto(800, 600);
  const garbled = {
    vorne: afterStart(raw, jpegSegment(0xfe, text('x')), [0, 1, 2], gpsSegment(6)),
    hinten: afterStart(raw, gpsSegment(6), [0, 1, 2]),
  };
  for (const [where, bytes] of Object.entries(garbled)) {
    // Safari zeigt ein so beschädigtes JPEG gar nicht an: dort meldet die App „kein Bild“.
    const readable = await createImageBitmap(new Blob([bytes])).then((bitmap) => (bitmap.close(), true), () => false);
    if (!readable) skip('dieser Browser liest kein beschädigtes JPEG');
    const image = await prepareImage(fileOf(bytes), 'original');
    assertEqual([image.width, image.height, image.orientation], [600, 800, undefined], where);
    assertEqual(await cornersOf(image), ['blau', 'rot', 'gelb', 'grün'], where);
    assertEqual([includesBytes(image.bytes, 'Exif'), includesBytes(image.bytes, GPS_BYTES)], [false, false], where);
    assert(withoutMetadata(image.bytes), 'neu kodiert, aber nicht zerlegbar');
  }
});

test('Klein und Mittel enthalten keine Metadaten', async () => {
  const bytes = afterStart(await makePhoto(1600, 1200), gpsSegment(6), jpegSegment(0xfe, text('Kommentar')));
  for (const quality of ['klein', 'mittel']) {
    const image = await prepareImage(fileOf(bytes), quality);
    assertEqual(['Exif', GPS_BYTES, 'Kommentar'].map((part) => includesBytes(image.bytes, part)), [false, false, false]);
    assert(sameBytes(withoutMetadata(image.bytes), image.bytes), 'enthält noch Metadaten');
  }
});

test('turnPoint: die Ecke oben links der Datei je Ausrichtung', () => {
  const corners = [1, 2, 3, 4, 5, 6, 7, 8].map((orientation) => turnPoint(orientation, [0, 0]).join());
  assertEqual(corners, ['0,0', '1,0', '1,1', '0,1', '0,0', '1,0', '1,1', '0,1']);
  assertEqual(turnPoint(6, [1, 0]), [1, 1]);
  assertEqual(turnPoint(8, [1, 0]), [0, 0]);
});

test('PNG mit Transparenz: Original bleibt PNG, sonst auf Weiss', async () => {
  const bytes = await makePhoto(1200, 900, { type: 'image/png', alpha: true });
  const file = fileOf(bytes, 'plan.png', 'image/png');
  const original = await prepareImage(file, 'original');
  assertEqual([original.mime, original.width], ['image/png', 1200]);
  assert(sameBytes(original.bytes, bytes), 'Bytes verändert');
  const small = await prepareImage(file, 'klein');
  assertEqual(small.mime, 'image/jpeg');
  const bitmap = await createImageBitmap(new Blob([small.bytes]));
  const ctx = new OffscreenCanvas(1000, 750).getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const middle = [...ctx.getImageData(500, 375, 1, 1).data];
  assert(middle.every((value) => value > 250), `nicht weiss: ${middle}`);
});

test('Andere Bildformate werden auch in „Original“ zu JPEG', async () => {
  const webp = await makePhoto(300, 200, { type: 'image/webp' });
  if (readImageHeader(webp)) skip('dieser Browser erzeugt kein WebP'); // sondern ein PNG
  const image = await prepareImage(fileOf(webp, 'a.webp', 'image/webp'), 'original');
  assertEqual([image.mime, image.width, image.height], ['image/jpeg', 300, 200]);
});

test('Kein Bild, leer, abgeschnitten, falsche Endung: NOT_IMAGE in jeder Stufe', async () => {
  const jpeg = await makePhoto(800, 600);
  const png = await makePhoto(800, 600, { type: 'image/png' });
  const bad = {
    Text: textFile(),
    leer: fileOf(new Uint8Array()),
    'Text als jpg': fileOf(new TextEncoder().encode('hallo')),
    'halbes JPEG': fileOf(jpeg.slice(0, jpeg.length / 2)),
    'halbes PNG': fileOf(png.slice(0, png.length / 2), 'a.png', 'image/png'),
    'nur der Anfang': fileOf(jpeg.slice(0, 20)),
  };
  for (const file of Object.values(bad)) {
    for (const quality of ['klein', 'original']) await assertThrows(() => prepareImage(file, quality), 'NOT_IMAGE');
    await assertThrows(() => inspectImage(file), 'NOT_IMAGE');
  }
});

test('Ohne createImageBitmap geht es über ein Bild-Element, ebenfalls aufrecht', async () => {
  const keep = window.createImageBitmap;
  const file = fileOf(withExif(await makePhoto(1600, 1200), 6));
  let image;
  window.createImageBitmap = undefined;
  try {
    image = await prepareImage(file, 'klein');
    await assertThrows(() => prepareImage(textFile(), 'klein'), 'NOT_IMAGE');
  } finally {
    window.createImageBitmap = keep;
  }
  assertEqual([image.width, image.height, await cornersOf(image)], [750, 1000, ['blau', 'rot', 'gelb', 'grün']]);
});

test('Ignoriert der Browser die Ausrichtung, hilft das Bild-Element', async () => {
  const keep = window.createImageBitmap;
  const file = fileOf(withExif(await makePhoto(1600, 1200), 6));
  let image;
  window.createImageBitmap = (blob) => keep(blob, { imageOrientation: 'none' });
  try {
    image = await prepareImage(file, 'klein');
  } finally {
    window.createImageBitmap = keep;
  }
  assertEqual([image.width, image.height, await cornersOf(image)], [750, 1000, ['blau', 'rot', 'gelb', 'grün']]);
});

test('prepareImages: nacheinander, Unlesbares wird ausgelassen und genannt', async () => {
  const bytes = await makePhoto(1200, 900);
  const progress = [];
  const keep = window.createImageBitmap;
  let open = 0;
  let most = 0;
  window.createImageBitmap = async (...args) => {
    const bitmap = await keep(...args);
    open += 1;
    most = Math.max(most, open);
    const close = bitmap.close.bind(bitmap);
    bitmap.close = () => { open -= 1; close(); };
    return bitmap;
  };
  let result;
  try {
    result = await prepareImages([fileOf(bytes), textFile(), fileOf(bytes)], 'klein', (...args) => progress.push(args));
  } finally {
    window.createImageBitmap = keep;
  }
  assertEqual([result.images.length, result.failed], [2, [{ name: 'notiz.txt', code: 'NOT_IMAGE', index: 1 }]]);
  assertEqual(progress, [[0, 3], [1, 3], [2, 3], [3, 3]]);
  assertEqual([open, most], [0, 1], 'gleichzeitig offene Bitmaps:');
});

test('Ohne Zeichenfläche (Speicher voll) scheitert nur dieses Foto', async () => {
  const file = fileOf(await makePhoto(1200, 900));
  const keep = HTMLCanvasElement.prototype.getContext;
  let calls = 0;
  HTMLCanvasElement.prototype.getContext = function getContext(...args) {
    calls += 1;
    return calls === 1 ? null : keep.apply(this, args);
  };
  let result;
  try {
    result = await prepareImages([file, file], 'klein');
  } finally {
    HTMLCanvasElement.prototype.getContext = keep;
  }
  assertEqual([result.images.length, result.failed], [1, [{ name: 'foto.jpg', code: 'NOT_IMAGE', index: 0 }]]);
});

test('Abbrechen nach dem letzten Foto zählt noch', async () => {
  const stop = new AbortController();
  await assertThrows(() => prepareImages([textFile()], 'klein', (done) => {
    if (done === 1) setTimeout(() => stop.abort(), 0); // wie ein Klick vor dem nächsten Schritt
  }, { signal: stop.signal }), 'abort');
});

test('prepareImages lässt sich abbrechen', async () => {
  const files = Array.from({ length: 5 }, () => textFile());
  const stop = new AbortController();
  let last = 0;
  await assertThrows(() => prepareImages(files, 'klein', (done) => {
    last = done;
    if (done === 2) stop.abort();
  }, { signal: stop.signal }), 'abort');
  assertEqual(last, 2);
});
