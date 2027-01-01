// Fotos lesen, verkleinern und ihre Grösse schätzen. Immer nur ein Foto ist
// dekodiert; Bitmaps, Canvas und Objekt-URLs werden sofort wieder freigegeben,
// sonst sprengen viele Kamerafotos auf dem iPhone den Speicher.
//
// Ein fertiges Foto: { bytes, mime: 'image/jpeg'|'image/png', width, height,
// orientation? }. width, height gelten aufrecht gesehen. orientation (2 bis 8)
// steht nur bei einem unveränderten Original, das die Kamera gedreht abgelegt hat.
import { readImageHeader, withoutMetadata } from './exif.js';

export const QUALITY = {
  klein: { maxSide: 1000, jpeg: 0.6 },
  mittel: { maxSide: 2000, jpeg: 0.8 },
  original: { maxSide: Infinity, jpeg: 0.92 },
};

const BYTES_PER_PIXEL = { klein: 0.12, mittel: 0.2 };
const MAX_CANVAS = 4096 * 4096; // Pixel, grössere Flächen verweigert Safari auf iOS
const THUMB_SIDE = 160;

const notImage = (cause) => Object.assign(new Error('NOT_IMAGE: kein lesbares Bild', { cause }), { code: 'NOT_IMAGE' });

// Längste Seite höchstens maxSide, nie vergrössert.
export function fitSize(w, h, maxSide) {
  const factor = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * factor)), h: Math.max(1, Math.round(h * factor)) };
}

export function estimateBytes(w, h, fileSize, quality) {
  if (quality === 'original') return fileSize;
  const size = fitSize(w, h, QUALITY[quality].maxSide);
  return Math.min(fileSize, Math.round(size.w * size.h * BYTES_PER_PIXEL[quality]));
}

// --- Dekodieren ---

async function decodeWithElement(blob) {
  const url = URL.createObjectURL(blob);
  const element = new Image();
  const close = () => {
    element.removeAttribute('src');
    URL.revokeObjectURL(url);
  };
  try {
    element.src = url;
    await element.decode();
    const { naturalWidth: width, naturalHeight: height } = element;
    if (!width || !height) throw notImage();
    return { drawable: element, width, height, close };
  } catch (error) {
    close();
    throw notImage(error);
  }
}

// Liefert das Bild aufrecht: { drawable, width, height, close() }. Gedreht wird
// nur vom Browser, nie hier, also auch nie doppelt. header: wie readImageHeader.
async function decode(blob, header) {
  if (typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(blob, { imageOrientation: 'from-image' });
      const { width, height } = bitmap;
      // Liegt es noch quer, kennt der Browser die Option nicht.
      const ignored = header?.orientation > 4 && width === header.width && height === header.height && width !== height;
      if (!ignored) return { drawable: bitmap, width, height, close: () => bitmap.close() };
      bitmap.close();
    } catch (error) {
      // Safari liest manche Formate nur über ein Bild-Element, siehe unten.
    }
  }
  return decodeWithElement(blob);
}

// { bytes, header, source }; der Aufrufer schliesst source.
async function open(file) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (error) {
    throw notImage(error); // z. B. aus iCloud nicht ladbar
  }
  const header = readImageHeader(bytes);
  // Browser zeigen auch ein halbes Bild an, als Foto taugt es nicht.
  if (bytes.length === 0 || header?.complete === false) throw notImage();
  return { bytes, header, source: await decode(file, header) };
}

// --- Verkleinern ---

function freeCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

// In Schritten von höchstens der Hälfte, sonst wird es körnig. background: Farbe
// unter durchsichtigen Stellen.
function draw(source, w, h, background) {
  let from = source.drawable;
  let [fw, fh] = [source.width, source.height];
  for (;;) {
    const last = fw <= 2 * w && fh <= 2 * h;
    const factor = Math.min(0.5, Math.sqrt(MAX_CANVAS / (fw * fh)));
    const canvas = document.createElement('canvas');
    canvas.width = last ? w : Math.max(w, Math.floor(fw * factor));
    canvas.height = last ? h : Math.max(h, Math.floor(fh * factor));
    const ctx = canvas.getContext('2d');
    if (background) {
      ctx.fillStyle = background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(from, 0, 0, canvas.width, canvas.height);
    if (from !== source.drawable) freeCanvas(from);
    if (last) return canvas;
    [from, fw, fh] = [canvas, canvas.width, canvas.height];
  }
}

async function encode(source, maxSide, jpeg, mime = 'image/jpeg') {
  let { w, h } = fitSize(source.width, source.height, maxSide);
  if (w * h > MAX_CANVAS) {
    const factor = Math.sqrt(MAX_CANVAS / (w * h));
    [w, h] = [Math.floor(w * factor), Math.floor(h * factor)];
  }
  const canvas = draw(source, w, h, mime === 'image/jpeg' ? '#fff' : null);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, mime, jpeg));
  freeCanvas(canvas);
  if (!blob) throw notImage(new Error('Canvas liefert keine Daten'));
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime, width: w, height: h };
}

// --- Fotos ---

// quality: Name aus QUALITY. „original“ lässt JPEG und PNG unverändert; die
// Metadaten fallen erst beim Einbetten weg (export/images.js). Geht das bei einer
// Datei nicht, wird auch sie neu kodiert, in voller Grösse.
// Wirft mit code 'NOT_IMAGE'.
export async function prepareImage(file, quality) {
  const { bytes, header, source } = await open(file);
  try {
    if (quality === 'original' && header && withoutMetadata(bytes)) {
      const { mime, orientation } = header;
      const { width, height } = source;
      return { bytes, mime, width, height, ...(orientation !== 1 && { orientation }) };
    }
    const { maxSide, jpeg } = QUALITY[quality];
    return await encode(source, maxSide, jpeg);
  } finally {
    source.close();
  }
}

// Streng nacheinander. onProgress(done, total) vor dem ersten und nach jedem
// Foto. failed: [{ name, code, index }], index in files; images ohne diese.
// signal bricht vor dem nächsten Foto ab (wirft dann dessen Grund).
export async function prepareImages(files, quality, onProgress = () => {}, { signal } = {}) {
  const images = [];
  const failed = [];
  onProgress(0, files.length);
  for (const [index, file] of [...files].entries()) {
    signal?.throwIfAborted();
    try {
      images.push(await prepareImage(file, quality));
    } catch (error) {
      if (error.code !== 'NOT_IMAGE') throw error;
      failed.push({ name: file.name, code: error.code, index });
    }
    signal?.throwIfAborted();
    onProgress(index + 1, files.length);
    await new Promise((resolve) => setTimeout(resolve, 0)); // Zeit für die Bedienung
  }
  return { images, failed };
}

// Masse und Miniatur für die Auswahl: { width, height, thumb: Blob }.
export async function inspectImage(file) {
  const { source } = await open(file);
  try {
    const { bytes, mime } = await encode(source, THUMB_SIDE, 0.7);
    return { width: source.width, height: source.height, thumb: new Blob([bytes], { type: mime }) };
  } finally {
    source.close();
  }
}

// Ein fertiges Foto für den Bildschirm: aufrecht, längste Seite höchstens
// maxSide. Ist es das schon, kommt dasselbe Objekt zurück.
export async function previewImage(image, maxSide) {
  const { bytes, mime, width, height, orientation = 1 } = image;
  if (orientation === 1 && Math.max(width, height) <= maxSide) return image;
  const source = await decode(new Blob([bytes], { type: mime }), readImageHeader(bytes));
  try {
    return await encode(source, maxSide, 0.8, mime);
  } finally {
    source.close();
  }
}
