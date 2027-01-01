// SVG-Ebene über den Seiten: zeichnet die Elemente des Modells, wählt sie aus,
// verschiebt, vergrössert und löscht sie und reicht Gesten an die Werkzeuge.
//
// Während einer Geste wird nur die Darstellung geändert; erst das Loslassen
// schreibt ins Modell. So ist jedes Ziehen ein Rückgängig-Schritt, und ein
// Abbruch (zweiter Finger) hinterlässt nichts.
import { svg } from './svg.js';
import { mapCoordinates, resizeBox, resizePatch, keepsAspect } from './geometry.js';

const HAND = 'hand';
const TOUCH = 44; // kleinste Tippfläche in CSS-Pixeln
const FRAME_GAP = 4; // Abstand des Rahmens vom Element
const GRIP_OVERLAP = 6; // so weit ragt die Tippfläche der Anfasser in den Rahmen
const KNOB = 10;
const DOUBLE_TAP_MS = 400;
const CORNERS = ['left top', 'right top', 'left bottom', 'right bottom'];
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" '
  + 'stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500"/></svg>';

const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const toBox = ({ x, y, width, height }) => ({ left: x, top: y, width, height });
const grow = ({ left, top, width, height }, dx, dy = dx) => (
  { left: left - dx, top: top - dy, width: width + 2 * dx, height: height + 2 * dy });
// Um die Mitte herum mindestens size gross.
const atLeast = (box, size) => grow(box, Math.max(0, (size - box.width) / 2), Math.max(0, (size - box.height) / 2));

// Abstand eines Punkts vom Rahmen, innerhalb 0.
const distance = ([x, y], { left, top, width, height }) => Math.hypot(
  Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));

function setBox(rect, { left, top, width, height }) {
  for (const [key, value] of Object.entries({ x: left, y: top, width, height })) rect.setAttribute(key, value);
}

// getTool() -> Name des gewählten Werkzeugs; nach jedem Wechsel toolChanged() rufen.
export function createOverlay(viewer, store, { getTool }) {
  const drawers = new Map(); // Typ -> { draw, resizable, movable, hollow, onTap, onDoubleTap }
  const tools = new Map(); // Name -> handlers
  const drawn = new Map(); // pageId -> { layer, key, elements }, was gerade gezeichnet ist
  const bounds = new WeakMap(); // g.element -> Rahmen des Elements in CSS-Pixeln der Seite
  const cores = new WeakMap(); // g.element -> Fläche, die zu sehen ist, ohne Rand für den Finger
  const sources = new WeakMap(); // g.element -> { el, key }, woraus es gezeichnet ist
  let selected = null;
  let hidden = null; // Element, das gerade in einem Eingabefeld bearbeitet wird
  let selection = null; // { layer, group, frame, grips, button }
  let gesture = null;
  let handled = false; // ging der letzte Druck an die Ebene? Dann ist der Klick danach keiner.
  let lastTap = { id: null, time: 0 };

  const firstPage = viewer.pageElement(store.get().pages[0].id);
  const container = firstPage.closest('.pages').parentElement;

  const elementById = (id) => store.get().elements.find((el) => el.id === id);
  const layerOf = (pageId) => viewer.pageElement(pageId)?.querySelector('svg.overlay') ?? null;
  const groupOf = (el) => [...(layerOf(el.pageId)?.children ?? [])].find((g) => g.dataset.id === el.id);

  // --- Zeichnen ---

  function fill(group, el, transform) {
    const { draw, movable } = drawers.get(el.type);
    const shape = draw(el, transform);
    group.classList.toggle('fixed', !movable);
    group.replaceChildren(shape);
    group.removeAttribute('transform'); // Rest eines Ziehens
    const box = toBox((group.querySelector('.bounds') ?? group).getBBox());
    bounds.set(group, box);
    const hit = group.querySelector('.hit');
    const core = hit ? toBox(hit.getBBox()) : box;
    cores.set(group, core);
    // Kleines und Dünnes soll auch der Finger treffen. Hohle Formen bringen
    // dafür selbst einen breiten Rand mit (Klasse „halo“).
    if (!drawers.get(el.type).hollow && (core.width < TOUCH || core.height < TOUCH)) {
      const pad = svg('rect', { class: 'pad' });
      setBox(pad, atLeast(core, TOUCH));
      group.prepend(pad);
    }
  }

  function applyMode(layer) {
    const handlers = tools.get(getTool());
    layer.dataset.mode = !handlers ? '' : handlers.onMove ? 'draw' : 'tap';
    layer.style.cursor = handlers?.cursor ?? '';
  }

  function drawPage(pageId, state, force) {
    const layer = layerOf(pageId);
    const transform = viewer.transformFor(pageId);
    if (!layer || !transform) return;
    applyMode(layer);
    const elements = state.elements.filter((el) => el.pageId === pageId && el.id !== hidden && drawers.has(el.type));
    const key = `${transform.scale}|${transform.rotation}`;
    const before = drawn.get(pageId);
    if (!force && before?.layer === layer && before.key === key && same(before.elements, elements)) return;
    drawn.set(pageId, { layer, key, elements });
    // Unverändertes bleibt stehen: ein eben berührtes Element darf nicht aus dem
    // Dokument verschwinden, sonst ginge die Geste verloren.
    const old = new Map([...layer.querySelectorAll('.element')].map((group) => [group.dataset.id, group]));
    const groups = elements.map((el) => old.get(el.id) ?? svg('g', { class: 'element', 'data-id': el.id }));
    for (const group of old.values()) if (!groups.includes(group)) group.remove();
    elements.forEach((el, i) => {
      const group = groups[i];
      if (layer.children[i] !== group) layer.insertBefore(group, layer.children[i] ?? null);
      const source = sources.get(group);
      if (!force && source?.el === el && source.key === key) return;
      sources.set(group, { el, key });
      fill(group, el, transform);
    });
  }

  function redraw({ force = false } = {}) {
    const state = store.get();
    for (const pageId of drawn.keys()) {
      if (!viewer.pageElement(pageId)) drawn.delete(pageId);
    }
    for (const page of state.pages) drawPage(page.id, state, force);
    drawSelection();
  }

  // --- Auswahl ---

  function clearSelection() {
    selection?.group.remove();
    selection?.button.remove();
    selection = null;
  }

  function removeSelected() {
    if (selected) store.dispatch({ type: 'removeElement', id: selected });
  }

  function drawSelection() {
    clearSelection();
    const el = selected && elementById(selected);
    const group = el && groupOf(el);
    if (!el || (!group && el.id !== hidden)) selected = null;
    if (!group) return;
    const frame = svg('rect', { class: 'frame' });
    const { resizable, movable, hollow } = drawers.get(el.type);
    const corners = resizable ? CORNERS : [];
    const grips = corners.map((corner) => svg('g', { 'data-corner': corner },
      svg('rect', { class: 'grip', width: TOUCH, height: TOUCH }),
      svg('rect', { class: 'knob', width: KNOB, height: KNOB, rx: KNOB / 2 })));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'delete-element';
    button.title = 'Löschen';
    button.setAttribute('aria-label', 'Löschen');
    button.innerHTML = TRASH;
    button.addEventListener('click', removeSelected);
    const kind = ['selection', !movable && 'fixed', hollow && 'hollow'].filter(Boolean).join(' ');
    selection = { group: svg('g', { class: kind }, frame, ...grips), frame, grips, button };
    const layer = layerOf(el.pageId);
    layer.append(selection.group);
    layer.after(button);
    placeSelection(bounds.get(group), viewer.transformFor(el.pageId));
  }

  // Die Tippflächen liegen fast ganz ausserhalb des Rahmens, damit sich auch ein
  // kleines Element noch in der Mitte fassen lässt.
  function placeSelection(box, page) {
    const frame = atLeast(grow(box, FRAME_GAP), TOUCH);
    setBox(selection.frame, frame);
    for (const grip of selection.grips) {
      const [right, bottom] = [grip.dataset.corner.includes('right'), grip.dataset.corner.includes('bottom')];
      const x = frame.left + (right ? frame.width : 0);
      const y = frame.top + (bottom ? frame.height : 0);
      const outwards = (outer, at) => (outer ? at - GRIP_OVERLAP : at - TOUCH + GRIP_OVERLAP);
      const [area, knob] = grip.children;
      area.setAttribute('x', outwards(right, x));
      area.setAttribute('y', outwards(bottom, y));
      knob.setAttribute('x', x - KNOB / 2);
      knob.setAttribute('y', y - KNOB / 2);
    }
    // Der Papierkorb über dem Rahmen, sonst darunter, immer auf der Seite.
    const above = frame.top - TOUCH - FRAME_GAP;
    const top = above >= 0 ? above : frame.top + frame.height + FRAME_GAP;
    const clamp = (value, size) => Math.max(0, Math.min(value, size - TOUCH));
    selection.button.style.left = `${clamp(frame.left + (frame.width - TOUCH) / 2, page.width)}px`;
    selection.button.style.top = `${clamp(top, page.height)}px`;
  }

  function select(id) {
    selected = id ?? null;
    drawSelection();
  }

  // --- Gesten ---

  const pointOn = (pageId, event) => {
    const box = viewer.pageElement(pageId).getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  // Element unter dem Zeiger. Wo sich die vergrösserten Trefferflächen
  // überlappen, gewinnt das nächste; exact lässt diese Ränder ganz weg. Der
  // breite Rand einer Form (halo) weicht allem, was direkt getroffen ist.
  function elementAt(layer, pageId, event, exact) {
    const point = pointOn(pageId, event);
    let best = null;
    for (const node of document.elementsFromPoint(event.clientX, event.clientY)) {
      const group = layer.contains(node) ? node.closest('.element') : null;
      if (!group) continue;
      const away = node.matches('.pad') ? distance(point, cores.get(group)) : 0;
      const rank = node.matches('.halo') ? 0.5 : away;
      if ((!exact || away === 0) && (!best || rank < best.rank)) best = { rank, id: group.dataset.id };
    }
    return best?.id ?? null;
  }

  function startTool(handlers, pageId, event) {
    const pt = (ev) => viewer.transformFor(pageId).toPdf(pointOn(pageId, ev));
    gesture = {
      scrolls: !handlers.onMove,
      move: (ev) => handlers.onMove?.(pt(ev), ev),
      end: (ev) => handlers.onUp?.(pt(ev), ev),
      cancel: () => handlers.onCancel?.(),
    };
    handlers.onDown?.(pt(event), pageId, event, elementAt(layerOf(pageId), pageId, event, true));
  }

  // Ziehen am Element (corner null) oder an einem Anfasser. Mit scrolls gehört
  // das Wischen der Anzeige; nur ein Antippen wählt das Element.
  function startDrag(el, corner, event, scrolls = false) {
    const group = groupOf(el);
    const transform = viewer.transformFor(el.pageId);
    const start = pointOn(el.pageId, event);
    const from = bounds.get(group);
    const threshold = event.pointerType === 'mouse' ? 3 : 8;
    const { movable } = drawers.get(el.type);
    let active = false;
    let patch = null;

    function resize([dx, dy]) {
      const edges = { right: corner.includes('right'), bottom: corner.includes('bottom') };
      const to = resizeBox(from, edges, dx, dy, keepsAspect(el.type));
      patch = resizePatch(el, transform, from, to);
      fill(group, { ...el, ...patch }, transform);
      placeSelection(bounds.get(group), transform);
    }

    function move([dx, dy]) {
      // Die Mitte bleibt auf der Seite, sonst wäre das Element nicht mehr zu fassen.
      const keep = (delta, at, size) => Math.max(-at, Math.min(size - at, delta));
      const x = keep(dx, from.left + from.width / 2, transform.width);
      const y = keep(dy, from.top + from.height / 2, transform.height);
      patch = mapCoordinates(el, (point) => {
        const [px, py] = transform.toScreen(point);
        return transform.toPdf([px + x, py + y]);
      });
      // Nur verschieben, nicht neu zeichnen: ein Finger meldet seine Bewegung
      // nur, solange das berührte SVG-Element im Dokument bleibt.
      for (const node of [group, selection.group]) node.setAttribute('transform', `translate(${x} ${y})`);
      selection.button.hidden = true;
    }

    gesture = {
      drags: true,
      scrolls,
      move(ev) {
        const [x, y] = pointOn(el.pageId, ev);
        const delta = [x - start[0], y - start[1]];
        active ||= Math.hypot(...delta) > threshold;
        if (active && (corner || movable)) (corner ? resize : move)(delta);
      },
      end(ev) {
        if (patch) store.dispatch({ type: 'updateElement', id: el.id, patch });
        else if (!corner && !(scrolls && active)) {
          if (scrolls) select(el.id);
          tapped(el, ev);
        }
      },
      cancel: () => { if (patch) redraw({ force: true }); },
    };
  }

  function tapped(el, event) {
    const double = lastTap.id === el.id && event.timeStamp - lastTap.time < DOUBLE_TAP_MS;
    lastTap = { id: double ? null : el.id, time: event.timeStamp };
    if (double) drawers.get(el.type).onDoubleTap?.(el);
    drawers.get(el.type).onTap?.(el);
  }

  function cancelGesture() {
    const { cancel } = gesture;
    gesture = null;
    cancel();
  }

  function onDown(event) {
    handled = false;
    // Ein weiterer Finger: die Zwei-Finger-Geste gehört der Anzeige.
    if (gesture) cancelGesture();
    if (!event.isPrimary || event.button > 0) return;
    const layer = event.target.closest('svg.overlay');
    if (!layer) return;
    const { pageId } = layer.closest('.page').dataset;
    const handlers = tools.get(getTool());
    // Bei hohlen Formen lässt der Rahmen durch: das gewählte selbst zieht.
    const own = selected && event.target.closest('.element')?.dataset.id === selected
      && drawers.get(elementById(selected).type).hollow;
    if (own || event.target.closest('.selection')) {
      startDrag(elementById(selected), event.target.closest('[data-corner]')?.dataset.corner ?? null, event);
    } else if (handlers) {
      startTool(handlers, pageId, event);
    } else {
      const id = elementAt(layer, pageId, event, false);
      if (!id) return;
      const el = elementById(id);
      // Ein Finger auf Unverschiebbarem scrollt die Seite.
      const scrolls = event.pointerType !== 'mouse' && !drawers.get(el.type).movable;
      if (id !== selected && !scrolls) select(id);
      startDrag(el, null, event, scrolls);
    }
    handled = true;
    if (gesture) gesture.pointerId = event.pointerId;
  }

  function onEnd(event) {
    if (gesture?.pointerId !== event.pointerId) return;
    const { end } = gesture;
    gesture = null;
    end(event);
  }

  const listening = new AbortController();
  const on = (target, type, handler, options) => {
    target.addEventListener(type, handler, { signal: listening.signal, ...options });
  };

  on(container, 'pointerdown', onDown);
  on(window, 'pointermove', (event) => { if (gesture?.pointerId === event.pointerId) gesture.move(event); });
  on(window, 'pointerup', onEnd);
  on(window, 'pointercancel', (event) => { if (gesture?.pointerId === event.pointerId) cancelGesture(); });

  // touch-action allein genügt in Safari bei Elementen innerhalb eines SVG nicht
  // sicher. pointerdown kommt vor touchstart, gesture ist also schon gesetzt.
  on(container, 'touchstart', (event) => {
    if (gesture && !gesture.scrolls && event.touches.length === 1 && event.cancelable) event.preventDefault();
  }, { passive: false });
  // Ohne nachgeahmte Mausereignisse: sie nähmen einem eben geöffneten Feld den Fokus.
  on(container, 'touchend', (event) => {
    if (handled && event.touches.length === 0 && event.cancelable) event.preventDefault();
  }, { passive: false });

  // Ein Klick neben die Elemente hebt die Auswahl auf (Scrollen löst keinen aus).
  on(container, 'click', (event) => {
    if (selected && !handled && !event.target.closest('.delete-element')) select(null);
  });

  on(window, 'keydown', (event) => {
    if (!selected || event.target.closest?.('input, textarea, select, dialog, [contenteditable]')) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeSelected();
    } else if (event.key === 'Escape') {
      select(null);
    }
  });

  // --- Anbindung ---

  // Was ein Ziehen voraussetzt, hat sich geändert.
  function dropDrag() {
    if (gesture?.drags) cancelGesture();
  }

  const unsubscribe = [
    store.subscribe(() => { dropDrag(); redraw(); }),
    viewer.onScaleChange(() => { dropDrag(); redraw(); }),
    viewer.onPageRendered((pageId) => { if (!gesture?.drags) drawPage(pageId, store.get()); }),
  ];
  redraw();

  return {
    select,
    selectedId: () => selected,

    // draw(el, transform) -> SVGElement in CSS-Pixeln der Seite (transform wie
    // viewer.transformFor, samt scale und rotation). Enthält es ein Element der
    // Klasse „bounds“, gilt dieses als Rahmen, sonst der Umriss des Ganzen; eines
    // der Klasse „hit“ ist die Fläche zum Antippen, falls sie kleiner ist.
    // movable false: lässt sich wählen und löschen, aber nicht ziehen.
    // hollow: getroffen wird nur, was draw zeichnet, auch im Auswahlrahmen.
    // onTap(el): nach jedem Antippen des Elements (nicht nach einem Ziehen).
    registerDrawer(type, draw, {
      resizable = true, movable = true, hollow = false, onTap = null, onDoubleTap = null,
    } = {}) {
      drawers.set(type, { draw, resizable, movable, hollow, onTap, onDoubleTap });
      redraw();
    },

    // elementId in onDown: das Element genau unter dem Zeiger oder null.
    // handlers: { onDown(pt, pageId, ev, elementId), onMove(pt, ev), onUp(pt, ev), onCancel(), cursor }.
    // Ohne onMove ist es ein Tipp-Werkzeug: ein Finger darf dann scrollen.
    registerTool(name, handlers) {
      tools.set(name, handlers);
      redraw();
    },

    toolChanged() {
      if (gesture) cancelGesture();
      if (getTool() !== HAND) selected = null;
      redraw();
    },

    // Blendet ein Element aus, solange es anderswo bearbeitet wird (null: keines).
    setHidden(id) {
      hidden = id;
      redraw();
    },

    destroy() {
      listening.abort();
      for (const stop of unsubscribe) stop();
      clearSelection();
    },
  };
}
