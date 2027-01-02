// Linie, Pfeil, Rechteck, Oval und Freihand: vom Start zum Ende ziehen.
import { planFactor } from '../cloudpath.js';
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { svgPath } from '../ink.js';
import { arrowHead } from '../export/elements.js';

const FINGER = 44; // px, so breit ist die Trefferfläche entlang der Form
const MOVED = { mouse: 4, touch: 8, pen: 4 }; // px, darunter ist es ein Antippen
const FLAT = 2; // px, schmaler ist kein Rechteck und kein Oval
const TOLERANCE = 0.5; // pt, Vereinfachen des Freihandstrichs
const CORNER = 3; // pt, so weit reicht das Runden einer Ecke

// --- Freihand ---

// Abstand des Punkts von der Strecke a–b.
function offSegment([x, y], [ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

// Douglas-Peucker: nur die Punkte, ohne die der Zug um mehr als tolerance abwiche.
export function simplifyPoints(points, tolerance = 0.5) {
  if (points.length < 3) return points.slice();
  const keep = new Set([0, points.length - 1]);
  const open = [[0, points.length - 1]]; // ohne Rekursion: Striche sind lang
  while (open.length > 0) {
    const [from, to] = open.pop();
    let far = tolerance;
    let at = null;
    for (let i = from + 1; i < to; i += 1) {
      const off = offSegment(points[i], points[from], points[to]);
      if (off > far) [far, at] = [off, i];
    }
    if (at === null) continue;
    keep.add(at);
    open.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

// Das Glätten (ink.js) nimmt die Punkte als Steuerpunkte. Nach dem Vereinfachen
// liegen sie weit auseinander, Ecken würden weit abgeschnitten: Stützpunkte
// kurz vor und nach jeder Ecke halten die Geraden gerade.
function holdCorners(points) {
  return points.flatMap((point, i) => {
    if (i === 0) return [point];
    const [ax, ay] = points[i - 1];
    const [bx, by] = point;
    const length = Math.hypot(bx - ax, by - ay);
    if (length <= 2 * CORNER) return [point];
    const along = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t];
    return [along(CORNER / length), along(1 - CORNER / length), point];
  });
}

// --- Zeichner ---

// Rahmen, sichtbare Form und darüber der breite durchsichtige Rand zum Treffen.
// make(attributes) liefert die Form; innen bleibt sie leer.
function drawShape(el, transform, [left, top, width, height], make, { cap = 'round' } = {}) {
  const stroke = el.width * transform.scale;
  const style = { fill: 'none', 'stroke-linecap': cap, 'stroke-linejoin': cap === 'round' ? 'round' : 'miter' };
  return svg('g', {},
    svg('rect', { class: 'bounds', x: left, y: top, width, height }),
    make({ ...style, stroke: cssColor(el.color), 'stroke-width': stroke }),
    make({ ...style, class: 'halo', stroke: 'transparent', 'stroke-width': Math.max(FINGER, stroke) }));
}

const boxOf = (points) => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
};

function drawLine(el, transform) {
  const path = (points) => `M ${points.map((point) => transform.toScreen(point).join(' ')).join(' L ')}`;
  const ends = [[el.x1, el.y1], [el.x2, el.y2]];
  const d = el.arrow ? `${path(ends)} ${path(arrowHead(el))}` : path(ends);
  return drawShape(el, transform, boxOf(ends.map((p) => transform.toScreen(p))), (attrs) => svg('path', { d, ...attrs }));
}

function drawRect(el, transform) {
  const { left: x, top: y, width, height } = transform.rectToScreen(el.rect);
  return drawShape(el, transform, [x, y, width, height],
    (attrs) => svg('rect', { x, y, width, height, ...attrs }), { cap: 'butt' });
}

function drawEllipse(el, transform) {
  const { left, top, width, height } = transform.rectToScreen(el.rect);
  return drawShape(el, transform, [left, top, width, height], (attrs) => svg('ellipse', {
    cx: left + width / 2, cy: top + height / 2, rx: width / 2, ry: height / 2, ...attrs,
  }));
}

// Gleich geglättet wie im Export.
function drawInk(el, transform) {
  const points = el.points.map((point) => transform.toScreen(point));
  const d = svgPath(points);
  return drawShape(el, transform, boxOf(points), (attrs) => svg('path', { d, ...attrs }));
}

const DRAWERS = { line: drawLine, rect: drawRect, ellipse: drawEllipse, ink: drawInk };

// Linien und Pfeile werden an ihren Enden gegriffen.
const ENDS = {
  of: (el) => [[el.x1, el.y1], [el.x2, el.y2]],
  move: (el, index, [x, y]) => (index === 0 ? { x1: x, y1: y } : { x2: x, y2: y }),
};

// --- Werkzeuge ---

// Umschalt: Linien in 45°-Schritten, Rechteck und Oval gleichseitig.
function constrain(type, [x0, y0], [x, y]) {
  const [dx, dy] = [x - x0, y - y0];
  if (type === 'line') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const length = Math.hypot(dx, dy);
    return [x0 + length * Math.cos(angle), y0 + length * Math.sin(angle)];
  }
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return [x0 + (dx < 0 ? -side : side), y0 + (dy < 0 ? -side : side)];
}

// Das Element ohne id zu einer Geste { points, to }.
function geometryOf(tool, { points, from, to }) {
  if (tool === 'ink') return { type: 'ink', points };
  const [[x1, y1], [x2, y2]] = [from, to];
  if (tool === 'line' || tool === 'arrow') return { type: 'line', x1, y1, x2, y2, arrow: tool === 'arrow' };
  return { type: tool, rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)] };
}

// Liefert je Werkzeug { options, setOption }.
export function createShapeTools({ viewer, store, overlay }) {
  for (const [type, draw] of Object.entries(DRAWERS)) {
    overlay.registerDrawer(type, draw, { hollow: true, handles: type === 'line' ? ENDS : null });
  }
  let gesture = null;

  const dropPreview = () => gesture?.preview?.remove();

  const elementOf = (drag, geometry) => ({ id: newId('el'), pageId: drag.pageId, ...geometry, ...drag.style });

  function preview() {
    dropPreview();
    const layer = viewer.pageElement(gesture.pageId)?.querySelector('svg.overlay');
    if (!layer || !gesture.dragged) return;
    const geometry = geometryOf(gesture.tool, gesture);
    gesture.preview = svg('g', { class: 'shape-preview' },
      DRAWERS[geometry.type](elementOf(gesture, geometry), viewer.transformFor(gesture.pageId)));
    layer.append(gesture.preview);
  }

  function follow(pt, event) {
    const transform = viewer.transformFor(gesture.pageId);
    // Auf der Seite bleiben: ausserhalb wäre nichts zu sehen.
    const clamp = (value, size) => Math.max(0, Math.min(value, size));
    const [sx, sy] = transform.toScreen(pt);
    let to = transform.toPdf([clamp(sx, transform.width), clamp(sy, transform.height)]);
    const [ax, ay] = transform.toScreen(gesture.from);
    if (!gesture.dragged && Math.hypot(sx - ax, sy - ay) >= gesture.moved) {
      gesture.dragged = true;
      overlay.select(null);
    }
    if (gesture.tool === 'ink') gesture.points.push(to);
    else if (event.shiftKey) to = constrain(geometryOf(gesture.tool, { ...gesture, to }).type, gesture.from, to);
    gesture.to = to;
  }

  // Wer wieder am Anfang loslässt, hat nichts gezogen.
  function worthKeeping({ tool, from, to, moved, dragged, pageId }) {
    if (!dragged) return false;
    if (tool === 'ink') return true;
    const transform = viewer.transformFor(pageId);
    const [a, b] = [transform.toScreen(from), transform.toScreen(to)];
    const [dx, dy] = [Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])];
    return tool === 'rect' || tool === 'ellipse' ? Math.min(dx, dy) >= FLAT : Math.hypot(dx, dy) >= moved;
  }

  function tool(name) {
    const options = { color: [0, 0, 0], width: 2 };
    overlay.registerTool(name, {
      cursor: 'crosshair',
      onDown(pt, pageId, event, id) {
        gesture = {
          tool: name,
          pageId,
          id,
          from: pt,
          to: pt,
          points: [pt],
          // Die Strichstärke wächst auf grossen Plänen mit.
          style: { ...options, width: options.width * planFactor(viewer.transformFor(pageId).scale) },
          moved: MOVED[event.pointerType] ?? MOVED.mouse,
          dragged: false,
        };
      },
      onMove(pt, event) {
        follow(pt, event);
        preview();
      },
      onUp(pt, event) {
        follow(pt, event);
        dropPreview();
        const drag = gesture;
        gesture = null;
        if (!drag.dragged) overlay.select(drag.id);
        if (!worthKeeping(drag) || !viewer.transformFor(drag.pageId)) return;
        if (drag.tool === 'ink') drag.points = holdCorners(simplifyPoints(drag.points, TOLERANCE));
        store.dispatch({ type: 'addElement', element: elementOf(drag, geometryOf(drag.tool, drag)) });
      },
      onCancel() {
        dropPreview();
        gesture = null;
      },
    });
    return { options, setOption(key, value) { options[key] = value; } };
  }

  return Object.fromEntries(['line', 'arrow', 'rect', 'ellipse', 'ink'].map((name) => [name, tool(name)]));
}
