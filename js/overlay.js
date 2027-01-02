// SVG-Ebene über den Seiten: zeichnet die Elemente des Modells, wählt sie aus,
// verschiebt, vergrössert und löscht sie und reicht Gesten an die Werkzeuge.
//
// Während einer Geste wird nur die Darstellung geändert; erst das Loslassen
// schreibt ins Modell. So ist jedes Ziehen ein Rückgängig-Schritt, und ein
// Abbruch (zweiter Finger) hinterlässt nichts.
import { svg } from './svg.js';
import { mapCoordinates, resizeBox, resizePatch, keepsAspect } from './geometry.js';
import { hitElement } from './hit.js';

const HAND = 'hand';
const TOUCH = 44; // kleinste Tippfläche in CSS-Pixeln
const FRAME_GAP = 4; // Abstand des Rahmens vom Element
const GRIP_OVERLAP = 6; // so weit ragt die Tippfläche der Anfasser in den Rahmen
const KNOB = 10;
const DOUBLE_TAP_MS = 400;
const CORNERS = ['left top', 'right top', 'left bottom', 'right bottom'];
const LOCK = (open) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" '
  + `stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="${open ? 'M8 11V7a4 4 0 0 1 7.500-2' : 'M8 11V7a4 4 0 0 1 8 0v4'}"/></svg>`;
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" '
  + 'stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500"/></svg>';

const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
const toBox = ({ x, y, width, height }) => ({ left: x, top: y, width, height });
const grow = ({ left, top, width, height }, dx, dy = dx) => (
  { left: left - dx, top: top - dy, width: width + 2 * dx, height: height + 2 * dy });
// Um die Mitte herum mindestens size gross.
const atLeast = (box, size) => grow(box, Math.max(0, (size - box.width) / 2), Math.max(0, (size - box.height) / 2));

function setBox(rect, { left, top, width, height }) {
  for (const [key, value] of Object.entries({ x: left, y: top, width, height })) rect.setAttribute(key, value);
}

// getTool() -> Name des gewählten Werkzeugs; nach jedem Wechsel toolChanged() rufen.
// onSelect(el | null): das gewählte Element hat gewechselt oder sich geändert.
export function createOverlay(viewer, store, { getTool, onSelect }) {
  const drawers = new Map(); // Typ -> { draw, resizable, movable, hollow, handles, part, moved, onTap, onDoubleTap }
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
  let passTo = null; // Formularfeld, dem der nächste Klick gilt
  let lastTap = { id: null, time: 0 };
  let told = null; // zuletzt gemeldetes gewähltes Element
  let captured = null; // handlers, denen vorübergehend jede Geste gehört (capture)

  const firstPage = viewer.pageElement(store.get().pages[0].id);
  const container = firstPage.closest('.pages').parentElement;

  const elementById = (id) => store.get().elements.find((el) => el.id === id);
  const layerOf = (pageId) => viewer.pageElement(pageId)?.querySelector('svg.overlay') ?? null;
  const groupOf = (el) => [...(layerOf(el.pageId)?.children ?? [])].find((g) => g.dataset.id === el.id);

  // --- Zeichnen ---

  function fill(group, el, transform) {
    const { draw } = drawers.get(el.type);
    const shape = draw(el, transform);
    group.classList.toggle('fixed', !movableNow(el));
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

  // Die Gesten gehören dem gewählten Werkzeug, ausser jemand hat sie sich geholt.
  const handlersNow = () => captured ?? tools.get(getTool());

  function applyMode(layer) {
    const handlers = handlersNow();
    layer.dataset.mode = !handlers ? '' : handlers.onMove ? 'draw' : 'tap';
    layer.style.cursor = handlers?.cursor ?? '';
  }

  function drawPage(pageId, state, force) {
    const layer = layerOf(pageId);
    const transform = viewer.transformFor(pageId);
    if (!layer || !transform) return;
    applyMode(layer);
    const elements = state.elements.filter((el) => el.pageId === pageId && el.id !== hidden && drawers.has(el.type));
    // Auch der Massstab der Seite: Ein Mass zeigt seinen eigenen, wenn er davon abweicht.
    const pageScale = state.pages.find((page) => page.id === pageId)?.scale;
    const key = `${transform.scale}|${transform.rotation}|${pageScale?.ratio ?? ''}|${pageScale?.calibrated ?? ''}`;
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
      // Ein Foto im Fotorahmen sitzt fest: Tippen gilt dem Feld darunter (forms.js).
      group.classList.toggle('framed', Boolean(el.frame));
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
    tellSelection();
  }

  // --- Auswahl ---

  // Fixiert (Schloss zu) lässt sich ein Element weder ziehen noch löschen.
  const movableNow = (el) => drawers.get(el.type).movable && !el.locked;

  function clearSelection() {
    selection?.group.remove();
    selection?.button.remove();
    selection?.lock?.remove();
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
    const { resizable, hollow, handles, lockable } = drawers.get(el.type);
    const movable = movableNow(el);
    const locked = Boolean(el.locked);
    const ends = handles ? handles.of(el).map((_, i) => `end${i}`) : CORNERS;
    const corners = resizable && !locked ? ends : [];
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
    button.hidden = locked;
    let lock = null;
    if (lockable) {
      lock = document.createElement('button');
      lock.type = 'button';
      lock.className = 'lock-element';
      lock.title = locked ? 'Fixierung lösen' : 'Fixieren';
      lock.setAttribute('aria-label', lock.title);
      lock.setAttribute('aria-pressed', String(locked));
      lock.innerHTML = LOCK(!locked);
      lock.addEventListener('click', () => store.dispatch({ type: 'updateElement', id: el.id, patch: { locked: !locked } }));
    }
    const kind = ['selection', !movable && 'fixed', hollow && 'hollow'].filter(Boolean).join(' ');
    // Griffe an Punkten reichen weiter aus dem Rahmen als solche an Ecken.
    const clear = handles ? TOUCH - GRIP_OVERLAP : 0;
    selection = { group: svg('g', { class: kind }, frame, ...grips), frame, grips, button, lock, clear };
    const layer = layerOf(el.pageId);
    layer.append(selection.group);
    layer.after(button);
    if (lock) button.after(lock);
    placeSelection(bounds.get(group), viewer.transformFor(el.pageId), el);
  }

  // Die Tippflächen liegen fast ganz ausserhalb des Rahmens, damit sich auch ein
  // kleines Element noch in der Mitte fassen lässt.
  function placeGrip(grip, [x, y], [areaX, areaY]) {
    const [area, knob] = grip.children;
    area.setAttribute('x', areaX);
    area.setAttribute('y', areaY);
    knob.setAttribute('x', x - KNOB / 2);
    knob.setAttribute('y', y - KNOB / 2);
  }

  function placeSelection(box, page, el) {
    const frame = atLeast(grow(box, FRAME_GAP), TOUCH);
    setBox(selection.frame, frame);
    const { handles } = drawers.get(el.type);
    const points = handles?.of(el).map((point) => page.toScreen(point));
    selection.grips.forEach((grip, i) => {
      if (points) {
        // Von den übrigen Griffen weg (von ihrer Mitte), damit die Strecke dazwischen fassbar bleibt.
        const [x, y] = points[i];
        const others = points.filter((_, j) => j !== i);
        const [ox, oy] = [0, 1].map((axis) => others.reduce((sum, point) => sum + point[axis], 0) / others.length);
        const out = (TOUCH / 2 - GRIP_OVERLAP) / (Math.hypot(x - ox, y - oy) || 1);
        placeGrip(grip, [x, y], [x + (x - ox) * out - TOUCH / 2, y + (y - oy) * out - TOUCH / 2]);
        return;
      }
      const [right, bottom] = [grip.dataset.corner.includes('right'), grip.dataset.corner.includes('bottom')];
      const x = frame.left + (right ? frame.width : 0);
      const y = frame.top + (bottom ? frame.height : 0);
      const outwards = (outer, at) => (outer ? at - GRIP_OVERLAP : at - TOUCH + GRIP_OVERLAP);
      placeGrip(grip, [x, y], [outwards(right, x), outwards(bottom, y)]);
    });
    // Der Papierkorb über dem Rahmen, sonst darunter, immer auf der Seite.
    const above = frame.top - TOUCH - FRAME_GAP - selection.clear;
    const top = above >= 0 ? above : frame.top + frame.height + FRAME_GAP + selection.clear;
    const clamp = (value, size) => Math.max(0, Math.min(value, size - TOUCH));
    // Das Schloss daneben; ist das Element fixiert, steht es allein da.
    const alone = !selection.lock || selection.button.hidden;
    const width = alone ? TOUCH : 2 * TOUCH + FRAME_GAP;
    const left = Math.max(0, Math.min(frame.left + (frame.width - width) / 2, page.width - width));
    selection.button.style.left = `${left}px`;
    selection.button.style.top = `${clamp(top, page.height)}px`;
    if (selection.lock) {
      selection.lock.style.left = `${alone ? left : left + TOUCH + FRAME_GAP}px`;
      selection.lock.style.top = selection.button.style.top;
    }
  }

  function tellSelection() {
    const el = (selected && store.get().elements.find((one) => one.id === selected)) || null;
    if (el === told) return;
    told = el;
    onSelect?.(el);
  }

  function select(id) {
    selected = id ?? null;
    drawSelection();
    tellSelection();
  }

  // --- Gesten ---

  const pointOn = (pageId, event) => {
    const box = viewer.pageElement(pageId).getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  // Element unter dem Zeiger, siehe hit.js; exact: für Werkzeuge.
  const elementAt = (layer, pageId, event, exact) => hitElement(
    layer, pointOn(pageId, event), [event.clientX, event.clientY], { cores, exact, large: TOUCH });

  const fieldUnder = ({ clientX, clientY }) => document.elementsFromPoint(clientX, clientY)
    .find((node) => node.parentElement?.closest('.formLayer')) ?? null;

  function startTool(handlers, pageId, event) {
    const pt = (ev) => viewer.transformFor(pageId).toPdf(pointOn(pageId, ev));
    gesture = {
      scrolls: !handlers.onMove,
      move: (ev) => handlers.onMove?.(pt(ev), ev),
      end: (ev) => handlers.onUp?.(pt(ev), ev),
      cancel: () => handlers.onCancel?.(),
    };
    // Dazu der grosszügige Treffer { id, away }: samt Rand kleiner Elemente.
    const layer = layerOf(pageId);
    handlers.onDown?.(pt(event), pageId, event, elementAt(layer, pageId, event, true)?.id ?? null,
      elementAt(layer, pageId, event, false));
  }

  // Ziehen am Element (corner null) oder an einem Anfasser. Mit scrolls gehört
  // das Wischen der Anzeige; nur ein Antippen wählt das Element.
  function startDrag(el, corner, event, scrolls = false) {
    const group = groupOf(el);
    const transform = viewer.transformFor(el.pageId);
    const start = pointOn(el.pageId, event);
    const from = bounds.get(group);
    const threshold = event.pointerType === 'mouse' ? 3 : 8;
    const movable = movableNow(el);
    // Nur ein Teil des Elements (Beschriftung einer Wolke) unter dem Zeiger?
    const part = corner ? null : drawers.get(el.type).part?.(el, group, event);
    let active = false;
    let patch = null;

    function resize([dx, dy]) {
      const edges = { right: corner.includes('right'), bottom: corner.includes('bottom') };
      const to = resizeBox(from, edges, dx, dy, keepsAspect(el.type));
      // Breite und Anker gelten so, wie das Element gelesen wird (turn.js).
      const view = viewer.transformFor(el.pageId, el.rotation);
      const read = ({ left, top, width, height }) => view.rectToScreen(
        [...transform.toPdf([left, top]), ...transform.toPdf([left + width, top + height])]);
      patch = resizePatch(el, view, read(from), read(to));
      fill(group, { ...el, ...patch }, transform);
      placeSelection(bounds.get(group), transform, el);
    }

    // Ein Griff an einem Punkt (end0, end1, …): nur dieser bewegt sich.
    function reshape([dx, dy], ev) {
      const { handles } = drawers.get(el.type);
      const index = Number(corner.slice(3));
      const [x, y] = transform.toScreen(handles.of(el)[index]);
      const clamp = (value, size) => Math.max(0, Math.min(value, size));
      const point = transform.toPdf([clamp(x + dx, transform.width), clamp(y + dy, transform.height)]);
      // Mit pick geht der Punkt durch den Punktwähler (Lupe, Einrasten).
      patch = handles.move(el, index, handles.pick?.(el, index, point, ev) ?? point) ?? patch;
      fill(group, { ...el, ...patch }, transform);
      placeSelection(bounds.get(group), transform, { ...el, ...patch });
    }

    function move([dx, dy]) {
      // Die Mitte bleibt auf der Seite, sonst wäre das Element nicht mehr zu fassen.
      const keep = (delta, at, size) => Math.max(-at, Math.min(size - at, delta));
      const box = part ? toBox(part.box) : from;
      const x = keep(dx, box.left + box.width / 2, transform.width);
      const y = keep(dy, box.top + box.height / 2, transform.height);
      const map = (point) => {
        const [px, py] = transform.toScreen(point);
        return transform.toPdf([px + x, py + y]);
      };
      if (part) patch = part.patch(map);
      else {
        patch = mapCoordinates(el, map);
        patch = drawers.get(el.type).moved?.(el, patch) ?? patch;
      }
      // Nur verschieben, nicht neu zeichnen: ein Finger meldet seine Bewegung
      // nur, solange das berührte SVG-Element im Dokument bleibt.
      for (const node of part ? [part.node] : [group, selection.group]) node.setAttribute('transform', `translate(${x} ${y})`);
      selection.button.hidden = true;
      if (selection.lock) selection.lock.hidden = true;
    }

    gesture = {
      drags: true,
      scrolls,
      move(ev) {
        const [x, y] = pointOn(el.pageId, ev);
        const delta = [x - start[0], y - start[1]];
        active ||= Math.hypot(...delta) > threshold;
        if (!active || !(corner || movable)) return;
        if (!corner) move(delta);
        else (corner.startsWith('end') ? reshape : resize)(delta, ev);
      },
      end(ev) {
        drawers.get(el.type).handles?.release?.();
        if (patch) store.dispatch({ type: 'updateElement', id: el.id, patch });
        else if (!corner && !(scrolls && active)) {
          if (scrolls) select(el.id);
          tapped(el, ev);
        }
      },
      cancel: () => {
        drawers.get(el.type).handles?.release?.();
        if (patch) redraw({ force: true });
      },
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
    passTo = null;
    // Ein weiterer Finger: die Zwei-Finger-Geste gehört der Anzeige.
    if (gesture) cancelGesture();
    if (!event.isPrimary || event.button > 0) return;
    const layer = event.target.closest('svg.overlay');
    if (!layer) return;
    const { pageId } = layer.closest('.page').dataset;
    const handlers = handlersNow();
    // Mit der Hand gilt ein Druck auf ein Formularfeld, über dem nur der breite
    // Rand einer Form liegt, dem Feld: der Klick danach wird weitergereicht.
    const field = !handlers && !event.target.closest('.selection') && fieldUnder(event);
    if (field && elementAt(layer, pageId, event, false)?.halo) {
      passTo = field;
      return;
    }
    // Bei hohlen Formen lässt der Rahmen durch: das gewählte selbst zieht.
    const own = selected && event.target.closest('.element')?.dataset.id === selected
      && drawers.get(elementById(selected).type).hollow;
    if (own || event.target.closest('.selection')) {
      startDrag(elementById(selected), event.target.closest('[data-corner]')?.dataset.corner ?? null, event);
    } else if (handlers) {
      startTool(handlers, pageId, event);
    } else {
      const id = elementAt(layer, pageId, event, false)?.id;
      if (!id) return;
      const el = elementById(id);
      if (el.frame) return; // sitzt fest im Fotorahmen
      // Ein Finger auf Unverschiebbarem scrollt die Seite.
      const scrolls = event.pointerType !== 'mouse' && !movableNow(el);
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

  // Die Maus ohne gedrückte Taste über einer Seite: für Werkzeuge mit onHover.
  function hover(event) {
    const { onHover } = handlersNow() ?? {};
    if (!onHover || event.pointerType !== 'mouse' || event.buttons !== 0) return;
    const pageId = event.target.closest?.('svg.overlay')?.closest('.page')?.dataset.pageId;
    const transform = pageId && viewer.transformFor(pageId);
    if (transform) onHover(transform.toPdf(pointOn(pageId, event)), pageId, event);
    else onHover(null, null, event); // neben den Seiten
  }

  const listening = new AbortController();
  const on = (target, type, handler, options) => {
    target.addEventListener(type, handler, { signal: listening.signal, ...options });
  };

  on(container, 'pointerdown', onDown);
  on(window, 'pointermove', (event) => {
    if (gesture?.pointerId === event.pointerId) gesture.move(event);
    else if (!gesture) hover(event);
  });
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
    if (selected && !handled && !event.target.closest('.delete-element, .lock-element')) select(null);
    const field = passTo;
    passTo = null; // zuerst: click() kommt hier wieder vorbei
    if (!field) return;
    field.focus();
    field.click();
    try {
      if (field.tagName === 'SELECT') field.showPicker?.();
    } catch (error) {
      console.warn(error); // nicht jeder Browser öffnet die Liste von selbst
    }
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
    // lockable: bekommt ein Schloss; fixiert (el.locked) sitzt es fest.
    // hollow: getroffen wird nur, was draw zeichnet, auch im Auswahlrahmen.
    // onTap(el): nach jedem Antippen des Elements (nicht nach einem Ziehen).
    // handles: { of(el) -> PDF-Punkte (zwei oder mehr), move(el, i, punkt) -> patch
    // oder null (so nicht), pick(el, i, punkt, ereignis) -> Punkt, release() } gibt
    // Griffe an diesen Punkten statt an den Ecken des Rahmens. Mit pick läuft der
    // gezogene Punkt durch den Punktwähler (Lupe, Einrasten); release, wenn das
    // Ziehen endet.
    // part(el, g, ereignis) -> { node, box, patch(map) } oder null: das Ziehen
    // verschiebt nur diesen Teil.
    // moved(el, patch) -> patch: letztes Wort nach dem Verschieben des Ganzen.
    registerDrawer(type, draw, {
      resizable = true, movable = true, hollow = false, handles = null, part = null, moved = null, onTap = null, onDoubleTap = null,
      lockable = false,
    } = {}) {
      drawers.set(type, { draw, resizable, movable, hollow, handles, part, moved, onTap, onDoubleTap, lockable });
      redraw();
    },

    // elementId in onDown: das Element genau unter dem Zeiger oder null.
    // handlers: { onDown(pt, pageId, ev, elementId), onMove(pt, ev), onUp(pt, ev), onCancel(), cursor }.
    // Ohne onMove ist es ein Tipp-Werkzeug: ein Finger darf dann scrollen.
    // onHover(pt, pageId, ev): die Maus bewegt sich ohne Taste über einer Seite
    // (pt und pageId null: neben den Seiten).
    registerTool(name, handlers) {
      tools.set(name, handlers);
      redraw();
    },

    // Holt vorübergehend alle Gesten, gleich welches Werkzeug gewählt ist (Punkte
    // fürs Kalibrieren setzen). handlers wie bei registerTool. Liefert die Rückgabe.
    capture(handlers) {
      if (gesture) cancelGesture();
      captured = handlers;
      selected = null;
      redraw();
      return () => {
        if (captured !== handlers) return;
        if (gesture) cancelGesture();
        captured = null;
        redraw();
      };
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
