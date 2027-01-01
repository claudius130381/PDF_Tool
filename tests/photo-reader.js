// Liest Fotos aus exportierten PDFs zurück, für die Foto-Tests.
import { withPage } from './pdf-reader.js';
import { makeTransform } from '../js/coords.js';
import { PDFDocument, PDFName, PDFRawStream } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

// Alle Bilder der Datei (ohne Masken): { width, height, filter, bytes }.
export async function imagesIn(bytes) {
  const doc = await PDFDocument.load(bytes);
  const objects = doc.context.enumerateIndirectObjects().map(([, object]) => object)
    .filter((object) => object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  const masks = new Set(objects.map((object) => object.dict.lookup(PDFName.of('SMask'))).filter(Boolean));
  const number = (object, key) => object.dict.lookup(PDFName.of(key)).asNumber();
  return objects.filter((object) => !masks.has(object)).map((object) => ({
    width: number(object, 'Width'),
    height: number(object, 'Height'),
    filter: String(object.dict.lookup(PDFName.of('Filter'))),
    bytes: object.contents,
  }));
}

// Farben einer Seite mit Bildern aus makePhoto: at([x, y]) und corners(rect)
// -> oben links, oben rechts, unten links, unten rechts, am Bildschirm gesehen.
export const colorsOn = (bytes, pageIndex) => withPage(bytes, pageIndex, async (page, { box, rotation }) => {
  const scale = 1;
  const viewport = page.getViewport({ scale });
  const transform = makeTransform({ box, rotation, scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  await page.render({ canvasContext: ctx, viewport }).promise;
  const pixel = ([x, y]) => {
    const [r, g, b] = ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data;
    if (r > 240 && g > 240 && b > 240) return 'weiss';
    if (r > 200 && g > 150 && b < 120) return 'gelb';
    if (r > 180 && g < 90 && b < 90) return 'rot';
    if (g > 140 && r < 90 && b < 90) return 'grün';
    if (b > 180 && r < 90 && g < 90) return 'blau';
    return 'grau';
  };
  return {
    at: (point) => pixel(transform.toScreen(point)),
    corners(rect) {
      const { left, top, width, height } = transform.rectToScreen(rect);
      return [[0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]]
        .map(([u, v]) => pixel([left + u * width, top + v * height]));
    },
  };
});
