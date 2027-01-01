// Liest die Köpfe von JPEG und PNG: Masse, Vollständigkeit und die Ausrichtung
// der Kamera (EXIF, 1 bis 8; 1 = aufrecht). Rein, ohne zu dekodieren.

const ORIENTATION_TAG = 0x0112;

const viewOf = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const textAt = (bytes, at, length) => String.fromCharCode(...bytes.subarray(at, at + length));

const isJpeg = (bytes) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
const isPng = (bytes) => textAt(bytes, 0, 8) === '\x89PNG\r\n\x1a\n';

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

// Die Ausrichtung aus den EXIF-Daten ab tiff („II“ oder „MM“), 1 wenn keine
// gültige dasteht.
function orientationIn(bytes, tiff) {
  const view = viewOf(bytes);
  const littleEndian = textAt(bytes, tiff, 2) === 'II';
  try {
    const entries = tiff + view.getUint32(tiff + 4, littleEndian);
    const count = view.getUint16(entries, littleEndian);
    for (let i = 0; i < count; i += 1) {
      const entry = entries + 2 + i * 12;
      if (view.getUint16(entry, littleEndian) !== ORIENTATION_TAG) continue;
      const value = view.getUint16(entry + 8, littleEndian);
      return value >= 1 && value <= 8 ? value : 1;
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error; // verweist über das Ende hinaus
  }
  return 1;
}

const UNKNOWN = [0, 0];

function readJpeg(bytes) {
  const view = viewOf(bytes);
  let size = null;
  let orientation = null;
  let data = -1;
  for (const { marker, start, end } of jpegSegments(bytes)) {
    // SOF0 bis SOF15 ohne DHT, JPG und DAC.
    if (!size && marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && start + 5 <= bytes.length) {
      size = [view.getUint16(start + 3), view.getUint16(start + 1)];
    }
    if (marker === 0xe1 && textAt(bytes, start, 6) === 'Exif\0\0') orientation ??= orientationIn(bytes, start + 6);
    if (marker === 0xda) data = end;
  }
  // Das Ende erst nach den Kopfdaten suchen: auch die Vorschau im EXIF hat eines.
  // Steht im Kopf Unverständliches (data < 0), entscheidet der Browser.
  let complete = false;
  for (let at = Math.max(data, 2); !complete; at += 1) {
    at = bytes.indexOf(0xff, at);
    if (at < 0) break;
    complete = bytes[at + 1] === 0xd9;
  }
  if (data < 0) size ??= UNKNOWN;
  return { mime: 'image/jpeg', size, orientation: orientation ?? 1, complete };
}

function readPng(bytes) {
  const view = viewOf(bytes);
  let complete = false;
  let orientation = 1;
  for (let at = 8; at + 12 <= bytes.length && !complete; at += 12 + view.getUint32(at)) {
    const type = textAt(bytes, at + 4, 4);
    if (type === 'eXIf') orientation = orientationIn(bytes, at + 8);
    complete = type === 'IEND';
  }
  const size = bytes.length >= 24 ? [view.getUint32(16), view.getUint32(20)] : null;
  return { mime: 'image/png', size, orientation, complete };
}

// { mime, width, height, orientation, complete } oder null, wenn die Bytes weder
// JPEG noch PNG sind. width, height: wie gespeichert, also vor dem Drehen.
// complete false: Die Datei ist abgeschnitten oder hat keine Masse. Masse 0 mit
// complete true: JPEG mit unverständlichem Kopf.
export function readImageHeader(bytes) {
  let header = null;
  if (isJpeg(bytes)) header = readJpeg(bytes);
  else if (isPng(bytes)) header = readPng(bytes);
  if (!header) return null;
  const { size, ...rest } = header;
  const [width, height] = size ?? [0, 0];
  return { ...rest, width, height, complete: rest.complete && (size === UNKNOWN || (width > 0 && height > 0)) };
}

// --- Metadaten ---

const join = (parts) => {
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    result.set(part, at);
    at += part.length;
  }
  return result;
};

// Behalten wird nur, was zum Anzeigen nötig ist: von den APP-Segmenten diese
// (APP0, APP2, APP14) mit diesem Anfang, dazu alles ausser COM.
const KEPT_APPS = { 0xe0: 'JFIF\0', 0xe2: 'ICC_PROFILE\0', 0xee: 'Adobe' };

function keepsSegment(bytes, marker, start) {
  if (marker < 0xe0 || marker > 0xef) return marker !== 0xfe;
  const name = KEPT_APPS[marker];
  return name !== undefined && textAt(bytes, start, name.length) === name;
}

// Ende der Bilddaten ab at: der nächste Marker, der nicht zu ihnen gehört.
function endOfScan(bytes, from) {
  for (let at = bytes.indexOf(0xff, from); at >= 0; at = bytes.indexOf(0xff, at + 1)) {
    const next = bytes[at + 1];
    if (next !== 0 && next !== 0xff && !(next >= 0xd0 && next <= 0xd7)) return at;
  }
  return bytes.length;
}

// Auch nach den ersten Bilddaten folgen Segmente (progressive JPEG). Nach dem
// Ende hängen iPhones weitere Bilder mit eigenem EXIF an: die fallen weg.
function stripJpeg(bytes) {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 2)];
  let at = 2;
  while (at + 2 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1];
    if (marker === 0xff) { // Füllbyte
      at += 1;
      continue;
    }
    if (marker === 0xd9) return join([...parts, bytes.subarray(at, at + 2)]);
    if (at + 4 > bytes.length || marker < 0xc0 || (marker >= 0xd0 && marker <= 0xd8)) return null;
    const length = view.getUint16(at + 2);
    let end = at + 2 + length;
    if (length < 2 || end > bytes.length) return null;
    if (marker === 0xda) end = endOfScan(bytes, end);
    if (keepsSegment(bytes, marker, at + 4)) parts.push(bytes.subarray(at, end));
    at = end;
  }
  return null;
}

// Auch die weiteren Bilder einer Animation: im PDF steht nur das erste.
const PNG_DROPPED = ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME', 'acTL', 'fcTL', 'fdAT'];

function stripPng(bytes) {
  const view = viewOf(bytes);
  const parts = [bytes.subarray(0, 8)];
  for (let at = 8; at + 12 <= bytes.length;) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return null;
    const type = textAt(bytes, at + 4, 4);
    if (!PNG_DROPPED.includes(type)) parts.push(bytes.subarray(at, end));
    if (type === 'IEND') return join(parts);
    at = end;
  }
  return null;
}

// Dasselbe JPEG oder PNG ohne Metadaten wie Aufnahmeort, Zeit und Kamera; die
// Pixel bleiben unangetastet. Die Ausrichtung geht mit verloren: vorher lesen.
// null, wenn sich die Datei nicht bis zum Ende sicher zerlegen lässt.
export function withoutMetadata(bytes) {
  if (isJpeg(bytes)) return stripJpeg(bytes);
  return isPng(bytes) ? stripPng(bytes) : null;
}

// Wie withoutMetadata, aber ein gedreht abgelegtes JPEG (orientation 2 bis 8)
// behält diese eine Angabe: nach ihr richtet sich der Browser beim Anzeigen.
export function withOnlyOrientation(bytes, orientation = 1) {
  const clean = withoutMetadata(bytes);
  if (!clean || orientation === 1) return clean;
  const exif = [
    0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, // „Exif“
    0x4d, 0x4d, 0, 42, 0, 0, 0, 8, // „MM“, das Verzeichnis beginnt bei 8
    0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, // ein Eintrag
  ];
  return join([clean.subarray(0, 2), exif, clean.subarray(2)]);
}

// --- Ausrichtung ---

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
