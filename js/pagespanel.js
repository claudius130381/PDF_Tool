// Seitenübersicht: Miniaturen; drehen, löschen, umsortieren, PDF anhängen.
// «Auswählen»: mehrere Seiten markieren und zusammen drehen, verschieben, löschen.
// Miniaturen werden erst gezeichnet, wenn sie in die Nähe kommen, eine nach der
// anderen, und wieder freigegeben.
import { MSG } from './messages.js';
import { icon } from './toolbar.js';

const WIDTH = 120; // px
const MAX_HEIGHT = 360; // px, für sehr schmale hohe Seiten
const LONG_PRESS_MS = 400;
const MOVED = 6; // px, darunter ist es ein Antippen
const EDGE = 48; // px, dort scrollt die Liste beim Ziehen mit
const NARROW = '(max-width: 767.98px)';

const ACTIONS = [
  // Blatt mit Drehpfeil, damit es nicht wie Rückgängig/Wiederholen aussieht.
  ['left', 'Links drehen', '<rect x="7" y="11" width="11" height="10" rx="1"/><path d="M5 8c2.500-4.500 9.500-5 13-1M5 3.500V8h4.500"/>'],
  ['right', 'Rechts drehen', '<rect x="6" y="11" width="11" height="10" rx="1"/><path d="M19 8c-2.500-4.500-9.500-5-13-1M19 3.500V8h-4.500"/>'],
  ['up', 'Nach oben', '<path d="M12 19V5M6 11l6-6 6 6"/>'],
  ['down', 'Nach unten', '<path d="M12 5v14M6 13l6 6 6-6"/>'],
  ['delete', 'Löschen', '<path d="M4 7h16M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500"/>'],
];
const UNDO = '<path d="M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3"/>';
const CLOSE = '<path d="M6 6l12 12M18 6L6 18"/>';

function node(tag, className, parent) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (tag === 'button') el.type = 'button';
  parent?.append(el);
  return el;
}

// root: das <aside>; button: der Knopf „Seiten“; getPdfFor wie beim Viewer;
// commit() übernimmt offene Eingaben. onAppend(file, afterPageId, signal)
// liefert wie appendPdf { pageId }, { error } oder {}; ist die Übersicht dann
// zu, meldet onMessage(text, { notice }) das Ergebnis.
// Liefert { toggle(), destroy() }.
export function createPagesPanel(root, store, viewer, { button, getPdfFor, commit, onAppend, onMessage }) {
  let session = null; // nur solange offen
  let appending = false;
  let appended = null; // zeigt das Ergebnis in der offenen Übersicht
  let batch = 0; // jede Aktion auf mehreren Seiten ist ein Rückgängig-Schritt
  // Gilt, solange das Dokument offen ist: ein Anhängen überdauert die Übersicht.
  const lifetime = new AbortController();

  async function append(file, afterPageId) {
    appending = true;
    const result = await onAppend(file, afterPageId, lifetime.signal);
    appending = false;
    if (lifetime.signal.aborted) return;
    if (session) appended(result);
    else onMessage(result.error ?? MSG.APPENDED, { notice: !result.error });
  }

  function open() {
    const listening = new AbortController();
    const { signal } = listening;
    const on = (target, type, handler, options) => target.addEventListener(type, handler, { signal, ...options });
    const items = new Map(); // pageId -> { li, thumb, canvas, number, buttons, page, key, near }
    let selected = viewer.currentPlace().pageId;
    let message = appending ? MSG.PREPARING : '';
    let shown = null;
    let painting = null; // { task } der laufenden Miniatur
    let drag = null;
    let dragged = false; // das Loslassen nach dem Ziehen ist kein Antippen
    let selecting = false; // «Auswählen»: Antippen markiert, statt zu springen
    const picked = new Set(); // pageId der markierten Seiten
    let anchor = null; // von hier reicht die Auswahl mit der Umschalttaste

    const header = node('header', 'pages-header');
    node('h2', '', header).textContent = 'Seiten';
    const headerButton = (className, label, html, parent = header) => {
      const el = node('button', className, parent);
      el.setAttribute('aria-label', label);
      el.title = label;
      el.innerHTML = html;
      return el;
    };
    const undo = headerButton('pages-undo', 'Rückgängig', icon(UNDO));
    const closer = headerButton('pages-close', 'Schliessen', icon(CLOSE));
    const chooser = headerButton('pages-select', 'Mehrere Seiten auswählen', 'Auswählen');
    chooser.setAttribute('aria-pressed', 'false');
    const adder = headerButton('pages-append', 'PDF anhängen', 'PDF anhängen');
    // Leiste für die markierten Seiten; nur im Dokument, solange ausgewählt wird.
    const bulk = node('div', 'pages-bulk');
    bulk.setAttribute('role', 'toolbar');
    bulk.setAttribute('aria-label', 'Markierte Seiten');
    const count = node('span', 'pages-count', bulk);
    const everything = headerButton('pages-all', 'Alle Seiten markieren', 'Alle', bulk);
    const many = {};
    for (const [name, label, paths] of ACTIONS) {
      many[name] = headerButton(`pages-many-${name}`, `Markierte: ${label}`, icon(paths), bulk);
      many[name].dataset.many = name;
    }
    adder.disabled = appending;
    const input = node('input', '', header);
    Object.assign(input, { type: 'file', accept: 'application/pdf', hidden: true });
    const status = node('p', 'pages-status');
    status.setAttribute('role', 'status');
    const list = node('ol', 'pages-list');
    root.replaceChildren(header, status, list);
    root.hidden = false;

    // --- Miniaturen ---

    function geometry(page) {
      const { box: [x0, y0, x1, y1], rotation } = getPdfFor(page.docId).pageInfo(page.srcIndex);
      const turned = (rotation + page.addRotation) % 360;
      const [w, h] = turned % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
      const height = Math.min(MAX_HEIGHT, (WIDTH * h) / w);
      return { rotation: turned, width: (height * w) / h, height, points: w };
    }

    function release(item) {
      item.canvas.width = 0;
      item.canvas.height = 0;
      item.key = null;
    }

    const keyOf = ({ docId, srcIndex, addRotation }) => `${docId}|${srcIndex}|${addRotation}`;

    async function paint(item) {
      const { page } = item;
      const key = keyOf(page);
      const job = { item, task: null };
      painting = job;
      const canvas = document.createElement('canvas');
      try {
        const source = await getPdfFor(page.docId).pdf.getPage(page.srcIndex + 1);
        if (painting !== job) return;
        const { rotation, width, points } = geometry(page);
        const ratio = (width * Math.min(2, window.devicePixelRatio || 1)) / points;
        const viewport = source.getViewport({ scale: ratio / source.userUnit, rotation });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        job.task = source.render({ canvasContext: canvas.getContext('2d'), viewport });
        await job.task.promise;
        source.cleanup();
      } catch (error) {
        if (painting !== job) return;
        console.warn(error);
      }
      if (painting !== job) return;
      painting = null;
      if (items.get(page.id) === item && item.near && keyOf(item.page) === key) {
        item.key = key;
        canvas.style.cssText = item.canvas.style.cssText;
        item.canvas.replaceWith(canvas);
        release({ canvas: item.canvas });
        item.canvas = canvas;
      }
      pump();
    }

    function pump() {
      if (painting || signal.aborted) return;
      const next = [...list.children].map((li) => items.get(li.dataset.pageId))
        .find((item) => item?.near && item.key !== keyOf(item.page));
      if (next) paint(next);
    }

    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const item = items.get(target.dataset.pageId);
        if (!item) continue;
        item.near = isIntersecting;
        if (!isIntersecting) release(item);
      }
      pump();
    }, { root: list, rootMargin: '300px 0px' });

    // --- Liste ---

    function create(pageId) {
      const li = node('li');
      li.dataset.pageId = pageId;
      const thumb = node('button', 'page-thumb', li);
      const canvas = node('canvas', '', thumb);
      canvas.width = 0;
      canvas.height = 0;
      const number = node('span', 'page-number', thumb);
      const actions = node('div', 'page-actions', li);
      const buttons = {};
      for (const [name, label, paths] of ACTIONS) {
        const el = headerButton(`page-${name}`, label, icon(paths), actions);
        el.dataset.act = name;
        buttons[name] = el;
      }
      return { li, thumb, canvas, number, buttons, page: null, key: null, near: false };
    }

    function mark() {
      for (const pageId of [...picked]) if (!items.has(pageId)) picked.delete(pageId);
      for (const [pageId, { li, thumb }] of items) {
        if (pageId === selected) li.setAttribute('aria-current', 'true');
        else li.removeAttribute('aria-current');
        li.classList.toggle('picked', picked.has(pageId));
        if (selecting) thumb.setAttribute('aria-pressed', String(picked.has(pageId)));
        else thumb.removeAttribute('aria-pressed');
      }
      const total = items.size;
      count.textContent = `${picked.size} markiert`;
      const all = total > 0 && picked.size === total;
      everything.textContent = all ? 'Keine' : 'Alle';
      everything.setAttribute('aria-label', all ? 'Markierung aufheben' : 'Alle Seiten markieren');
      for (const [name, el] of Object.entries(many)) el.disabled = picked.size === 0 || (name === 'delete' && all);
      many.delete.title = all ? MSG.KEEP_ONE : 'Markierte: Löschen';
    }

    function setSelecting(on) {
      selecting = on;
      if (!on) picked.clear();
      anchor = null;
      root.classList.toggle('selecting', on);
      chooser.textContent = on ? 'Fertig' : 'Auswählen';
      chooser.setAttribute('aria-pressed', String(on));
      if (on) header.after(bulk);
      else bulk.remove();
      mark();
    }

    // range: alles von der zuletzt angetippten Seite bis zu dieser.
    function pick(pageId, range) {
      const ids = store.get().pages.map(({ id }) => id);
      if (range && ids.includes(anchor)) {
        const [from, to] = [ids.indexOf(anchor), ids.indexOf(pageId)].sort((a, b) => a - b);
        for (const id of ids.slice(from, to + 1)) picked.add(id);
      } else if (picked.has(pageId)) picked.delete(pageId);
      else picked.add(pageId);
      anchor = pageId;
      mark();
    }

    function sync() {
      const { pages } = store.get();
      undo.disabled = !store.canUndo();
      status.textContent = message || (pages.length === 1 ? MSG.LAST_PAGE : '');
      if (pages === shown) return;
      // Fällt die gewählte Seite weg, rückt ihre Nachbarin nach.
      if (!pages.some(({ id }) => id === selected)) {
        const at = shown?.findIndex(({ id }) => id === selected) ?? 0;
        selected = pages[Math.max(0, Math.min(at, pages.length - 1))].id;
      }
      shown = pages;
      const focused = root.contains(document.activeElement) ? document.activeElement : null;
      const focusedRow = focused?.closest('li');
      const focusedAt = focusedRow ? [...list.children].indexOf(focusedRow) : -1;
      const wanted = new Set(pages.map(({ id }) => id));
      for (const [pageId, item] of items) {
        if (wanted.has(pageId)) continue;
        observer.unobserve(item.li);
        release(item);
        item.li.remove();
        items.delete(pageId);
      }
      pages.forEach((page, i) => {
        let item = items.get(page.id);
        const fresh = !item;
        if (fresh) items.set(page.id, item = create(page.id));
        if (item.page !== page) {
          if (item.page && keyOf(item.page) !== keyOf(page)) release(item);
          item.page = page;
          const { width, height } = geometry(page);
          Object.assign(item.canvas.style, { width: `${width}px`, height: `${height}px` });
        }
        item.number.textContent = i + 1;
        item.thumb.setAttribute('aria-label', `Seite ${i + 1}`);
        item.buttons.up.disabled = i === 0;
        item.buttons.down.disabled = i === pages.length - 1;
        item.buttons.delete.disabled = pages.length === 1;
        item.buttons.delete.title = pages.length === 1 ? MSG.LAST_PAGE : 'Löschen';
        if (list.children[i] !== item.li) list.insertBefore(item.li, list.children[i] ?? null);
        if (fresh) observer.observe(item.li);
      });
      mark();
      // Umhängen nimmt den Fokus: er wandert mit der Seite.
      if (focused && document.activeElement !== focused) {
        const row = focusedRow?.isConnected ? focusedRow : list.children[Math.min(focusedAt, pages.length - 1)];
        const act = focused.dataset.act;
        const same = row?.querySelector(act ? `[data-act="${act}"]` : '.page-thumb');
        const other = row?.querySelector(act === 'up' ? '[data-act="down"]' : '[data-act="up"]');
        (same && !same.disabled ? same : other)?.focus({ preventScroll: true });
      }
      pump();
    }

    function reveal(pageId) {
      const li = items.get(pageId)?.li;
      if (li) list.scrollTop = li.offsetTop - (list.clientHeight - li.offsetHeight) / 2;
    }

    const indexOf = (pageId) => store.get().pages.findIndex(({ id }) => id === pageId);

    function act(name, pageId) {
      commit();
      message = '';
      if (name === 'left' || name === 'right') store.dispatch({ type: 'rotatePage', pageId, by: name === 'left' ? -90 : 90 });
      else if (name === 'delete') store.dispatch({ type: 'removePage', pageId });
      else store.dispatch({ type: 'movePage', pageId, toIndex: indexOf(pageId) + (name === 'up' ? -1 : 1) });
    }

    // Dasselbe für alle markierten Seiten, zusammen ein Rückgängig-Schritt.
    function actMany(name) {
      const { pages } = store.get();
      const ids = pages.map(({ id }) => id).filter((id) => picked.has(id));
      if (ids.length === 0 || (name === 'delete' && ids.length === pages.length)) return;
      commit();
      message = '';
      batch += 1;
      const send = (action) => store.dispatch({ ...action, coalesceKey: `pages:${batch}` });
      if (name === 'left' || name === 'right') {
        for (const pageId of ids) send({ type: 'rotatePage', pageId, by: name === 'left' ? -90 : 90 });
      } else if (name === 'delete') {
        for (const pageId of ids) send({ type: 'removePage', pageId });
      } else {
        // Als Block um eine Stelle; wer am Rand oder an einer Markierten ansteht, bleibt.
        const step = name === 'up' ? -1 : 1;
        for (const pageId of name === 'up' ? ids : ids.toReversed()) {
          const now = store.get().pages;
          const to = indexOf(pageId) + step;
          if (to >= 0 && to < now.length && !picked.has(now[to].id)) send({ type: 'movePage', pageId, toIndex: to });
        }
      }
    }

    on(bulk, 'click', (event) => {
      const target = event.target.closest('button');
      if (target === everything) {
        const ids = store.get().pages.map(({ id }) => id);
        if (picked.size === ids.length) picked.clear();
        else for (const id of ids) picked.add(id);
        mark();
      } else if (target?.dataset.many) actMany(target.dataset.many);
    });
    on(chooser, 'click', () => setSelecting(!selecting));

    on(list, 'click', (event) => {
      const target = event.target.closest('button');
      const pageId = target?.closest('li').dataset.pageId;
      if (!target) return;
      if (target.dataset.act) {
        act(target.dataset.act, pageId);
      } else if (!dragged && (selecting || event.shiftKey || event.metaKey || event.ctrlKey)) {
        // Am Mac auch ohne «Auswählen»: mit Befehls- oder Umschalttaste anklicken.
        if (!selecting) {
          setSelecting(true);
          anchor = selected;
        }
        pick(pageId, event.shiftKey);
      } else if (!dragged) {
        selected = pageId;
        mark();
        viewer.scrollToPage(pageId);
        if (window.matchMedia(NARROW).matches) close();
      }
      dragged = false;
    });

    // --- Ziehen: mit der Maus sofort, mit dem Finger nach langem Drücken ---

    const clearDrop = () => {
      for (const { li } of items.values()) li.classList.remove('drop-before', 'drop-after');
    };

    function endDrag(drop) {
      if (!drag) return;
      const { timer, scroller, active, li, pageId, to, from } = drag;
      drag = null;
      clearTimeout(timer);
      clearInterval(scroller);
      if (!active) return;
      li.classList.remove('dragged');
      li.style.transform = '';
      clearDrop();
      if (drop && to !== from && indexOf(pageId) === from) {
        commit();
        message = '';
        store.dispatch({ type: 'movePage', pageId, toIndex: to });
      }
    }

    function follow() {
      const { li, startY, startScroll, y, from } = drag;
      li.style.transform = `translateY(${y - startY + list.scrollTop - startScroll}px)`;
      // Wohin: hinter alle anderen Zeilen, deren Mitte über dem Zeiger liegt.
      const others = [...list.children].filter((row) => row !== li);
      const to = others.filter((row) => {
        const { top, height } = row.getBoundingClientRect();
        return top + height / 2 < y;
      }).length;
      drag.to = to;
      clearDrop();
      if (to !== from) others[Math.min(to, others.length - 1)]?.classList.add(to < others.length ? 'drop-before' : 'drop-after');
    }

    function activate() {
      drag.active = true;
      dragged = true;
      drag.li.classList.add('dragged');
      drag.scroller = setInterval(() => {
        const { top, bottom } = list.getBoundingClientRect();
        const step = drag.y < top + EDGE ? -12 : drag.y > bottom - EDGE ? 12 : 0;
        if (!step) return;
        list.scrollTop += step;
        follow();
      }, 50);
    }

    on(list, 'pointerdown', (event) => {
      endDrag(false);
      dragged = false;
      const thumb = event.target.closest('.page-thumb');
      if (!thumb || !event.isPrimary || event.button > 0 || selecting) return;
      const li = thumb.closest('li');
      const { pageId } = li.dataset;
      const touch = event.pointerType === 'touch';
      const from = indexOf(pageId);
      drag = {
        li, pageId, touch, from, to: from, active: false, pointerId: event.pointerId,
        startX: event.clientX, startY: event.clientY, y: event.clientY, startScroll: list.scrollTop,
        timer: touch ? setTimeout(activate, LONG_PRESS_MS) : 0,
      };
    });
    on(window, 'pointermove', (event) => {
      if (drag?.pointerId !== event.pointerId) return;
      drag.y = event.clientY;
      if (!drag.active) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) <= MOVED) return;
        if (drag.touch) { // Wischen: die Liste scrollt
          endDrag(false);
          return;
        }
        activate();
      }
      follow();
    });
    on(window, 'pointerup', (event) => { if (drag?.pointerId === event.pointerId) endDrag(true); });
    on(window, 'pointercancel', (event) => { if (drag?.pointerId === event.pointerId) endDrag(false); });
    on(list, 'touchmove', (event) => { if (drag?.active && event.cancelable) event.preventDefault(); }, { passive: false });
    on(list, 'contextmenu', (event) => event.preventDefault());

    // --- Kopf ---

    on(undo, 'click', () => {
      commit();
      message = '';
      store.undo();
    });
    on(closer, 'click', () => close());
    on(adder, 'click', () => input.click());
    appended = ({ pageId, error }) => {
      adder.disabled = false;
      message = error ?? '';
      if (pageId) {
        selected = pageId; // das nächste kommt dahinter
        mark();
        reveal(pageId);
      }
      sync();
    };
    on(input, 'change', () => {
      const [file] = input.files;
      input.value = ''; // dieselbe Datei soll erneut wählbar sein
      if (!file) return;
      message = MSG.PREPARING;
      adder.disabled = true;
      sync();
      append(file, selected);
    });
    on(root, 'keydown', (event) => {
      // Entf soll hier kein ausgewähltes Element auf der Seite löschen.
      if (event.key === 'Delete' || event.key === 'Backspace') event.stopPropagation();
    });
    on(window, 'keydown', (event) => {
      if (event.key !== 'Escape' || event.target.closest?.('input, textarea, select, dialog')) return;
      if (selecting) setSelecting(false);
      else close();
    });

    const unsubscribe = store.subscribe(sync);
    sync();
    reveal(selected);
    closer.focus({ preventScroll: true });

    return () => {
      endDrag(false);
      listening.abort();
      unsubscribe();
      observer.disconnect();
      painting?.task?.cancel();
      painting = null;
      for (const item of items.values()) release(item);
      root.replaceChildren();
      root.classList.remove('selecting');
      root.hidden = true;
    };
  }

  function close() {
    session?.();
    session = null;
    button.setAttribute('aria-expanded', 'false');
  }

  button.setAttribute('aria-expanded', 'false');

  return {
    toggle() {
      if (session) {
        close();
        return;
      }
      commit();
      session = open();
      button.setAttribute('aria-expanded', 'true');
    },
    // Das Dokument wird geschlossen: ein laufendes Anhängen kommt nicht mehr an.
    destroy() {
      lifetime.abort();
      close();
    },
  };
}
