// Fotoseiten: Raster auf A4 und das PDF dazu.
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { fitRect } from './coords.js';
import { renderElement } from './export/elements.js';
import { embedImage, shareImages } from './export/images.js';
import { pause } from './images.js';
import { embedHelvetica, ranOut } from './export/font.js';
import { MSG } from './messages.js';
import { appendContent, layoutText, LINE_HEIGHT } from './export/pdfops.js';

// In Punkten.
const PAGE = [595.28, 841.89];
const MARGIN = 36;
const GAP = 12;
const CAPTION = 18; // Höhe der Zeile unter dem Foto
const CAPTION_SIZE = 10;
const MIN_CAPTION_SIZE = 4;
const CAPTION_GAP = 2; // zwischen Foto und Schrift

const GRIDS = { 1: [1, 1], 2: [1, 2], 4: [2, 2], 6: [2, 3] }; // Spalten, Zeilen

// Zellen zeilenweise von oben links. x, y, w, h: Platz für das Foto (y unten);
// captionY: Unterkante der Zeile für die Bildunterschrift darunter.
export function gridCells(perPage) {
  const [columns, rows] = GRIDS[perPage];
  const w = (PAGE[0] - 2 * MARGIN - (columns - 1) * GAP) / columns;
  const full = (PAGE[1] - 2 * MARGIN - (rows - 1) * GAP) / rows;
  return Array.from({ length: perPage }, (_, i) => {
    const captionY = PAGE[1] - MARGIN - full - Math.floor(i / columns) * (full + GAP);
    return { x: MARGIN + (i % columns) * (w + GAP), y: captionY + CAPTION, w, h: full - CAPTION, captionY };
  });
}

const boxOf = ({ x, y, w, h }) => [x, y, x + w, y + h];

// Die Bildunterschrift als freier Text (ohne id und pageId), gleich unter dem
// eingepassten Foto. Was in 10 pt nicht in die Zeile passt, wird kleiner.
export function captionElement(cell, image, text) {
  const [x, bottom] = fitRect(image.width, image.height, boxOf(cell));
  const w = cell.x + cell.w - x;
  let size = CAPTION_SIZE;
  while (size > MIN_CAPTION_SIZE
    && layoutText(text, size, w).length * size * LINE_HEIGHT > CAPTION - CAPTION_GAP) size -= 1;
  return { type: 'text', x, y: bottom - CAPTION_GAP, w, text, size, color: [0, 0, 0] };
}

// items: [{ image, caption? }], image wie in images.js. Gezeichnet wird wie im
// Export. Ohne Fotos: Fehler mit code 'NO_IMAGES'. step(done, total) vor dem
// ersten und nach jedem Foto; signal bricht dazwischen ab.
export async function buildPhotoPagesPdf(items, perPage, { signal, step = () => {} } = {}) {
  if (items.length === 0) throw Object.assign(new Error('NO_IMAGES: keine Fotos'), { code: 'NO_IMAGES' });
  const doc = await PDFDocument.create();
  const cells = gridCells(perPage);
  const warnings = new Set();
  const state = { images: {} };
  const ctx = { doc, fonts: {}, images: new Map(), state, rotation: 0, warn: (text) => warnings.add(text) };
  if (items.some(({ caption }) => caption)) ctx.fonts.helv = embedHelvetica(doc);
  step(0, items.length);
  for (let first = 0; first < items.length; first += perPage) {
    const page = doc.addPage(PAGE);
    const rendered = [];
    for (const [i, { image, caption }] of items.slice(first, first + perPage).entries()) {
      const imageId = String(first + i);
      state.images[imageId] = image;
      ctx.images.set(imageId, await embedImage(doc, image));
      rendered.push(renderElement({ type: 'image', rect: boxOf(cells[i]), imageId }, ctx));
      if (caption) rendered.push(renderElement(captionElement(cells[i], image, caption), ctx));
      step(first + i + 1, items.length);
      await pause();
      signal?.throwIfAborted();
    }
    appendContent(doc, page, rendered);
  }
  await shareImages(doc, doc.getPages());
  if (ranOut(ctx.fonts.helv)) warnings.add(MSG.CHAR_REPLACED);
  return { bytes: await doc.save(), pageCount: doc.getPageCount(), warnings: [...warnings] };
}
