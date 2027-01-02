// Änderungswolke: Rechteck aufziehen, dann beschriften. Wolke und Beschriftung
// sind ein Element; die Beschriftung lässt sich für sich verschieben.
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import {
  cloudSvgPath, cloudBounds, cloudDistance, cloudSizes, BUMP, STROKE,
} from '../cloudpath.js';
import { movedLabel, heldOnPage, labelSpot, relabel, arrowGap } from '../cloudlabel.js';
import { LINE_HEIGHT, BASELINE } from '../export/pdfops.js';
import { labelElement, leaderOf, arrowHead } from '../export/elements.js';
import { drawText } from './text.js';
import { placeField } from '../turn.js';

const FINGER = 44; // px, Trefferfläche entlang des Rands und der Beschriftung
const MOVED = { mouse: 4, touch: 8, pen: 4 }; // px, darunter ist es ein Antippen
const MIN_SIZE = 20; // pt, kleiner ist keine Wolke
const MIN_FIELD_WIDTH = 140; // px
const DOUBLE_TAP_MS = 400;
const MIN_FONT_PX = 16; // darunter zoomt Safari beim Tippen in die Seite
const FIELD_MARGIN = 4; // px, damit der Rand des Eingabefelds auf der Seite sichtbar bleibt
const FIELD_BASELINE = 0.87; // Grundlinie im Eingabefeld, vom Browser gegeben

const clamp = (value, max) => Math.max(0, Math.min(value, max));

// --- Zeichner ---

// Der sichtbare Rand; darüber liegt beim fertigen Element der Rand zum Treffen.
function outline(el, transform) {
  return svg('path', {
    d: cloudSvgPath(el.rect, el.bump ?? BUMP, transform), fill: 'none', stroke: cssColor(el.color),
    'stroke-width': (el.width ?? STROKE) * transform.scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  });
}

// Wie freier Text, mit einem Rand für den Finger.
function drawLabel(el, transform) {
  const node = drawText(labelElement(el), transform);
  node.classList.add('cloud-label');
  const [x, y, width, height] = ['x', 'y', 'width', 'height']
    .map((key) => Number(node.querySelector('.hit').getAttribute(key)));
  const [w, h] = [Math.max(width, FINGER), Math.max(height, FINGER)];
  node.prepend(svg('rect', { class: 'pad', x: x - (w - width) / 2, y: y - (h - height) / 2, width: w, height: h }));
  // Mit Pfeil: Rahmen um das Textfeld und ein Pfeil auf die Wolke, wie im Export.
  const leader = leaderOf(el, el.rotation ?? transform.rotation);
  if (leader) {
    const look = {
      class: 'cloud-leader', fill: 'none', stroke: cssColor(el.color), 'stroke-width': (el.width ?? STROKE) * transform.scale,
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'pointer-events': 'none',
    };
    const box = transform.rectToScreen(leader.frame);
    node.append(svg('rect', { ...look, x: box.left, y: box.top, width: box.width, height: box.height }));
    if (leader.line) {
      const { x1, y1, x2, y2 } = leader.line;
      const path = (points) => points.map((point, i) => `${i ? 'L' : 'M'}${transform.toScreen(point).join(' ')}`).join(' ');
      const head = arrowHead({ ...leader.line, width: el.width ?? STROKE });
      node.append(svg('path', { ...look, d: `${path([[x1, y1], [x2, y2]])} ${path(head)}` }));
    }
  }
  return node;
}

function drawCloud(el, transform) {
  const { bump = BUMP, width: stroke = STROKE } = el;
  const label = el.label.text ? drawLabel(el, transform) : null;
  const cloud = transform.rectToScreen(cloudBounds(el.rect, bump, stroke));
  let [left, top] = [cloud.left, cloud.top];
  let [right, bottom] = [left + cloud.width, top + cloud.height];
  if (label) {
    // Der Text und, mit Pfeil, sein Rahmen.
    for (const part of label.querySelectorAll('.bounds, rect.cloud-leader')) {
      const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => Number(part.getAttribute(key)));
      [left, top, right, bottom] = [Math.min(left, x), Math.min(top, y), Math.max(right, x + width), Math.max(bottom, y + height)];
    }
  }
  const halo = outline(el, transform);
  halo.setAttribute('class', 'halo frames'); // umrahmt wie Rechteck und Oval, siehe hit.js
  halo.setAttribute('stroke', 'transparent');
  halo.setAttribute('stroke-width', Math.max(FINGER, stroke * transform.scale));
  halo.strokeDistance = (point) => cloudDistance(el.rect, bump, transform.toPdf(point)) * transform.scale;
  return svg('g', {},
    svg('rect', { class: 'bounds', x: left, y: top, width: right - left, height: bottom - top }),
    outline(el, transform),
    halo,
    ...(label ? [label] : []));
}

// Zieht ein Druck nur die Beschriftung? Auf ihrem Text immer, in ihrem Rand für
// den Finger nur, wenn dort nicht auch der Wolkenrand liegt.
function labelPart(el, group, { clientX, clientY }, transform) {
  const node = group.querySelector('.cloud-label');
  if (!node) return null;
  const under = document.elementsFromPoint(clientX, clientY).filter((hit) => group.contains(hit));
  const onText = under.some((hit) => node.contains(hit) && !hit.matches('.pad'));
  const onPad = under.some((hit) => node.contains(hit)) && !under.some((hit) => hit.matches('.halo'));
  if (!onText && !onPad) return null;
  return {
    node,
    box: node.querySelector('.hit').getBBox(),
    patch(map) {
      const [x, y] = map([el.label.x, el.label.y]);
      return { label: heldOnPage(transform, { ...el.label, x, y }) };
    },
  };
}

// Griffe an zwei gegenüberliegenden Ecken. Die Beschriftung behält ihren Abstand
// zu den Kanten, die ihr am nächsten sind.
const CORNERS = {
  of: ({ rect: [x0, y0, x1, y1] }) => [[x0, y1], [x1, y0]],
  move(el, index, [px, py]) {
    const [x0, y0, x1, y1] = el.rect;
    const rect = index === 0
      ? [Math.min(px, x1 - MIN_SIZE), y0, x1, Math.max(py, y0 + MIN_SIZE)]
      : [x0, Math.min(py, y1 - MIN_SIZE), Math.max(px, x0 + MIN_SIZE), y1];
    const shift = (at, low, high) => (at > (el.rect[low] + el.rect[high]) / 2
      ? rect[high] - el.rect[high] : rect[low] - el.rect[low]);
    const { label } = el;
    return { rect, label: { ...label, x: label.x + shift(label.x, 0, 2), y: label.y + shift(label.y, 1, 3) } };
  },
};

// --- Werkzeug ---

// Liefert { options, setOption, commit, destroy }.
export function createCloudTool({ viewer, store, overlay }) {
  // label: neue Wolken gleich beschriften (true), nicht (false) oder mit Pfeil und Textfeld ('arrow')
  const options = { color: [0.85, 0, 0], width: 1, label: true };
  let editor = null; // { id, pageId, key, field }
  // Nur verschoben: die Beschriftung darf dabei nicht von der Seite rutschen.
  // Gerechnet wird, wie die Wolke gelesen wird (turn.js).
  const viewOf = (el) => viewer.transformFor(el.pageId, el.rotation);
  const moved = (el, patch) => ({ ...patch, label: movedLabel(viewOf(el), el, patch.rect, patch.label) });
  const part = (el, group, event) => labelPart(el, group, event, viewOf(el));
  let gesture = null;
  let toolTap = null; // letztes Antippen mit diesem Werkzeug: { id, time }

  // Beim Vergrössern sucht eine von selbst gesetzte Beschriftung ihren Platz neu.
  const corners = {
    of: CORNERS.of,
    move(el, index, point) {
      const patch = CORNERS.move(el, index, point);
      if (el.label.text) {
        patch.label = relabel(viewOf(el), el, patch.rect, el.label.text, patch.label);
      }
      return patch;
    },
  };

  const elementById = (id) => store.get().elements.find((el) => el.id === id);
  const layerOf = (pageId) => viewer.pageElement(pageId)?.querySelector('svg.overlay') ?? null;

  // Solange das Feld offen ist, zeigt die Ebene die Beschriftung nicht.
  function hideLabel(pageId, id, hidden) {
    const group = [...(layerOf(pageId)?.children ?? [])].find((g) => g.dataset.id === id);
    group?.classList.toggle('editing', hidden);
  }

  function place() {
    const { id, pageId, field } = editor;
    const el = elementById(id);
    const current = viewer.transformFor(pageId);
    if (!el || !current) return;
    const transform = viewOf(el);
    hideLabel(pageId, id, true);
    const { label } = el;
    const at = relabel(transform, el, el.rect, field.value);
    const [x, y] = transform.toScreen([at.x, at.y]);
    const size = label.size * transform.scale;
    const enlarge = Math.max(1, MIN_FONT_PX / size);
    // Mit dem Text breiter, bis er wie im Ergebnis umbricht.
    const written = (at.w + label.size) * transform.scale * enlarge;
    const width = Math.min(Math.max(written, MIN_FIELD_WIDTH), transform.width - 2 * FIELD_MARGIN);
    Object.assign(field.style, {
      width: `${width}px`,
      fontSize: `${size * enlarge}px`,
      lineHeight: LINE_HEIGHT,
      color: cssColor(el.color),
      height: '0',
    });
    const height = field.scrollHeight;
    field.style.height = `${height}px`;
    // Links neben der Wolke wächst das Feld von ihr weg.
    const leftward = x < transform.rectToScreen(el.rect).left;
    const left = leftward ? x + at.w * transform.scale - width : x;
    placeField(field, transform, current, clamp(left, transform.width - FIELD_MARGIN - width),
      clamp(y + (BASELINE - FIELD_BASELINE) * size, transform.height - height));
  }

  // key: fasst, was bei offenem Feld geschieht, zu einem Schritt zusammen, bei
  // einer neuen Wolke samt dem Zeichnen.
  function open(el, key = `cloud-edit:${newId('edit')}`) {
    commit();
    const field = document.createElement('textarea');
    field.className = 'text-editor cloud-editor';
    field.rows = 1;
    field.value = elementById(el.id).label.text;
    field.placeholder = 'Beschriftung';
    field.setAttribute('aria-label', 'Beschriftung');
    field.addEventListener('input', place);
    field.addEventListener('blur', commit);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      commit();
    });
    editor = { id: el.id, pageId: el.pageId, key, field };
    overlay.select(null);
    viewer.pageElement(el.pageId).append(field);
    place();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  function commit() {
    if (!editor) return;
    const { id, pageId, key, field } = editor;
    editor = null; // zuerst: remove() löst blur aus
    const text = field.value.trimEnd();
    field.remove();
    hideLabel(pageId, id, false);
    const el = elementById(id);
    if (!el || !viewer.transformFor(pageId) || el.label.text === text) return;
    const label = relabel(viewOf(el), el, el.rect, text);
    store.dispatch({ type: 'updateElement', id, patch: { label }, coalesceKey: key });
  }

  overlay.registerDrawer('cloud', drawCloud, {
    hollow: true,
    handles: corners,
    part,
    moved,
    onDoubleTap: (el) => open(el),
    // Nach dem Antippen mit dem Werkzeug ist die Wolke gewählt; der zweite Tipp
    // geht an sie selbst.
    onTap(el) {
      if (toolTap?.id === el.id && performance.now() - toolTap.time < DOUBLE_TAP_MS) open(el);
      toolTap = null;
    },
  });

  const dropPreview = () => gesture?.preview?.remove();

  const rectOf = ({ from: [ax, ay], to: [bx, by] }) => (
    [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]);

  function follow(pt) {
    const transform = viewer.transformFor(gesture.pageId);
    const [sx, sy] = transform.toScreen(pt);
    const [ax, ay] = transform.toScreen(gesture.from);
    if (!gesture.dragged && Math.hypot(sx - ax, sy - ay) >= gesture.moved) {
      gesture.dragged = true;
      overlay.select(null);
    }
    // Auf der Seite bleiben: ausserhalb wäre nichts zu sehen.
    gesture.to = transform.toPdf([clamp(sx, transform.width), clamp(sy, transform.height)]);
  }

  function preview() {
    dropPreview();
    const layer = layerOf(gesture.pageId);
    if (!layer || !gesture.dragged) return;
    const shape = outline({ ...gesture.style, rect: rectOf(gesture) }, viewer.transformFor(gesture.pageId));
    gesture.preview = svg('g', { class: 'shape-preview' }, shape);
    layer.append(gesture.preview);
  }

  function add(drag) {
    const rect = rectOf(drag);
    const transform = viewer.transformFor(drag.pageId);
    if (!transform || rect[2] - rect[0] < MIN_SIZE || rect[3] - rect[1] < MIN_SIZE) return;
    const { size, style } = drag;
    // label.arrow: Textfeld mit Rahmen und Pfeil auf die Wolke, etwas abgesetzt.
    const arrow = options.label === 'arrow' ? { arrow: true } : {};
    const label = { ...labelSpot(transform, rect, style.bump, size, '', arrowGap(arrow, size)), text: '', size, ...arrow };
    const { rotation } = transform;
    const el = { id: newId('el'), pageId: drag.pageId, type: 'cloud', rect, ...style, label, rotation };
    const key = `cloud:${el.id}`;
    store.dispatch({ type: 'addElement', element: el, coalesceKey: key });
    // Ohne Beschriftung bleibt die Wolke gewählt; ein Doppeltipp beschriftet sie später.
    if (options.label) open(el, key);
    else overlay.select(el.id);
  }

  overlay.registerTool('cloud', {
    cursor: 'crosshair',
    onDown(pt, pageId, event, id) {
      // Die Grössen richten sich nach dem Zoom beim Zeichnen und bleiben dann.
      const { bump, width, size } = cloudSizes(viewer.transformFor(pageId).scale);
      gesture = {
        pageId, id, from: pt, to: pt, size,
        // weight: die Wahl „dünn“ oder „dick“, ein Vielfaches der Strichstärke.
        style: { color: options.color, bump, width: width * options.width, weight: options.width },
        moved: MOVED[event.pointerType] ?? MOVED.mouse, dragged: false,
      };
    },
    onMove(pt) {
      follow(pt);
      preview();
    },
    onUp(pt) {
      follow(pt);
      dropPreview();
      const drag = gesture;
      gesture = null;
      if (drag.dragged) {
        add(drag);
        return;
      }
      overlay.select(drag.id);
      toolTap = { id: drag.id, time: performance.now() };
    },
    onCancel() {
      dropPreview();
      gesture = null;
    },
  });

  const stopScale = viewer.onScaleChange(() => { if (editor) place(); });

  // Auf Touch nimmt ein Tipp auf einen Knopf dem Feld den Fokus nicht.
  const listening = new AbortController();
  document.addEventListener('pointerdown', (event) => {
    if (editor && event.target !== editor.field && !event.target.closest('.tool-options')) commit();
  }, { capture: true, signal: listening.signal });

  return {
    options,
    // Gilt auch für die Wolke, die gerade beschriftet wird.
    setOption(key, value) {
      options[key] = value;
      const el = editor && elementById(editor.id);
      if (!el || key === 'label') return;
      const patch = key === 'width'
        ? { width: (el.width ?? STROKE) * (value / (el.weight ?? 1)), weight: value }
        : { [key]: value };
      store.dispatch({ type: 'updateElement', id: el.id, patch, coalesceKey: editor.key });
      place();
    },
    commit,
    destroy() {
      commit();
      listening.abort();
      stopScale();
    },
  };
}
