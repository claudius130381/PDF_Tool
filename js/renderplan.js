// Berechnet, wie gross die Zeichenflächen einer Seite sein dürfen (rein).
// Safari auf dem iPhone verweigert grosse Flächen, deshalb sind sie gedeckelt.

export const MAX_CANVAS_PIXELS = 5_000_000;
export const MAX_CANVAS_SIDE = 4096;

// Canvas-Pixel je CSS-Pixel für eine Fläche von w × h CSS-Pixeln.
function fit(w, h, dpr) {
  return Math.min(dpr, Math.sqrt(MAX_CANVAS_PIXELS / (w * h)), MAX_CANVAS_SIDE / w, MAX_CANVAS_SIDE / h);
}

function canvasFor(w, h, scale) {
  return { w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)), scale };
}

// Der Teil von view, der auf der Seite liegt, schärfer als die Basis gezeichnet.
// Ohne Gewinn (Basis schon so scharf, nichts sichtbar) gibt es null.
function detailFor(pageW, pageH, dpr, view, baseScale) {
  if (!view || baseScale >= dpr) return null;
  const x = Math.max(0, view.x);
  const y = Math.max(0, view.y);
  const w = Math.min(pageW, view.x + view.w) - x;
  const h = Math.min(pageH, view.y + view.h) - y;
  if (w <= 0 || h <= 0) return null;
  const scale = fit(w, h, dpr);
  return scale > baseScale ? { x, y, ...canvasFor(w, h, scale) } : null;
}

// pageW, pageH und view: CSS-Pixel beim aktuellen Zoom. Im Ergebnis sind w, h
// Canvas-Pixel, x, y CSS-Pixel auf der Seite und scale Canvas- je CSS-Pixel.
// Der Zoom steckt schon in pageW und pageH.
export function planRender({ pageW, pageH, dpr, view }) {
  const base = canvasFor(pageW, pageH, fit(pageW, pageH, dpr));
  return { base, detail: detailFor(pageW, pageH, dpr, view, base.scale) };
}
