// Bemerkung: Tippen setzt ein Symbol; der Text steht in einer Sprechblase.
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { planFactor } from '../cloudpath.js';
import { todayString, timeString } from './text.js';
import { NOTE_SIZE, NOTE_FILL, NOTE_BORDER, NOTE_FRAME, NOTE_LINES } from '../export/elements.js';

const BUBBLE_WIDTH = 260; // px
const MARGIN = 4; // px Abstand zum Seitenrand und zum Symbol
const AUTHOR_KEY = 'pdfwerk-ersteller'; // der Name bleibt auf diesem Gerät

function rememberedAuthor() {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

function rememberAuthor(name) {
  try {
    localStorage.setItem(AUTHOR_KEY, name);
  } catch {
    // ohne Speicher wird der Name beim nächsten Mal neu getippt
  }
}

// Aufrecht am Bildschirm, x, y ist die linke obere Ecke.
export function drawNote(el, transform) {
  const scale = transform.scale * ((el.size ?? NOTE_SIZE) / NOTE_SIZE); // el.size: auf grossen Plänen grösser
  const [x, y] = transform.toScreen([el.x, el.y]);
  const size = NOTE_SIZE * scale;
  const points = (list) => list.map(([u, v]) => `${x + u * scale},${y + v * scale}`).join(' ');
  const style = {
    stroke: cssColor(NOTE_BORDER), 'stroke-width': scale, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  };
  return svg('g', {},
    svg('rect', { class: 'bounds', x, y, width: size, height: size }),
    svg('polygon', { points: points(NOTE_FRAME), fill: cssColor(NOTE_FILL), ...style }),
    ...NOTE_LINES.map((line) => svg('polyline', { points: points(line), fill: 'none', ...style })));
}

// Ins Modell geschrieben wird erst beim Schliessen der Blase, in einem Schritt.
export function createNoteTool({ viewer, store, overlay }) {
  let editor = null; // { el, isNew, bubble, field, preview }
  let pressed = null;
  let closedByPress = false; // der Tipp, der eine Blase schliesst, setzt keine neue

  // Symbol der neuen Bemerkung und Blase an ihren Platz: unter dem Symbol,
  // sonst darüber, immer ganz auf der Seite.
  function place() {
    const { el, isNew, bubble, preview } = editor;
    const transform = viewer.transformFor(el.pageId);
    if (!transform) return;
    if (isNew) {
      preview.replaceChildren(drawNote(el, transform));
      viewer.pageElement(el.pageId).querySelector('svg.overlay').append(preview);
    }
    const [x, y] = transform.toScreen([el.x, el.y]);
    const size = (el.size ?? NOTE_SIZE) * transform.scale;
    const clamp = (value, room) => Math.max(MARGIN, Math.min(value, room - MARGIN));
    bubble.style.width = `${Math.min(BUBBLE_WIDTH, transform.width - 2 * MARGIN)}px`;
    const { offsetWidth: width, offsetHeight: height } = bubble;
    const below = y + size + MARGIN;
    const top = below + height <= transform.height - MARGIN ? below : y - MARGIN - height;
    bubble.style.left = `${clamp(x, transform.width - width)}px`;
    bubble.style.top = `${clamp(top, transform.height - height)}px`;
  }

  function button(label, onClick) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.addEventListener('click', onClick);
    return node;
  }

  function open(el, isNew) {
    commit();
    const bubble = document.createElement('div');
    bubble.className = 'note-bubble';
    bubble.setAttribute('role', 'group');
    bubble.setAttribute('aria-label', 'Bemerkung');
    const field = document.createElement('textarea');
    field.value = el.text;
    field.setAttribute('aria-label', 'Text der Bemerkung');
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      commit();
    });
    // Eine neue Bemerkung beginnt mit Zeitpunkt und Ersteller.
    const stamp = isNew ? `${todayString()} ${timeString()}` : '';
    const author = document.createElement('input');
    author.type = 'text';
    author.className = 'note-author';
    author.placeholder = 'Ersteller';
    author.autocomplete = 'off';
    author.setAttribute('aria-label', 'Ersteller');
    author.value = rememberedAuthor();
    const head = document.createElement('div');
    head.className = 'note-head';
    const when = document.createElement('span');
    when.textContent = stamp;
    head.append(when, author);
    const actions = document.createElement('div');
    const done = button('Fertig', () => commit());
    done.className = 'primary';
    actions.append(button('Löschen', () => { field.value = ''; commit(); }), done);
    bubble.append(...(isNew ? [head] : []), field, actions);
    editor = { el, isNew, bubble, field, stamp, author, preview: svg('g', { class: 'note-preview' }) };
    overlay.select(null);
    viewer.pageElement(el.pageId).append(bubble);
    place();
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  // Übernimmt die Eingabe; ohne Text bleibt keine Bemerkung.
  function commit() {
    if (!editor) return;
    const { el, isNew, bubble, field, preview, stamp, author } = editor;
    editor = null;
    const written = field.value.trim() ? field.value.trimEnd() : '';
    const name = author.value.trim();
    if (isNew && written) rememberAuthor(name);
    // Kopfzeile «Datum Uhrzeit · Ersteller», dann der Text.
    const text = isNew && written ? `${[stamp, name].filter(Boolean).join(' · ')}\n${written}` : written;
    bubble.remove();
    preview.remove();
    const { elements, pages } = store.get();
    const before = elements.find(({ id }) => id === el.id);
    if (isNew) {
      if (text && pages.some(({ id }) => id === el.pageId)) store.dispatch({ type: 'addElement', element: { ...el, text, ...(name && { author: name }) } });
    } else if (!text) {
      store.dispatch({ type: 'removeElement', id: el.id });
    } else if (before && before.text !== text) {
      store.dispatch({ type: 'updateElement', id: el.id, patch: { text } });
    }
  }

  function create(pt, pageId) {
    const transform = viewer.transformFor(pageId);
    const side = Math.round(NOTE_SIZE * planFactor(transform.scale));
    const size = side * transform.scale;
    // Der Tipp ist die Mitte; das Symbol bleibt auf der Seite.
    const clamp = (value, room) => Math.max(0, Math.min(value - size / 2, room - size));
    const [sx, sy] = transform.toScreen(pt);
    const [x, y] = transform.toPdf([clamp(sx, transform.width), clamp(sy, transform.height)]);
    open({ id: newId('el'), pageId, type: 'note', x, y, text: '', ...(side !== NOTE_SIZE && { size: side }) }, true);
  }

  overlay.registerDrawer('note', drawNote, { resizable: false, onTap: (el) => open(el, false) });
  overlay.registerTool('note', {
    cursor: 'crosshair',
    onDown(pt, pageId, event, id) { pressed = { pt, pageId, id }; },
    onUp() {
      const { pt, pageId, id } = pressed;
      const el = store.get().elements.find((other) => other.id === id);
      if (el?.type === 'note') open(el, false);
      else if (!closedByPress) create(pt, pageId);
    },
  });
  const stopScale = viewer.onScaleChange(() => { if (editor) place(); });

  const listening = new AbortController();
  document.addEventListener('pointerdown', (event) => {
    closedByPress = Boolean(editor) && !editor.bubble.contains(event.target);
    if (closedByPress) commit();
  }, { capture: true, signal: listening.signal });

  return {
    options: {},
    setOption() {},
    commit,
    destroy() {
      commit();
      listening.abort();
      stopScale();
    },
  };
}
