// Liest die Köpfe von JPEG und PNG: Masse, Vollständigkeit und die Ausrichtung
// der Kamera (EXIF, 1 bis 8; 1 = aufrecht). Rein, ohne zu dekodieren.

const ORIENTATION_TAG = 0x0112;

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const textAt = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));

// Die Segmente eines JPEG bis und mit Beginn der Bilddaten (0xDA).
function* jpegSegments(bytes) {
  const view = viewOf(bytes);
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff) {
    const marker = bytes[at + 1];
    if (marker === 0xff) { // Füllbyte
      at += 1;
      continue;
    }
    const end = at + 2 + view.getUint16(at + 2);
    yield { marker, start: at + 4, end };
    if (marker === 0xda) return;
    at = end;
  }
}

// Wo die Ausrichtung steht: { at, littleEndian } oder null.
function findOrientation(bytes, { marker, start }) {
  if (marker !== 0xe1 || textAt(bytes, start, 6) !== 'Exif\0\0') return null;
  const view = viewOf(bytes);
  const tiff = start + 6;
  const littleEndian = textAt(bytes, tiff, 2) === 'II';
  try {
    const entries = tiff + view.getUint32(tiff + 4, littleEndian);
    const count = view.getUint16(entries, littleEndian);
    for (let i = 0; i < count; i += 1) {
      const entry = entries + 2 + i * 12;
      if (view.getUint16(entry, littleEndian) === ORIENTATION_TAG) return { at: entry + 8, littleEndian };
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // verweist über das Ende hinaus
  }
  return null;
}

function readJpeg(bytes) {
  const view = viewOf(bytes);
  let size = null;
  let orientation = null;
  let data = -1;
  for (const segment of jpegSegments(bytes)) {
    const { marker, start, end } = segment;
    // SOF0 bis SOF15 ohne DHT, JPG und DAC.
    if (!size && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && start + 5 <= bytes.length) {
      size = [view.getUint16(start + 3), view.getUint16(start + 1)];
    }
    if (orientation === null) {
      const found = findOrientation(bytes, segment);
      if (found) orientation = view.getUint16(found.at, found.littleEndian);
    }
    if (marker === 0xda) data = end;
  }
  // Das Ende erst nach den Kopfdaten suchen: auch die Vorschau im EXIF hat eines.
  let complete = false;
  for (let at = data; at > 0 && !complete; at += 1) {
    at = bytes.indexOf(0xff, at);
    if (at < 0) break;
    complete = bytes[at + 1] === 0xd9;
  }
  return {
    mime: 'image/jpeg', size, orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, complete,
  };
}

function readPng(bytes) {
  const view = viewOf(bytes);
  let complete = false;
  for (let at = 8; at + 12 <= bytes.length && !complete; at += 12 + view.getUint32(at)) {
    complete = textAt(bytes, at + 4, 4) === 'IEND';
  }
  const size = bytes.length >= 24 ? [view.getUint32(16), view.getUint32(20)] : null;
  return { mime: 'image/png', size, orientation: 1, complete };
}

// { mime, width, height, orientation, complete } oder null, wenn die Bytes weder
// JPEG noch PNG sind. width, height: wie gespeichert, also vor dem Drehen.
// complete false: Die Datei ist abgeschnitten oder hat keine Masse.
export function readImageHeader(bytes) {
  let header = null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) header = readJpeg(bytes);
  else if (textAt(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') header = readPng(bytes);
  if (!header) return null;
  const { size, ...rest } = header;
  const [width, height] = size ?? [0, 0];
  return { ...rest, width, height, complete: rest.complete && width > 0 && height > 0 };
}

// Dasselbe JPEG mit Ausrichtung 1. Ins PDF kommt es so: Gedreht wird dort beim
// Zeichnen, und kein Programm soll es ein zweites Mal tun.
export function withoutOrientation(bytes) {
  for (const segment of jpegSegments(bytes)) {
    const found = findOrientation(bytes, segment);
    if (!found) continue;
    const copy = bytes.slice();
    viewOf(copy).setUint16(found.at, 1, found.littleEndian);
    return copy;
  }
  return bytes;
}

// Wohin ein Punkt des gespeicherten Bilds aufrecht gesehen gehört. Beide als
// Anteile von Breite und Höhe, v nach unten.
const TURNS = {
  1: (s, t) => [s, t],
  2: (s, t) => [1 - s, t],
  3: (s, t) => [1 - s, 1 - t],
  4: (s, t) => [s, 1 - t],
  5: (s, t) => [t, s],
  6: (s, t) => [1 - t, s],
  7: (s, t) => [1 - t, 1 - s],
  8: (s, t) => [t, 1 - s],
};

export const turnPoint = (orientation, [s, t]) => TURNS[orientation](s, t);
