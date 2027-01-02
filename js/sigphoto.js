// Unterschrift aus einem Foto: das Papier wird durchsichtig, die Tinte bleibt.
// Gerechnet wird auf Graustufen (0 dunkel bis 255 hell), eine Zahl je Bildpunkt.

export const STRENGTH = 50; // Vorgabe des Reglers, 0 bis 100
const TILES = 24; // so viele Kacheln auf der längeren Seite
const PAPER = 0.8; // Anteil der Punkte einer Kachel, die dunkler sind als «das Papier»
const SOLID = 96; // ab dieser Deckkraft (von 255) zählt ein Punkt zur Unterschrift
const MARGIN = 0.03; // Rand um die Unterschrift, Anteil ihrer längeren Seite
const FEW = 0.0005; // weniger Tinte als dieser Anteil des Fotos ist keine Unterschrift

// Helligkeit des Papiers je Kachel. Ein Schatten oder schräges Licht zählt so
// nicht als Tinte: verglichen wird jeder Punkt mit dem Papier in seiner Nähe.
function paperOf(gray, width, height) {
  const tile = Math.max(8, Math.round(Math.max(width, height) / TILES));
  const [cols, rows] = [Math.ceil(width / tile), Math.ceil(height / tile)];
  const levels = new Float32Array(cols * rows);
  const counts = new Uint32Array(256);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      counts.fill(0);
      const [x1, y1] = [Math.min(width, (col + 1) * tile), Math.min(height, (row + 1) * tile)];
      let total = 0;
      for (let y = row * tile; y < y1; y += 1) {
        for (let x = col * tile; x < x1; x += 1) {
          counts[gray[y * width + x]] += 1;
          total += 1;
        }
      }
      let level = 0;
      for (let seen = 0; level < 255; level += 1) {
        seen += counts[level];
        if (seen >= total * PAPER) break;
      }
      levels[row * cols + col] = level;
    }
  }
  // Zwischen den Mitten der Kacheln gleitend.
  return (x, y) => {
    const [u, v] = [x / tile - 0.5, y / tile - 0.5];
    const [c0, r0] = [Math.max(0, Math.min(cols - 1, Math.floor(u))), Math.max(0, Math.min(rows - 1, Math.floor(v)))];
    const [c1, r1] = [Math.min(cols - 1, c0 + 1), Math.min(rows - 1, r0 + 1)];
    const [fu, fv] = [Math.max(0, Math.min(1, u - c0)), Math.max(0, Math.min(1, v - r0))];
    const top = levels[r0 * cols + c0] * (1 - fu) + levels[r0 * cols + c1] * fu;
    const bottom = levels[r1 * cols + c0] * (1 - fu) + levels[r1 * cols + c1] * fu;
    return top * (1 - fv) + bottom * fv;
  };
}

// Deckkraft je Bildpunkt (0 durchsichtig bis 255). strength 0 bis 100: je höher,
// desto mehr gilt als Tinte (heller Stift), je tiefer, desto mehr als Papier.
export function inkAlpha(gray, width, height, strength = STRENGTH) {
  const paper = paperOf(gray, width, height);
  const from = Math.max(10, 80 - 0.8 * strength); // so viel dunkler als das Papier beginnt Tinte
  const ramp = 0.5 * from + 8; // weicher Übergang, damit die Ränder nicht ausfransen
  const alpha = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      alpha[i] = ((paper(x, y) - gray[i] - from) / ramp) * 255;
    }
  }
  return alpha;
}

// Das Rechteck um die Unterschrift { x, y, w, h } samt etwas Rand, oder null,
// wenn kaum etwas übrig bleibt.
export function inkBox(alpha, width, height) {
  let [x0, y0, x1, y1, count] = [width, height, -1, -1, 0];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (alpha[y * width + x] < SOLID) continue;
      count += 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (count < width * height * FEW || x1 - x0 < 8 || y1 - y0 < 4) return null;
  const margin = Math.ceil(Math.max(x1 - x0, y1 - y0) * MARGIN);
  const [x, y] = [Math.max(0, x0 - margin), Math.max(0, y0 - margin)];
  return { x, y, w: Math.min(width, x1 + margin + 1) - x, h: Math.min(height, y1 + margin + 1) - y };
}

// Zeichnet den Ausschnitt box in der Farbe color ([r, g, b], je 0 bis 1) auf canvas.
export function paintInk(canvas, alpha, width, box, color) {
  canvas.width = box.w;
  canvas.height = box.h;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(box.w, box.h);
  const [r, g, b] = color.map((value) => Math.round(value * 255));
  for (let y = 0; y < box.h; y += 1) {
    for (let x = 0; x < box.w; x += 1) {
      const at = (y * box.w + x) * 4;
      image.data[at] = r;
      image.data[at + 1] = g;
      image.data[at + 2] = b;
      image.data[at + 3] = alpha[(box.y + y) * width + box.x + x];
    }
  }
  ctx.putImageData(image, 0, 0);
}

// Der Ausschnitt als PNG mit durchsichtigem Grund.
export async function inkPng(alpha, width, box, color) {
  const canvas = document.createElement('canvas');
  paintInk(canvas, alpha, width, box, color);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  canvas.width = 0;
  if (!blob) throw new Error('Canvas liefert keine Daten');
  return new Uint8Array(await blob.arrayBuffer());
}
