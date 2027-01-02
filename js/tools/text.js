// Freier Text, „Heute“ sowie Häkchen und Kreuz.
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { layoutText, charWidth, LINE_HEIGHT, BASELINE } from '../export/pdfops.js';
import { markStrokes, markWidth } from '../export/elements.js';
import { planFactor } from '../cloudpath.js';
import { turnOf, turnBox, turnAttribute, placeField } from '../turn.js';

const TEXT_WIDTH = 200; // pt, neuer Text
const MIN_TEXT_WIDTH = 60; // pt, so viel Platz bleibt rechts vom Tipp mindestens
const MIN_FONT_PX = 16; // darunter zoomt Safari beim Tippen in die Seite
const FIELD_MARGIN = 4; // px, damit der Rand des Eingabefelds auf der Seite sichtbar bleibt
const FIELD_BASELINE = 0.87; // Grundlinie im Eingabefeld, wie BASELINE, vom Browser gegeben
const MARK_SIZE = 14; // pt
const NEAR = 10; // px, so weit neben vorhandenem Text öffnet ein Tipp ihn noch

// Im Format TT.MM.JJJJ.
export function todayString(date = new Date()) {
  const two = (value) => String(value).padStart(2, '0');
  return `${two(date.getDate())}.${two(date.getMonth() + 1)}.${date.getFullYear()}`;
}

// Im Format HH:MM, 24 Stunden.
export function timeString(date = new Date()) {
  const two = (value) => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

// --- Zeichner ---

// Umbruch und Grundlinie wie im Export, siehe Renderer „text“.
export function drawText(el, transform) {
  const { scale } = transform;
  const [x, y] = transform.toScreen([el.x, el.y]);
  const size = el.size * scale;
  const lines = layoutText(el.text, el.size, el.w);
  const height = lines.length * size * LINE_HEIGHT;
  const written = Math.max(...lines.map((line) => line.width)) * scale;
  const turn = turnOf(el, transform);
  const area = (width) => {
    const box = turnBox({ left: x, top: y, width, height }, turn, [x, y]);
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  };
  // Jedes Zeichen steht, wo es die Datei hinsetzt. Ist eines in der Schrift des
  // Geräts breiter oder schmaler (€), verschiebt es so die übrigen nicht.
  const texts = lines.map((line, i) => {
    const starts = [];
    let at = x;
    for (const char of line.text) {
      // Ein Wert je UTF-16-Einheit; der zweite eines Paars zählt nicht.
      for (let unit = 0; unit < char.length; unit += 1) starts.push(Math.round(at * 100) / 100);
      at += charWidth(char) * size;
    }
    const text = svg('text', {
      x: starts.length > 0 ? starts.join(' ') : x,
      y: y + (i * LINE_HEIGHT + BASELINE) * size,
      'font-size': size,
      fill: cssColor(el.color),
    });
    text.textContent = line.text;
    return text;
  });
  return svg('g', { class: 'free-text' },
    svg('rect', { class: 'bounds', ...area(el.w * scale) }),
    // Antippen lässt sich nur, wo auch Text steht, nicht die leere Breite.
    svg('rect', { class: 'hit', ...area(written) }),
    ...(turn ? [svg('g', { transform: turnAttribute(turn, [x, y]) }, ...texts)] : texts));
}

export function drawMark(el, transform) {
  const { scale } = transform;
  const [x, y] = transform.toScreen([el.x, el.y]);
  const size = el.size * scale;
  const turn = turnOf(el, transform);
  const box = turnBox({ left: x, top: y, width: size, height: size }, turn, [x, y]);
  const strokes = markStrokes(el).map((stroke) => svg('polyline', {
    points: stroke.map(([u, v]) => `${x + u * scale},${y + v * scale}`).join(' '),
    fill: 'none',
    stroke: cssColor(el.color),
    'stroke-width': markWidth(el) * scale,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  }));
  return svg('g', {},
    svg('rect', { class: 'bounds', x: box.left, y: box.top, width: box.width, height: box.height }),
    ...(turn ? [svg('g', { transform: turnAttribute(turn, [x, y]) }, ...strokes)] : strokes));
}

// --- Textwerkzeug ---

// onEditing(options) beim Öffnen des Eingabefelds mit Grösse und Farbe des
// Texts, onEditing(null) beim Schliessen.
//
// Ins Modell geschrieben wird erst beim Verlassen des Felds, in einem Schritt.
export function createTextTool({ viewer, store, overlay, onEditing }) {
  const options = { size: 12, color: [0, 0, 0] };
  let editor = null; // { el, isNew, field }
  let pressed = null;

  function place() {
    const { el, field } = editor;
    const transform = viewer.transformFor(el.pageId);
    if (!transform) return;
    const view = viewer.transformFor(el.pageId, el.rotation);
    const [x, y] = view.toScreen([el.x, el.y]);
    const size = el.size * view.scale;
    // Kleine Schrift wird zum Schreiben vergrössert, der Umbruch bleibt gleich.
    const enlarge = Math.max(1, MIN_FONT_PX / size);
    const width = Math.min(el.w * view.scale * enlarge, view.width - 2 * FIELD_MARGIN);
    const left = Math.max(0, Math.min(x, view.width - FIELD_MARGIN - width));
    // Die Schrift springt beim Verlassen nicht.
    placeField(field, view, transform, left, y + (BASELINE - FIELD_BASELINE) * size);
    Object.assign(field.style, {
      width: `${width}px`,
      fontSize: `${size * enlarge}px`,
      lineHeight: LINE_HEIGHT,
      color: cssColor(el.color),
      height: '0',
    });
    field.style.height = `${field.scrollHeight}px`;
  }

  function open(el, isNew) {
    commit();
    const field = document.createElement('textarea');
    field.className = 'text-editor';
    field.rows = 1;
    field.value = el.text;
    field.setAttribute('aria-label', 'Text');
    field.addEventListener('input', place);
    field.addEventListener('blur', commit);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      commit();
    });
    editor = { el, isNew, field };
    overlay.select(null);
    overlay.setHidden(el.id);
    viewer.pageElement(el.pageId).append(field);
    onEditing({ size: el.size, color: el.color });
    place();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  // Übernimmt die Eingabe; leerer Text hinterlässt kein Element.
  function commit() {
    if (!editor) return;
    const { el, isNew, field } = editor;
    editor = null; // zuerst: remove() löst blur aus
    const text = field.value.trimEnd();
    field.remove();
    overlay.setHidden(null);
    const { elements, pages } = store.get();
    const before = elements.find(({ id }) => id === el.id);
    if (isNew) {
      if (text && pages.some(({ id }) => id === el.pageId)) store.dispatch({ type: 'addElement', element: { ...el, text } });
    } else if (!text) {
      store.dispatch({ type: 'removeElement', id: el.id });
    } else if (before && (before.text !== text || before.size !== el.size || before.color !== el.color)) {
      store.dispatch({ type: 'updateElement', id: el.id, patch: { text, size: el.size, color: el.color } });
    }
    onEditing(null);
  }

  function create([x, y], pageId) {
    const transform = viewer.transformFor(pageId);
    const { scale } = transform;
    const grow = planFactor(scale); // auf grossen Plänen grösser
    const size = Math.round(options.size * grow);
    const line = size * LINE_HEIGHT * scale;
    const [sx, sy] = transform.toScreen([x, y]);
    // Der Tipp trifft die Mitte der ersten Zeile; das Feld bleibt auf der Seite.
    const left = Math.max(0, Math.min(sx, transform.width - Math.min(MIN_TEXT_WIDTH * grow * scale, transform.width)));
    const top = Math.max(0, Math.min(sy - line / 2, transform.height - line));
    const [ax, ay] = transform.toPdf([left, top]);
    const w = Math.min(TEXT_WIDTH * grow, transform.width / scale - left / scale);
    const { rotation } = transform;
    open({ id: newId('el'), pageId, type: 'text', x: ax, y: ay, w, text: '', rotation, ...options, size }, true);
  }

  overlay.registerDrawer('text', drawText, { onDoubleTap: (el) => open(el, false) });
  overlay.registerTool('text', {
    cursor: 'text',
    onDown(pt, pageId, event, id, near) { pressed = { pt, pageId, id, near }; },
    onUp() {
      const { pt, pageId, id, near } = pressed;
      const find = (wanted) => store.get().elements.find((other) => other.id === wanted && other.type === 'text');
      // Knapp daneben getippt gilt noch dem vorhandenen Text.
      const el = find(id) ?? (near && near.away <= NEAR ? find(near.id) : null);
      if (el) open(el, false);
      else create(pt, pageId);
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
    commit,

    setOption(key, value) {
      if (key === 'today') {
        if (!editor) return;
        const { field } = editor;
        field.setRangeText(todayString(), field.selectionStart, field.selectionEnd, 'end');
        place();
        return;
      }
      options[key] = value;
      if (!editor) return;
      // Die gewählte Grösse gilt wie beim Setzen: auf grossen Plänen grösser.
      const scale = viewer.transformFor(editor.el.pageId)?.scale ?? 1;
      const applied = key === 'size' ? Math.round(value * planFactor(scale)) : value;
      editor.el = { ...editor.el, [key]: applied };
      place();
    },

    destroy() {
      commit();
      listening.abort();
      stopScale();
    },
  };
}

// --- Häkchen und Kreuz ---

export function createMarkTool({ viewer, store, overlay }) {
  const options = { kind: 'check' };
  let pressed = null;
  overlay.registerDrawer('mark', drawMark);
  overlay.registerTool('mark', {
    cursor: 'crosshair',
    onDown(pt, pageId) { pressed = { pt, pageId }; },
    onUp() {
      const { pt, pageId } = pressed;
      const transform = viewer.transformFor(pageId);
      const size = MARK_SIZE * planFactor(transform.scale);
      const half = (size / 2) * transform.scale;
      const [x, y] = transform.toPdf(transform.toScreen(pt).map((value) => value - half)); // der Tipp ist die Mitte
      store.dispatch({
        type: 'addElement',
        element: {
          id: newId('el'), pageId, type: 'mark', x, y, size, kind: options.kind, color: [0, 0, 0],
          rotation: transform.rotation,
        },
      });
    },
  });
  return { options, setOption(key, value) { options[key] = value; } };
}
