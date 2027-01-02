// Unterschrift und Kürzel: das Blatt mit den gemerkten Unterschriften und der
// Zeichenfläche, das Platzieren und die Darstellung auf der Seite.
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { fitRect } from '../coords.js';
import { boundsOf } from '../export/pdfops.js';
import { normalizeInk, svgPath } from '../ink.js';
import { turnOf, turnBox, turnAttribute } from '../turn.js';
import { listSignatures, saveSignature, deleteSignature } from '../storage.js';
import { grayImage } from '../images.js';
import { inkAlpha, inkBox, inkPng, paintInk, STRENGTH } from '../sigphoto.js';
import { MSG } from '../messages.js';

const PLACE_WIDTH = 160; // pt
const PEN = 2.5; // px auf der Zeichenfläche
const STEP = 1; // px, dichtere Punkte bringen nichts
const COLORS = { black: [0, 0, 0], blue: [0, 0.2, 0.7] };
const PHOTO_SIDE = 1400; // px, längste Seite, auf der die Unterschrift aus dem Foto gesucht wird
const TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" '
  + 'stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9.500 7V4.500h5V7M6.500 7l1 13h9l1-13M10.500 11v5.500M13.500 11v5.500"/></svg>';

// Was sich nicht merken liess (privater Modus, Speicher voll oder gesperrt),
// bleibt bis zum Neuladen wählbar, auch im nächsten Dokument.
const unsaved = [];

const pen = (color, width) => ({
  fill: 'none', stroke: cssColor(color), 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
});

// Die normierten Striche von ink im Rahmen box.
const inkPaths = (ink, { left, top, width, height }) => ink.strokes.map((stroke) => svg('path', {
  d: svgPath(stroke.map(([u, v]) => [left + u * width, top + v * height])),
  ...pen(ink.color, ink.pen * width),
}));

const boxOf = ([x0, y0, x1, y1]) => ({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 });
// Viele Formulare haben statt eines Unterschriftsfelds ein Textfeld dieses Namens.
const SIGN_NAME = /(^|[^a-z])sign|signatur|unterschrift|visum/i;
const signable = (field) => field.kind === 'signature'
  || (field.kind === 'text' && SIGN_NAME.test(`${field.name} ${field.tooltip}`));

// Die Zeichenfläche: sammelt Striche in CSS-Pixeln. onChange nach jeder Änderung.
function createPad(root, { signal, onChange }) {
  const canvas = svg('svg', { 'aria-hidden': 'true' });
  root.replaceChildren(canvas);
  let strokes = [];
  let active = null; // { id, type, points, path }
  let color = COLORS.black;

  const at = (event) => {
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  function drop() {
    if (!active) return;
    active.path.remove();
    strokes = strokes.filter((points) => points !== active.points);
    active = null;
    onChange();
  }

  function down(event) {
    if (event.button > 0) return;
    // Ein Strich zur Zeit. Liegt schon die Hand auf, hat der Stift Vorrang.
    if (active) {
      if (event.pointerType !== 'pen' || active.type !== 'touch') return;
      drop();
    }
    event.preventDefault();
    try {
      root.setPointerCapture(event.pointerId);
    } catch (error) {
      console.warn(error); // Zeiger schon wieder weg
    }
    const points = [at(event)];
    const path = svg('path', { d: svgPath(points), ...pen(color, PEN) });
    canvas.append(path);
    strokes.push(points);
    active = { id: event.pointerId, type: event.pointerType, points, path };
    onChange();
  }

  function move(event) {
    if (active?.id !== event.pointerId) return;
    // Der Apple Pencil meldet mehr Punkte, als es Ereignisse gibt.
    const batch = event.getCoalescedEvents?.() ?? [];
    for (const one of batch.length > 0 ? batch : [event]) {
      const [x, y] = at(one);
      const [lastX, lastY] = active.points.at(-1);
      if (Math.hypot(x - lastX, y - lastY) >= STEP) active.points.push([x, y]);
    }
    active.path.setAttribute('d', svgPath(active.points));
    onChange();
  }

  const on = (type, handler, options) => root.addEventListener(type, handler, { signal, ...options });
  on('pointerdown', down);
  on('pointermove', move);
  on('pointerup', (event) => { if (active?.id === event.pointerId) active = null; });
  on('pointercancel', (event) => { if (active?.id === event.pointerId) drop(); });
  // Ging das Loslassen verloren, darf der Strich nicht alle weiteren sperren.
  on('lostpointercapture', (event) => {
    if (event.target === root && active?.id === event.pointerId) active = null;
  });
  // Safari scrollt und zoomt trotz touch-action, wenn man das nicht verhindert.
  for (const type of ['touchstart', 'touchmove']) {
    on(type, (event) => { if (event.cancelable) event.preventDefault(); }, { passive: false });
  }

  return {
    ink: () => normalizeInk(strokes, PEN),
    clear() {
      strokes = [];
      active = null;
      canvas.replaceChildren();
      onChange();
    },
    setColor(next) {
      color = next;
      for (const path of canvas.children) path.setAttribute('stroke', cssColor(color));
    },
  };
}

// dialog: das <dialog> aus index.html; fields: wie readFields. onHint(text) zeigt
// den Hinweis zum Platzieren ('' nimmt ihn weg), onNotice(text) eine Mitteilung,
// onDone() wechselt zurück zur Hand.
// Liefert { open(), sign(field), reset(), destroy() }.
export function createSignatureTool({ viewer, store, overlay, dialog, fields, onHint, onNotice, onDone }) {
  const part = (selector) => dialog.querySelector(selector);
  const listening = new AbortController();
  const { signal } = listening;
  const on = (selector, type, handler) => part(selector).addEventListener(type, handler, { signal });

  let chosen = null; // wartet auf den Tipp, der sie platziert
  let session = null; // { field, saved }: das offene Blatt
  let request = 0; // nur das jüngste Vorhaben gilt
  let color = 'black';
  let pressed = null;
  let photo = null; // Unterschrift aus einem Foto: { gray, width, height, alpha, box }
  const urls = new Map(); // imageId -> Adresse des Bilds einer Unterschrift aus einem Foto
  const urlOf = (key, bytes) => {
    if (!urls.has(key)) urls.set(key, URL.createObjectURL(new Blob([bytes], { type: 'image/png' })));
    return urls.get(key);
  };

  const ready = () => (photo ? Boolean(photo.box) : Boolean(pad.ink()));
  const pad = createPad(part('#sig-pad'), {
    signal,
    onChange: () => { part('#sig-accept').disabled = !ready(); },
  });

  // --- Aus einem Foto ---

  // Zeigt, was vom Foto als Unterschrift bleibt, in der gewählten Farbe.
  function showPhoto() {
    part('#sig-pad').hidden = Boolean(photo);
    part('#sig-photo-view').hidden = !photo;
    if (photo) {
      photo.alpha = inkAlpha(photo.gray, photo.width, photo.height, Number(part('#sig-strength').value));
      photo.box = inkBox(photo.alpha, photo.width, photo.height);
      const canvas = part('#sig-photo-canvas');
      if (photo.box) paintInk(canvas, photo.alpha, photo.width, photo.box, COLORS[color]);
      else canvas.width = 0;
      status(photo.box ? '' : MSG.SIGNATURE_NO_INK);
    }
    part('#sig-accept').disabled = !ready();
  }

  async function readPhoto(file) {
    const mine = session;
    status('');
    let read;
    try {
      read = await grayImage(file, PHOTO_SIDE);
    } catch (error) {
      console.warn(error);
      if (session === mine) status(MSG.SIGNATURE_NO_PHOTO);
      return;
    }
    if (session !== mine || !mine) return;
    photo = read;
    part('#sig-strength').value = STRENGTH;
    showPhoto();
  }

  function dropPhoto() {
    photo = null;
    part('#sig-photo-canvas').width = 0;
    part('#sig-pad').hidden = false;
    part('#sig-photo-view').hidden = true;
  }

  // --- Platzieren ---

  // box: Rahmen am Bildschirm in CSS-Pixeln der Seite.
  function add(record, pageId, transform, { left, top, width, height }) {
    const rect = boundsOf([transform.toPdf([left, top]), transform.toPdf([left + width, top + height])]);
    const imageId = `ink-${record.id}`;
    const coalesceKey = newId('sign'); // Bild und Element sind ein Rückgängig-Schritt
    if (!store.get().images[imageId]) {
      const { strokes, color: ink, pen: nib, width: w, height: h } = record;
      // Aus einem Foto: ein Bild mit durchsichtigem Grund, sonst die Striche.
      const image = record.png
        ? { mime: 'image/png', bytes: record.png, width: w, height: h }
        : { mime: 'application/x-ink', strokes, color: ink, pen: nib, width: w, height: h };
      store.dispatch({ type: 'addImage', id: imageId, image, coalesceKey });
    }
    const element = { id: newId('el'), pageId, type: 'signature', rect, imageId, rotation: transform.rotation };
    store.dispatch({ type: 'addElement', element, coalesceKey });
    chosen = null;
    onHint('');
    onDone(); // mit der Hand lässt sie sich gleich verschieben
    overlay.select(element.id);
  }

  // 160 pt breit um den Tipp herum, aber ganz auf der Seite.
  function placeAt(record, pageId, point) {
    const transform = viewer.transformFor(pageId);
    const wanted = PLACE_WIDTH * transform.scale;
    const tall = wanted * (record.height / record.width);
    const shrink = Math.min(1, transform.width / wanted, transform.height / tall);
    const [width, height] = [wanted * shrink, tall * shrink];
    const [x, y] = transform.toScreen(point);
    const clamp = (value, most) => Math.max(0, Math.min(value, most));
    add(record, pageId, transform, {
      left: clamp(x - width / 2, transform.width - width),
      top: clamp(y - height / 2, transform.height - height),
      width,
      height,
    });
  }

  // Ein Textfeld als Unterschriftsfeld: die Unterschrift steht auf seiner
  // Grundlinie und darf nach oben so hoch hinausragen, wie das Feld hoch ist.
  function intoField(record, field) {
    const page = store.get().pages.find((p) => p.docId === 'd1' && p.srcIndex === field.pageIndex);
    const transform = page && viewer.transformFor(page.id);
    if (!transform) return;
    const { left, top, width, height } = transform.rectToScreen(field.rect);
    const above = field.kind === 'text' ? Math.min(height, top) : 0;
    add(record, page.id, transform, boxOf(fitRect(record.width, record.height, [left, top - above, left + width, top + height])));
  }

  function fieldAt([x, y], pageId) {
    const page = store.get().pages.find(({ id }) => id === pageId);
    if (page?.docId !== 'd1') return null;
    return fields.find((field) => {
      const [x0, y0, x1, y1] = field.rect;
      return signable(field) && !field.readOnly && field.pageIndex === page.srcIndex
        && x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) && y <= Math.max(y0, y1);
    }) ?? null;
  }

  // --- Das Blatt ---

  function view(name) {
    part('#sig-choose').hidden = name !== 'choose';
    part('#sig-draw').hidden = name !== 'draw';
    part('#signature-title').textContent = name === 'choose' ? 'Unterschrift wählen' : 'Neue Unterschrift';
    if (!dialog.open) dialog.showModal();
    dialog.focus(); // sonst öffnet das Namensfeld die Tastatur
  }

  function draw() {
    const taken = session.saved.some(({ name }) => name === 'Unterschrift');
    part('#sig-name').value = taken ? 'Kürzel' : 'Unterschrift';
    view('draw');
    dropPhoto();
    pad.clear();
  }

  // Nimmt das Blatt zu und vergisst es; liefert, wofür es offen war.
  function close() {
    const was = session;
    session = null;
    was?.saving?.abort(); // wer abbricht, will nichts gemerkt haben
    dropPhoto();
    if (dialog.open) dialog.close();
    return was;
  }

  function abort() {
    if (close()) onDone();
  }

  function use(record, keptIt = true) {
    const { field } = close();
    if (field) {
      intoField(record, field);
      return;
    }
    chosen = record;
    if (keptIt) onHint(MSG.SIGNATURE_PLACE);
  }

  // Meldung im Blatt; dahinter läge sie unter dem Schleier.
  function status(text) {
    part('#sig-status').textContent = text;
    part('#sig-status').hidden = !text;
  }

  function list() {
    part('#sig-list').replaceChildren(...session.saved.map((record) => {
      const item = document.createElement('li');
      const pick = document.createElement('button');
      pick.type = 'button';
      pick.className = 'sig-pick';
      const name = document.createElement('span');
      name.textContent = record.name;
      const whole = { left: 0, top: 0, width: record.width, height: record.height };
      if (record.png) {
        const image = document.createElement('img');
        image.alt = '';
        image.src = urlOf(`list-${record.id}`, record.png);
        pick.append(image, name);
      } else {
        pick.append(svg('svg', { viewBox: `0 0 ${record.width} ${record.height}`, 'aria-hidden': 'true' },
          ...inkPaths(record, whole)), name);
      }
      pick.addEventListener('click', () => use(record));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'sig-delete';
      remove.title = `${record.name} löschen`;
      remove.setAttribute('aria-label', remove.title);
      remove.innerHTML = TRASH;
      remove.addEventListener('click', () => forget(record));
      item.append(pick, remove);
      return item;
    }));
  }

  async function forget(record) {
    const mine = session;
    status('');
    if (unsaved.includes(record)) {
      unsaved.splice(unsaved.indexOf(record), 1);
    } else {
      try {
        await deleteSignature(record.id);
      } catch (error) {
        console.warn(error);
        if (session === mine) status(MSG.SIGNATURE_NOT_DELETED);
        return;
      }
    }
    if (session !== mine) return;
    mine.saved = mine.saved.filter(({ id }) => id !== record.id);
    list();
    if (mine.saved.length === 0) draw();
  }

  async function accept() {
    if (!session || !ready()) return;
    const mine = session;
    part('#sig-accept').disabled = true; // kein zweites Mal
    const ink = photo
      ? { png: await inkPng(photo.alpha, photo.width, photo.box, COLORS[color]), width: photo.box.w, height: photo.box.h }
      : pad.ink();
    if (session !== mine) return;
    const record = { name: part('#sig-name').value.trim() || 'Unterschrift', color: COLORS[color], ...ink };
    let kept = true;
    mine.saving = new AbortController();
    try {
      record.id = await saveSignature(record, mine.saving.signal);
    } catch (error) {
      console.warn(error);
      kept = false;
    }
    if (session !== mine) return; // abgebrochen
    if (!kept) {
      record.id = newId('unsaved');
      unsaved.push(record);
    }
    if (!kept) onNotice(MSG.SIGNATURE_NOT_KEPT);
    use(record, kept);
  }

  // field: das angetippte Unterschriftsfeld oder null.
  async function start(field) {
    request += 1;
    const mine = request;
    chosen = null;
    onHint('');
    let failed = false;
    const stored = await listSignatures().catch((error) => {
      console.warn(error);
      failed = true;
      return [];
    });
    if (mine !== request) return;
    const saved = [...stored, ...unsaved];
    // Ohne gelesenen Speicher ist „die einzige“ nicht sicher die gemeinte.
    if (field && !failed && saved.length === 1) {
      intoField(saved[0], field);
      return;
    }
    session = { field, saved };
    status(failed ? MSG.SIGNATURE_NOT_READ : '');
    list();
    if (saved.length === 0) draw();
    else view('choose');
  }

  function reset() {
    request += 1;
    chosen = null;
    close();
    onHint('');
  }

  for (const button of dialog.querySelectorAll('[data-ink]')) {
    const choose = () => {
      color = button.dataset.ink;
      for (const other of dialog.querySelectorAll('[data-ink]')) {
        other.setAttribute('aria-pressed', String(other === button));
      }
      pad.setColor(COLORS[color]);
      if (photo) showPhoto();
    };
    button.addEventListener('click', choose, { signal });
    if (button.dataset.ink === color) choose();
  }
  on('#sig-new', 'click', () => {
    status('');
    draw();
  });
  on('#sig-clear', 'click', () => {
    dropPhoto();
    status('');
    pad.clear();
  });
  on('#sig-photo', 'click', () => part('#sig-photo-file').click());
  on('#sig-photo-file', 'change', () => {
    const [file] = part('#sig-photo-file').files;
    part('#sig-photo-file').value = ''; // dasselbe Foto soll erneut wählbar sein
    if (file) readPhoto(file);
  });
  on('#sig-strength', 'input', showPhoto);
  on('#sig-accept', 'click', accept);
  on('#sig-cancel', 'click', abort);
  on('#sig-cancel-choose', 'click', abort);
  // Escape.
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); abort(); }, { signal });
  dialog.addEventListener('close', () => { if (!dialog.open) abort(); }, { signal });

  overlay.registerDrawer('signature', (el, transform) => {
    const image = store.get().images[el.imageId];
    const area = transform.rectToScreen(el.rect);
    const { left: x, top: y, width, height } = area;
    // Eingepasst wie beim Erstellen, dann mit der Seite gedreht.
    const turn = turnOf(el, transform);
    const centre = [x + width / 2, y + height / 2];
    const frame = turnBox(area, turn, centre);
    const corners = [frame.left, frame.top, frame.left + frame.width, frame.top + frame.height];
    // Aus einem Foto: das Bild, eingepasst wie die Striche.
    const paths = !image ? [] : image.bytes
      ? [svg('image', { href: urlOf(el.imageId, image.bytes), x: frame.left, y: frame.top, width: frame.width, height: frame.height })]
      : inkPaths(image, boxOf(fitRect(image.width, image.height, corners)));
    return svg('g', {},
      svg('rect', { class: 'bounds', x, y, width, height }),
      svg('rect', { class: 'hit', x, y, width, height }),
      svg('g', { transform: turnAttribute(turn, centre) }, ...paths));
  }, { lockable: true });

  overlay.registerTool('signature', {
    cursor: 'crosshair',
    onDown(pt, pageId, event, id) { pressed = { pt, pageId, id }; },
    onUp() {
      const { pt, pageId, id } = pressed;
      if (store.get().elements.find((el) => el.id === id)?.type === 'signature') {
        reset();
        onDone();
        overlay.select(id);
      } else if (!chosen) {
        start(fieldAt(pt, pageId));
      } else {
        const field = fieldAt(pt, pageId);
        if (field) intoField(chosen, field);
        else placeAt(chosen, pageId, pt);
      }
    },
  });

  return {
    open: () => start(null),
    sign: (field) => start(field),
    reset,
    destroy() {
      reset();
      listening.abort();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    },
  };
}
