// Das Blatt nach der Fotoauswahl: Qualität, Ort, Raster und die Liste mit
// Miniatur, Bildunterschrift und Reihenfolge; danach der Fortschritt.
import { inspectImage, estimateBytes, QUALITY } from './images.js';
import { icon, isTouch } from './toolbar.js';
import { MSG } from './messages.js';

const GRIP = icon('<path d="M5 9h14M5 15h14"/>');
const REMOVE = icon('<path d="M6 6l12 12M18 6L6 18"/>');
const MAX_CAPTION = 140; // Zeichen, so viel bleibt in der Zeile lesbar
const EDGE = 48; // px vom Rand der Liste, ab da rollt sie beim Ziehen mit
const ROLL = 8; // px je Bild
// Byte, ab so viel in „Original“ warnt das Blatt. Beim Speichern liegen die Fotos
// rund viermal im Speicher (Dokument, gelesene und fertige Fassung, Datei), das sind
// dann über 300 MB. Wo ein iPhone wirklich abbricht, ist nicht gemessen.
const HEAVY = 80e6;

const megabytes = (bytes) => `ca. ${Math.max(0.1, bytes / 1e6).toFixed(1)} MB`;

// dialog: das <dialog> aus index.html.
// insert(choice, { signal, step(text, done, total) }) fügt ein und liefert die
//   Namen der Dateien, die doch unlesbar waren. choice: { files, captions,
//   quality, target: 'page'|'pages'|'frames', perPage }.
//   'frames': das Blatt wurde für Fotorahmen geöffnet, siehe add.
// onClose(text): Blatt zu; text nennt unlesbare Dateien, sonst ''.
export function createPhotoSheet(dialog, { insert, onClose }) {
  const part = (selector) => dialog.querySelector(selector);
  const list = part('#photo-list');
  const listening = new AbortController();
  const { signal } = listening;
  const choice = { quality: 'mittel', target: 'page', perPage: 2 };
  let session = null; // { items: [{ file, row, caption, size }], failed: [Name], reading, job }

  // --- Anzeige ---

  const unread = () => session.items.filter((item) => !item.size);
  const onPage = () => session.items.length === 1 && choice.target === 'page';

  function estimate(quality) {
    return session.items.reduce((sum, { file, size }) => (
      sum + estimateBytes(size.width, size.height, file.size, quality)), 0);
  }

  function failures() {
    const { failed } = session;
    return failed.length > 0 ? MSG.PHOTO_FAILED(failed.length, failed) : '';
  }

  function press(group, key, value) {
    for (const button of part(group).querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset[key] === String(value)));
    }
  }

  function render() {
    const { items, job } = session;
    const count = items.length;
    const reading = unread().length;
    const ready = count > 0 && reading === 0;
    part('#photo-title').textContent = count === 1 ? 'Foto einfügen' : `${count} Fotos einfügen`;
    part('#photo-form').hidden = Boolean(job);
    part('#photo-progress').hidden = !job;
    part('#photo-insert').disabled = !ready || Boolean(job);
    part('#photo-capture').hidden = !isTouch();
    part('#photo-target').hidden = count !== 1 || session.framed;
    part('#photo-grid').hidden = count < 2 || session.framed;
    press('#photo-quality', 'quality', choice.quality);
    press('#photo-target', 'target', choice.target);
    press('#photo-grid', 'grid', choice.perPage);
    for (const quality of Object.keys(QUALITY)) {
      part(`[data-quality="${quality}"] small`).textContent = ready ? megabytes(estimate(quality)) : '…';
    }
    part('#photo-total').textContent = ready ? `${megabytes(estimate(choice.quality))} insgesamt` : '';
    if (reading > 0) part('#photo-total').textContent = MSG.PHOTO_READING(count - reading + 1, count);
    const heavy = ready && choice.quality === 'original' && estimate('original') > HEAVY;
    const hint = heavy ? MSG.PHOTO_HEAVY : session.framed && count > 1 ? MSG.PHOTO_FRAMES : '';
    part('#photo-hint').textContent = hint;
    part('#photo-hint').hidden = !hint;
    for (const { caption } of items) caption.hidden = onPage() || session.framed;
    const text = failures();
    part('#photo-status').textContent = text;
    part('#photo-status').hidden = !text;
  }

  // --- Liste ---

  function remove(item) {
    session.items = session.items.filter((other) => other !== item);
    item.row.remove();
    if (item.thumb) URL.revokeObjectURL(item.thumb);
  }

  // Schiebt die Nachbarzeile über die gezogene hinweg statt umgekehrt: Diese muss
  // im Dokument bleiben, sonst meldet der Finger seine Bewegung nicht mehr.
  function shift(item, down) {
    const { items } = session;
    const from = items.indexOf(item);
    const other = items[from + (down ? 1 : -1)];
    if (!other) return false;
    if (down) item.row.before(other.row);
    else item.row.after(other.row);
    session.items = items.toSpliced(from, 1).toSpliced(from + (down ? 1 : -1), 0, item);
    return true;
  }

  function drag(item, event) {
    if (event.button > 0) return;
    event.preventDefault();
    const stop = new AbortController();
    const scroller = part('#photo-form');
    let y = event.clientY;
    item.row.classList.add('dragged');

    // Bis die Zeile unter dem Zeiger liegt.
    function follow() {
      for (;;) {
        const box = item.row.getBoundingClientRect();
        const next = item.row.nextElementSibling?.getBoundingClientRect();
        const previous = item.row.previousElementSibling?.getBoundingClientRect();
        if (next && y > box.bottom && y >= next.top + next.height / 2) shift(item, true);
        else if (previous && y < box.top && y <= previous.top + previous.height / 2) shift(item, false);
        else return;
      }
    }

    function roll() {
      if (stop.signal.aborted) return;
      const box = scroller.getBoundingClientRect();
      const before = scroller.scrollTop;
      if (y < box.top + EDGE) scroller.scrollTop -= ROLL;
      else if (y > box.bottom - EDGE) scroller.scrollTop += ROLL;
      if (scroller.scrollTop !== before) follow();
      requestAnimationFrame(roll);
    }

    function end(ev) {
      if (ev.pointerId !== event.pointerId) return;
      stop.abort();
      item.row.classList.remove('dragged');
    }

    const options = { signal: AbortSignal.any([stop.signal, signal]) };
    window.addEventListener('pointermove', (ev) => {
      if (ev.pointerId !== event.pointerId) return;
      y = ev.clientY;
      follow();
    }, options);
    window.addEventListener('pointerup', end, options);
    window.addEventListener('pointercancel', end, options);
    requestAnimationFrame(roll);
  }

  function addRow(file) {
    const row = document.createElement('li');
    const button = (className, label, html) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = className;
      el.title = label;
      el.setAttribute('aria-label', `${label}: ${file.name}`);
      el.innerHTML = html;
      return el;
    };
    const handle = button('photo-handle', 'Verschieben', GRIP);
    const discard = button('photo-remove', 'Entfernen', REMOVE);
    const thumb = document.createElement('div');
    thumb.className = 'photo-thumb';
    const name = document.createElement('span');
    name.className = 'photo-name';
    name.textContent = file.name;
    const caption = document.createElement('input');
    Object.assign(caption, {
      type: 'text', className: 'photo-caption', placeholder: 'Bildunterschrift', maxLength: MAX_CAPTION, autocomplete: 'off',
    });
    caption.setAttribute('aria-label', `Bildunterschrift: ${file.name}`);
    const words = document.createElement('div');
    words.className = 'photo-words';
    words.append(name, caption);
    row.append(handle, thumb, words, discard);
    const item = { file, row, caption, size: null, thumb: null };

    handle.addEventListener('pointerdown', (event) => drag(item, event));
    // touch-action allein genügt in Safari nicht immer.
    handle.addEventListener('touchstart', (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
    handle.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      if (shift(item, event.key === 'ArrowDown')) row.scrollIntoView({ block: 'nearest' });
    });
    discard.addEventListener('click', () => {
      remove(item);
      render();
    });
    list.append(row);
    return item;
  }

  // Liest die neuen Fotos, eines nach dem anderen.
  async function read(mine) {
    if (mine.reading) return;
    mine.reading = true;
    for (let [item] = unread(); item; [item] = unread()) {
      try {
        const { width, height, thumb } = await inspectImage(item.file);
        if (session !== mine) return;
        if (!mine.items.includes(item)) continue; // inzwischen entfernt
        item.size = { width, height };
        item.thumb = URL.createObjectURL(thumb);
        item.row.querySelector('.photo-thumb').style.backgroundImage = `url(${item.thumb})`;
      } catch (error) {
        if (session !== mine) return;
        if (!mine.items.includes(item)) continue;
        console.warn(error);
        mine.failed.push(item.file.name);
        remove(item);
      }
      render();
    }
    mine.reading = false;
    if (mine.items.length === 0 && mine.failed.length > 0) finish(failures());
  }

  // --- Ablauf ---

  function close() {
    session?.job?.abort();
    session?.items.forEach(remove);
    session = null;
    if (dialog.open) dialog.close();
  }

  function finish(text = '') {
    close();
    onClose(text);
  }

  // Während der Verarbeitung nur diese, sonst das ganze Blatt.
  function cancel() {
    if (!session) return;
    if (session.job) session.job.abort();
    else finish();
  }

  async function start() {
    const mine = session;
    const job = new AbortController();
    mine.job = job;
    const step = (text, done, total) => {
      if (job.signal.aborted) return;
      part('#photo-step').textContent = text;
      Object.assign(part('#photo-bar'), { max: total, value: done });
    };
    step('', 0, 1);
    render();
    try {
      const failed = await insert({
        files: mine.items.map(({ file }) => file),
        captions: mine.items.map(({ caption }) => caption.value.trim()),
        quality: choice.quality,
        target: mine.framed ? 'frames' : onPage() ? 'page' : 'pages',
        perPage: mine.items.length === 1 ? 1 : choice.perPage,
      }, { signal: job.signal, step });
      if (session !== mine) return;
      mine.failed.push(...failed);
      mine.job = null;
      finish(failures());
    } catch (error) {
      if (session !== mine) return;
      mine.job = null;
      render();
      if (job.signal.aborted) return;
      console.warn(error);
      part('#photo-status').textContent = MSG.PHOTO_NOT_INSERTED;
      part('#photo-status').hidden = false;
    }
  }

  const on = (target, type, handler) => target.addEventListener(type, handler, { signal });
  for (const [group, key, name] of [['#photo-quality', 'quality', 'quality'], ['#photo-target', 'target', 'target'], ['#photo-grid', 'grid', 'perPage']]) {
    for (const button of part(group).querySelectorAll('button')) {
      on(button, 'click', () => {
        const value = button.dataset[key];
        choice[name] = name === 'perPage' ? Number(value) : value;
        render();
      });
    }
  }
  on(part('#photo-insert'), 'click', start);
  on(part('#photo-cancel'), 'click', cancel);
  // Escape.
  on(dialog, 'cancel', (event) => {
    event.preventDefault();
    cancel();
  });
  on(dialog, 'close', () => { if (!dialog.open && session) finish(); });

  return {
    // Öffnet das Blatt mit diesen Dateien oder hängt sie an die Liste an.
    // framed: die Fotos kommen in die Fotorahmen des Formulars.
    add(files, { framed = false } = {}) {
      if (files.length === 0 || session?.job) return;
      session ??= { items: [], failed: [], reading: false, job: null, framed };
      session.items.push(...files.map(addRow));
      render();
      if (!dialog.open) {
        dialog.showModal();
        dialog.focus(); // sonst öffnet ein Textfeld die Tastatur
      }
      read(session);
    },

    destroy() {
      close();
      listening.abort();
    },
  };
}
