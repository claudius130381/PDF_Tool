// Umrechnung zwischen PDF-Punkten (Benutzerraum der Quellseite, y nach oben)
// und Bildschirm (CSS-Pixel, Ursprung oben links, y nach unten).

// u, v: Abstand von der linken bzw. oberen Kante der ungedrehten Box (w × h).
// Gedreht wird im Uhrzeigersinn; `back` ist jeweils die Umkehrung von `turn`.
const ROTATIONS = {
  0: { turn: (u, v) => [u, v], back: (a, b) => [a, b] },
  90: { turn: (u, v, w, h) => [h - v, u], back: (a, b, w, h) => [b, h - a] },
  180: { turn: (u, v, w, h) => [w - u, h - v], back: (a, b, w, h) => [w - a, h - b] },
  270: { turn: (u, v, w) => [v, w - u], back: (a, b, w) => [w - b, a] },
};

// userUnit (/UserUnit der Seite) wird nur durchgereicht: Gerechnet wird in Punkten.
export function makeTransform({ box: [x0, y0, x1, y1], rotation, scale, userUnit = 1 }) {
  const w = x1 - x0;
  const h = y1 - y0;
  const { turn, back } = ROTATIONS[rotation];
  const sideways = rotation === 90 || rotation === 270;

  const toScreen = ([x, y]) => turn(x - x0, y1 - y, w, h).map((value) => value * scale);

  const toPdf = ([sx, sy]) => {
    const [u, v] = back(sx / scale, sy / scale, w, h);
    return [x0 + u, y1 - v];
  };

  const rectToScreen = ([left, bottom, right, top]) => {
    const [ax, ay] = toScreen([left, bottom]);
    const [bx, by] = toScreen([right, top]);
    return {
      left: Math.min(ax, bx),
      top: Math.min(ay, by),
      width: Math.abs(bx - ax),
      height: Math.abs(by - ay),
    };
  };

  return {
    scale,
    rotation,
    userUnit,
    width: (sideways ? h : w) * scale,
    height: (sideways ? w : h) * scale,
    toScreen,
    toPdf,
    rectToScreen,
  };
}

// Grösstes Rechteck [x0, y0, x1, y1] mit dem Seitenverhältnis imgW : imgH,
// zentriert in box.
export function fitRect(imgW, imgH, [x0, y0, x1, y1]) {
  const scale = Math.min((x1 - x0) / imgW, (y1 - y0) / imgH);
  const [width, height] = [imgW * scale, imgH * scale];
  const [left, top] = [(x0 + x1 - width) / 2, (y0 + y1 - height) / 2];
  return [left, top, left + width, top + height];
}
