// Liest exportierte PDFs mit pdf.js zurück, für die Export-Tests.
import { openPdf } from '../js/viewer.js';
import { makeTransform } from '../js/coords.js';

// Ruft run(page, info) mit der Seite aus pdf.js auf und räumt danach auf.
export async function withPage(bytes, pageIndex, run) {
  const opened = await openPdf(bytes);
  try {
    return await run(await opened.pdf.getPage(pageIndex + 1), opened.pageInfo(pageIndex));
  } finally {
    await opened.pdf.destroy();
  }
}

export const annotsOf = (bytes, pageIndex) => withPage(bytes, pageIndex, (page) => page.getAnnotations());

export const textItemsOf = (bytes, pageIndex) => withPage(bytes, pageIndex, async (page) => (
  (await page.getTextContent()).items.filter((item) => item.str.trim() !== '')));

// Zeichnet die Seite (samt Anmerkungen) und liefert ink(rect): Anzahl Pixel, die
// im PDF-Rechteck nicht weiss sind, red(rect): Anzahl roter, sowie box(rect) und
// redBox(rect) -> Umriss davon am Bildschirm
// in PDF-Punkten { left, top, width, height } (oder null).
export const renderPage = (bytes, pageIndex, { addRotation = 0, scale = 2 } = {}) => (
  withPage(bytes, pageIndex, async (page, info) => {
    const rotation = (info.rotation + addRotation) % 360;
    const viewport = page.getViewport({ scale, rotation });
    const transform = makeTransform({ box: info.box, rotation, scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;
    const dark = (r, g, b) => r < 200 || g < 200 || b < 200;
    const isRed = (r, g, b) => r > 120 && r - g > 40 && r - b > 40;
    const scan = (rect, match = dark) => {
      const area = transform.rectToScreen(rect);
      const [left, top] = [Math.floor(area.left), Math.floor(area.top)];
      const [w, h] = [Math.ceil(area.width), Math.ceil(area.height)];
      const { data } = ctx.getImageData(left, top, w, h);
      const hits = [];
      for (let i = 0; i < w * h; i += 1) {
        if (match(data[i * 4], data[i * 4 + 1], data[i * 4 + 2])) hits.push([i % w, Math.floor(i / w)]);
      }
      return { left, top, hits };
    };
    const around = ({ left, top, hits }) => {
      if (hits.length === 0) return null;
      const xs = hits.map(([x]) => x);
      const ys = hits.map(([, y]) => y);
      const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
      return {
        left: (left + x0) / scale, top: (top + y0) / scale, width: (x1 - x0) / scale, height: (y1 - y0) / scale,
      };
    };
    return {
      ink: (rect) => scan(rect).hits.length,
      red: (rect) => scan(rect, isRed).hits.length,
      box: (rect) => around(scan(rect)),
      redBox: (rect) => around(scan(rect, isRed)),
    };
  }));
