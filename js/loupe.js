// Lupe: runder, vergrösserter Ausschnitt einer Seite mit Fadenkreuz. Sofort steht
// das vorhandene Seitenbild vergrössert da, danach ersetzt es die eigens
// gezeichnete, scharfe Ansicht (viewer.renderRegion).
import { svg } from './svg.js';

const SIZE = 132; // Durchmesser in CSS-Pixeln, wie .loupe in app.css
const ZOOM = 3; // gegenüber der Seite
const MIN_PER_POINT = 2; // CSS-Pixel je Punkt, auch wenn die Seite klein dasteht
const MARGIN = 8; // Abstand zum Fensterrand
const ABOVE = 80; // Finger: so weit liegt der untere Rand über dem Berührpunkt
const BESIDE = 48; // Finger am oberen Rand: Abstand zur Seite
const NEAR = 16; // Maus und Stift: Abstand zum Zeiger
const SPARE = 2; // das scharfe Bild ist so viel Mal grösser als die Lupe, damit es beim Zielen mitreicht

// Linke obere Ecke der Lupe im Fenster (width × height). Sie liegt nie über [x, y]
// und bleibt ganz im Fenster.
export function loupePlace([x, y], pointerType, width, height) {
  const within = (value, whole) => Math.min(Math.max(value, MARGIN), Math.max(MARGIN, whole - SIZE - MARGIN));
  const fits = (value, whole) => value >= MARGIN && value + SIZE <= whole - MARGIN;
  if (pointerType === 'touch') {
    // Über dem Finger; reicht der Platz nicht, links oder rechts daneben.
    if (y - ABOVE - SIZE >= MARGIN) return [within(x - SIZE / 2, width), y - ABOVE - SIZE];
    const top = within(y - SIZE / 2, height);
    const left = x - BESIDE - SIZE;
    const right = x + BESIDE;
    if (fits(left, width)) return [left, top];
    if (fits(right, width)) return [right, top];
    // Schmales Fenster: auf der Seite mit mehr Platz, an den Rand geklemmt.
    const side = x > width / 2 ? MARGIN : within(width, width);
    if (x <= side - MARGIN || x >= side + SIZE + MARGIN) return [side, top];
    return [within(x - SIZE / 2, width), within(y + BESIDE, height)]; // kein Platz daneben (unter 300 px): darunter
  }
  // Rechts unterhalb des Zeigers, am Rand gespiegelt.
  return [
    fits(x + NEAR, width) ? x + NEAR : x - NEAR - SIZE,
    fits(y + NEAR, height) ? y + NEAR : y - NEAR - SIZE,
  ];
}

// Fadenkreuz mit freier Mitte, dazu die Zeichen fürs Einrasten (eines davon zeigt app.css).
function marks() {
  const half = SIZE / 2;
  const line = (x1, y1, x2, y2) => svg('line', { x1, y1, x2, y2 });
  return svg('svg', { viewBox: `${-half} ${-half} ${SIZE} ${SIZE}`, 'aria-hidden': 'true' },
    svg('g', { class: 'loupe-cross' }, line(-half, 0, -5, 0), line(5, 0, half, 0), line(0, -half, 0, -5), line(0, 5, 0, half)),
    svg('rect', { class: 'loupe-end', x: -7, y: -7, width: 14, height: 14 }),
    svg('g', { class: 'loupe-crossing' }, line(-8, -8, 8, 8), line(-8, 8, 8, -8)));
}

// root: hier hängt die Lupe (fest im Fenster). viewer: siehe viewer.js.
// show(pageId, point, client, { pointerType, snap }): point ist der PDF-Punkt in der
// Mitte, client die Stelle des Fingers oder Zeigers im Fenster; snap 'end' | 'cross' | null.
export function createLoupe(root, viewer) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const el = doc.createElement('div');
  el.className = 'loupe';
  const canvas = doc.createElement('canvas');
  el.append(canvas, marks());
  const sharpCanvas = doc.createElement('canvas');
  let shown = null; // { pageId, point }
  let sharp = null; // was in sharpCanvas steht: { key, centre }
  let busy = false;
  let destroyed = false;

  // Das vorhandene Seitenbild, vergrössert. k: Pixel der Lupe je CSS-Pixel der Seite.
  function drawPreview(context, transform, [sx, sy], k, size) {
    const base = viewer.pageElement(shown.pageId)?.querySelector('canvas.base');
    if (!base || base.width === 0 || base.height === 0) return;
    const fx = base.width / transform.width;
    const fy = base.height / transform.height;
    const half = size / 2 / k;
    // Nur der Teil, der auf der Seite liegt.
    const x0 = Math.max(0, sx - half);
    const y0 = Math.max(0, sy - half);
    const x1 = Math.min(transform.width, sx + half);
    const y1 = Math.min(transform.height, sy + half);
    if (x1 <= x0 || y1 <= y0) return;
    context.imageSmoothingQuality = 'high';
    context.drawImage(base, x0 * fx, y0 * fy, (x1 - x0) * fx, (y1 - y0) * fy,
      (x0 - sx + half) * k, (y0 - sy + half) * k, (x1 - x0) * k, (y1 - y0) * k);
  }

  function draw() {
    const transform = viewer.transformFor(shown.pageId);
    if (!transform) return;
    const size = Math.round(SIZE * (win.devicePixelRatio || 1));
    if (canvas.width !== size) canvas.width = canvas.height = size;
    // Pixel der Lupe je Punkt und je CSS-Pixel der Seite.
    const perPoint = Math.max(ZOOM * transform.scale, MIN_PER_POINT) * (size / SIZE);
    const k = perPoint / transform.scale;
    const [sx, sy] = transform.toScreen(shown.point);
    const centre = [sx * k, sy * k];
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, size, size);
    drawPreview(context, transform, [sx, sy], k, size);
    // Das scharfe Bild, verschoben um den Weg seit seiner Zeichnung.
    const key = [shown.pageId, perPoint, transform.rotation, size].join('|');
    const current = sharp?.key === key;
    const dx = current ? Math.round(sharp.centre[0] - centre[0]) : 0;
    const dy = current ? Math.round(sharp.centre[1] - centre[1]) : 0;
    const reach = (sharpCanvas.width - size) / 2;
    if (current) context.drawImage(sharpCanvas, dx - reach, dy - reach);
    // Scharf heisst: das scharfe Bild deckt die ganze Lupe.
    canvas.dataset.sharp = String(current && Math.abs(dx) <= reach && Math.abs(dy) <= reach);
    if (!current || dx !== 0 || dy !== 0) refine(key, centre, perPoint, size);
  }

  // Immer nur ein Auftrag: Der nächste beginnt, wenn dieser fertig ist, dann für die neuste Stelle.
  async function refine(key, centre, perPoint, size) {
    if (busy) return;
    busy = true;
    if (sharpCanvas.width !== size * SPARE) {
      sharpCanvas.width = sharpCanvas.height = size * SPARE;
      sharp = null;
    }
    const drawn = await viewer.renderRegion(shown.pageId, shown.point, sharpCanvas, perPoint).catch(() => false);
    busy = false;
    if (destroyed || !drawn) return; // nach einem Fehler erst beim nächsten show wieder
    sharp = { key, centre };
    if (shown) draw();
  }

  return {
    show(pageId, point, client, { pointerType = 'mouse', snap = null } = {}) {
      if (destroyed) return;
      const page = doc.documentElement;
      const [left, top] = loupePlace(client, pointerType, page.clientWidth, page.clientHeight);
      el.style.transform = `translate(${left}px, ${top}px)`;
      el.dataset.snap = snap ?? '';
      if (el.parentNode !== root) root.append(el);
      shown = { pageId, point };
      draw();
    },

    hide() {
      shown = null;
      el.remove();
    },

    destroy() {
      destroyed = true;
      shown = null;
      sharp = null;
      el.remove();
      canvas.width = canvas.height = 0;
      sharpCanvas.width = sharpCanvas.height = 0;
    },
  };
}
