// Anzeige: lädt PDFs mit pdf.js, zeichnet die sichtbaren Seiten und zoomt.
import { getDocument, GlobalWorkerOptions, AnnotationMode } from '../vendor/pdfjs/pdf.min.mjs';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeTransform } from './coords.js';
import { MAX_CANVAS_PIXELS, planRender } from './renderplan.js';
import { keepPlace } from './place.js';
import { rotationOf } from './turn.js';
import { MSG } from './messages.js';

// Relativ zu dieser Datei, damit es auch unter einem Unterpfad läuft.
GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;
const QUIET_MS = 150; // Ruhe nach Scrollen/Zoomen, bevor der scharfe Ausschnitt neu gezeichnet wird
const AHEAD = '150%'; // so weit über und unter dem Fenster wird schon gezeichnet
const SHARP_AROUND = 1.6; // um so viel grösser als das Fenster darf der scharfe Ausschnitt sein
const AT_ONCE = 2; // Seiten, die gleichzeitig gezeichnet werden
const PREVIEW_PIXELS = 200_000; // so grob bleibt eine Seite ausser Sicht stehen
const PREVIEWS = 40; // für so viele Seiten
const PADDING = 8; // wie .pages in app.css
const SVG_NS = 'http://www.w3.org/2000/svg';

const openError = (code, cause) => Object.assign(new Error(`${code}: PDF nicht lesbar`, { cause }), { code });

// Gespeichert wird mit pdf-lib. Was pdf-lib nicht oder anders liest als pdf.js,
// liesse sich erst nach getaner Arbeit nicht speichern: lieber gleich ablehnen.
// Auch PDFs, die pdf.js ohne Passwort anzeigt, können verschlüsselt sein
// (Besitzer-Passwort). pdf-lib verändert bytes nicht, eine Kopie ist unnötig.
async function readSource(bytes, pageCount) {
  let source;
  try {
    source = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (!source.isEncrypted && source.getPageCount() !== pageCount) {
      throw new Error(`${source.getPageCount()} statt ${pageCount} Seiten`);
    }
  } catch (error) {
    throw openError('UNSAVABLE', error);
  }
  if (source.isEncrypted) throw openError('PROTECTED');
  return source;
}

// Liefert { pdf, pageCount, pageInfo(i) -> { box, rotation, userUnit } }, mit keepSource auch source: dasselbe
// PDF in pdf-lib, zum einmaligen Lesen (es braucht viel Speicher).
// Wirft Fehler mit code 'NOT_PDF', 'PASSWORD', 'XFA', 'PROTECTED' oder 'UNSAVABLE'.
export async function openPdf(bytes, { keepSource = false } = {}) {
  // pdf.js übergibt den Puffer an den Worker, er wäre danach leer: Kopie geben.
  const task = getDocument({ data: new Uint8Array(bytes), enableXfa: true });
  try {
    const pdf = await task.promise;
    if (pdf.isPureXfa) throw openError('XFA');
    if (pdf.numPages === 0) throw openError('NOT_PDF');
    const source = await readSource(bytes, pdf.numPages);
    const turns = source.getPages().map(rotationOf);
    const infos = await Promise.all(turns.map(async (rotation, i) => {
      const page = await pdf.getPage(i + 1);
      return { box: [...page.view], rotation, userUnit: page.userUnit };
    }));
    return { pdf, pageCount: infos.length, pageInfo: (i) => infos[i], ...(keepSource && { source }) };
  } catch (error) {
    await task.destroy();
    if (['XFA', 'NOT_PDF', 'PROTECTED', 'UNSAVABLE'].includes(error.code)) throw error;
    throw openError(error.name === 'PasswordException' ? 'PASSWORD' : 'NOT_PDF', error);
  }
}

function element(tag, className, parent) {
  const el = tag === 'svg' ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
  el.setAttribute('class', className);
  parent.append(el);
  return el;
}

// Ein Canvas mit Breite 0 gibt seinen Speicher sofort frei (wichtig auf iOS).
function freeCanvas(canvas) {
  canvas.width = 0;
  canvas.height = 0;
}

// getPdfFor(docId) liefert das Ergebnis von openPdf für dieses Dokument.
// hasInputs(docId): Liegen für dieses Dokument Eingaben über den Formularfeldern
// (siehe forms.js)? Dann zeichnet pdf.js deren Inhalt nicht mit.
export function createViewer(container, store, getPdfFor, { hasInputs = () => false } = {}) {
  const pagesEl = element('div', 'pages', container);
  const views = new Map(); // pageId -> Ansicht, siehe createView
  const renderedListeners = new Set();
  const scaleListeners = new Set();
  let scale = 1;
  let fitting = true; // folgt die Vergrösserung noch der Fensterbreite?
  let shownPages = null;
  let quietTimer = 0;
  let pinch = null; // laufende Zwei-Finger-Geste
  let lastTouch = -Infinity; // Zeitpunkt des letzten Touch-Ereignisses
  const waiting = new Set(); // Ansichten, deren Seite noch zu zeichnen ist
  let painting = 0; // laufende Aufträge aus waiting
  const previews = []; // Ansichten mit grober Vorschau, älteste zuerst

  // --- Seiten anlegen ---

  function createView(pageId) {
    const el = document.createElement('section');
    el.className = 'page';
    el.dataset.pageId = pageId;
    const base = element('canvas', 'base', el);
    const detail = element('canvas', 'detail', el);
    freeCanvas(base);
    freeCanvas(detail);
    element('div', 'textLayer', el);
    element('div', 'formLayer', el);
    element('svg', 'overlay', el);
    // base/detail: was gezeichnet ist (key) und was gerade entsteht (job).
    return { el, pageId, visible: false, base: {}, detail: {} };
  }

  const pageState = (pageId) => store.get().pages.find((page) => page.id === pageId);

  function geometry(page) {
    const info = getPdfFor(page.docId).pageInfo(page.srcIndex);
    return { box: info.box, rotation: (info.rotation + page.addRotation) % 360, userUnit: info.userUnit };
  }

  const transformOf = (page, at = scale) => makeTransform({ ...geometry(page), scale: at });

  function layout() {
    for (const page of store.get().pages) {
      const { width, height } = transformOf(page);
      const { style } = views.get(page.id).el;
      style.width = `${width}px`;
      style.height = `${height}px`;
    }
  }

  // Gleicht die Abschnitte mit den Seiten des Modells ab.
  function syncPages() {
    const { pages } = store.get();
    shownPages = pages;
    const wanted = new Set(pages.map((page) => page.id));
    for (const [pageId, view] of views) {
      if (wanted.has(pageId)) continue;
      observer.unobserve(view.el);
      release(view);
      view.el.remove();
      views.delete(pageId);
    }
    pages.forEach((page, i) => {
      let view = views.get(page.id);
      if (!view) {
        view = createView(page.id);
        views.set(page.id, view);
        observer.observe(view.el);
      }
      if (pagesEl.children[i] !== view.el) pagesEl.insertBefore(view.el, pagesEl.children[i] ?? null);
    });
    layout();
  }

  // --- Zeichnen ---

  function cancel(layer) {
    layer.job?.task?.cancel();
    layer.job = null;
  }

  function dropPreview(view) {
    const at = previews.indexOf(view);
    if (at >= 0) previews.splice(at, 1);
    view.preview = null;
    freeCanvas(view.el.querySelector('canvas.base'));
  }

  // Ersetzt die scharfe Seite durch ein kleines Bild von ihr: kommt sie wieder
  // ins Fenster, ist sofort etwas zu sehen. content: was das Bild zeigt.
  function keepPreview(view) {
    const sharp = view.el.querySelector('canvas.base');
    if (sharp.width === 0 || !view.content) {
      dropPreview(view);
      return;
    }
    if (view.preview !== view.content) {
      const shrink = Math.min(1, Math.sqrt(PREVIEW_PIXELS / (sharp.width * sharp.height)));
      const small = document.createElement('canvas');
      small.className = 'base';
      small.width = Math.max(1, Math.round(sharp.width * shrink));
      small.height = Math.max(1, Math.round(sharp.height * shrink));
      small.getContext('2d').drawImage(sharp, 0, 0, small.width, small.height);
      sharp.replaceWith(small);
      freeCanvas(sharp);
      view.preview = view.content;
    }
    const at = previews.indexOf(view);
    if (at >= 0) previews.splice(at, 1);
    previews.push(view);
    while (previews.length > PREVIEWS) dropPreview(previews[0]);
  }

  // Gibt die Canvas und die Daten frei, die pdf.js zur Seite hält (Befehlsliste,
  // dekodierte Bilder).
  // keep: die Seite bleibt grob stehen, bis sie wieder scharf gezeichnet ist.
  function release(view, { keep = false } = {}) {
    const { page } = view;
    const tasks = [view.base.job?.task, view.detail.job?.task].filter(Boolean);
    waiting.delete(view);
    for (const name of ['base', 'detail']) {
      cancel(view[name]);
      view[name] = {};
    }
    freeCanvas(view.el.querySelector('canvas.detail'));
    if (keep) keepPreview(view);
    else dropPreview(view);
    if (!page) return;
    view.page = null;
    page.cleanup();
    // Solange ein abgebrochener Auftrag läuft, lehnt pdf.js das ab: wiederholen.
    if (tasks.length === 0) return;
    Promise.allSettled(tasks.map((task) => task.promise)).then(() => {
      if (!view.page) page.cleanup();
    });
  }

  // Eine weisse Seite sähe sonst aus wie eine leere. Beim nächsten Scrollen oder
  // Zoomen versucht es die Anzeige von selbst wieder.
  function showFailure(view, failed) {
    const shown = view.el.querySelector('.page-error');
    if (!failed) shown?.remove();
    else if (!shown) {
      const note = document.createElement('p');
      note.className = 'page-error';
      note.textContent = MSG.PAGE_FAILED;
      view.el.querySelector('canvas.detail').after(note);
    }
  }

  // Zeichnet in ein neues Canvas und tauscht es erst fertig ein (kein Flackern).
  // ratio: Canvas-Pixel je PDF-Punkt; offset: linke obere Ecke in Canvas-Pixeln.
  async function paint(view, name, key, { w, h }, ratio, offset, place) {
    const layer = view[name];
    if (layer.job?.key === key) return false;
    cancel(layer);
    const job = { key, task: null };
    layer.job = job;
    const pageInState = pageState(view.pageId);
    const canvas = document.createElement('canvas');
    try {
      const page = await getPdfFor(pageInState.docId).pdf.getPage(pageInState.srcIndex + 1);
      if (layer.job !== job) return false;
      view.page = page;
      canvas.className = name;
      canvas.width = w;
      canvas.height = h;
      const { rotation } = geometry(pageInState);
      job.task = page.render({
        canvasContext: canvas.getContext('2d'),
        viewport: page.getViewport({ scale: ratio / page.userUnit, rotation }),
        transform: [1, 0, 0, 1, -offset[0], -offset[1]],
        annotationMode: hasInputs(pageInState.docId) ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
      });
      await job.task.promise;
    } catch (error) {
      freeCanvas(canvas);
      if (layer.job !== job) return false;
      layer.job = null;
      if (error.name === 'RenderingCancelledException') return false;
      console.error(error);
      // Fehlt nur der scharfe Ausschnitt, ist die Seite trotzdem zu sehen.
      if (name === 'base') showFailure(view, true);
      return false;
    }
    if (layer.job !== job) {
      freeCanvas(canvas);
      return false;
    }
    layer.job = null;
    layer.key = key;
    place?.(canvas);
    const old = view.el.querySelector(`canvas.${name}`);
    old.replaceWith(canvas);
    freeCanvas(old);
    if (name === 'base') showFailure(view, false);
    return true;
  }

  // --- Ausschnitt für die Lupe ---

  const regionJobs = new Map(); // Canvas -> laufender Auftrag

  // Zeichnet den Ausschnitt um centre (PDF-Punkt) scharf in die Mitte von canvas,
  // in der aktuellen Drehung der Seite. pixelsPerPoint: Pixel des Canvas je Punkt.
  // Der Canvas behält sein Bild, bis das neue fertig ist. Liefert true, wenn
  // gezeichnet wurde; false, wenn ein neuerer Auftrag für denselben Canvas kam.
  async function renderRegion(pageId, centre, canvas, pixelsPerPoint) {
    const job = { task: null };
    regionJobs.get(canvas)?.task?.cancel();
    regionJobs.set(canvas, job);
    const current = () => regionJobs.get(canvas) === job;
    const work = document.createElement('canvas');
    try {
      const pageInState = pageState(pageId);
      if (!pageInState) return false;
      const page = await getPdfFor(pageInState.docId).pdf.getPage(pageInState.srcIndex + 1);
      if (!current()) return false;
      const shape = geometry(pageInState);
      const [x, y] = makeTransform({ ...shape, scale: pixelsPerPoint }).toScreen(centre);
      work.width = canvas.width;
      work.height = canvas.height;
      job.task = page.render({
        canvasContext: work.getContext('2d'),
        viewport: page.getViewport({ scale: pixelsPerPoint / page.userUnit, rotation: shape.rotation }),
        transform: [1, 0, 0, 1, canvas.width / 2 - x, canvas.height / 2 - y],
        annotationMode: hasInputs(pageInState.docId) ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
      });
      await job.task.promise;
      if (!current()) return false;
      const context = canvas.getContext('2d');
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(work, 0, 0);
      return true;
    } catch (error) {
      if (current() && error.name !== 'RenderingCancelledException') console.error(error);
      return false;
    } finally {
      freeCanvas(work);
      if (current()) regionJobs.delete(canvas);
    }
  }

  function visibleArea(view) {
    const outer = container.getBoundingClientRect();
    const inner = view.el.getBoundingClientRect();
    return { x: outer.left - inner.left, y: outer.top - inner.top, w: container.clientWidth, h: container.clientHeight };
  }

  function dropDetail(view) {
    cancel(view.detail);
    view.detail = {};
    freeCanvas(view.el.querySelector('canvas.detail'));
  }

  const sourceOf = (page, dpr) => [page.docId, page.srcIndex, page.addRotation, scale, dpr].join('|');

  // Die ganze Seite. Läuft auch während des Scrollens, siehe want().
  async function renderBase(view) {
    const page = pageState(view.pageId);
    if (!page) return;
    const { width, height } = transformOf(page);
    const dpr = window.devicePixelRatio || 1;
    const plan = planRender({ pageW: width, pageH: height, scale, dpr, view: null });
    const source = sourceOf(page, dpr);
    const content = [page.docId, page.srcIndex, page.addRotation].join('|');
    // Eine Vorschau von anderem Inhalt (gedreht) darf nicht stehen bleiben.
    if (view.preview && view.preview !== content) dropPreview(view);
    if (view.base.key === source) {
      cancel(view.base);
      return;
    }
    const painted = await paint(view, 'base', source, plan.base, scale * plan.base.scale, [0, 0]);
    if (!painted) return;
    view.content = content;
    view.preview = null;
    const at = previews.indexOf(view);
    if (at >= 0) previews.splice(at, 1);
    for (const listener of [...renderedListeners]) listener(view.pageId);
  }

  // Der scharfe Ausschnitt des Sichtbaren: erst, wenn die Anzeige ruht.
  function renderSharp(view) {
    const page = pageState(view.pageId);
    const { width, height } = transformOf(page);
    const dpr = window.devicePixelRatio || 1;
    // Etwas mehr als das Fenster, soweit es gleich scharf bleibt: nach kurzem
    // Weiterschieben (grosse Pläne) ist dann nichts neu zu zeichnen.
    const seen = visibleArea(view);
    const more = Math.max(1, Math.min(SHARP_AROUND, Math.sqrt(MAX_CANVAS_PIXELS / (seen.w * seen.h * dpr * dpr))));
    const around = {
      x: seen.x - (seen.w * (more - 1)) / 2, y: seen.y - (seen.h * (more - 1)) / 2, w: seen.w * more, h: seen.h * more,
    };
    const plan = planRender({ pageW: width, pageH: height, scale, dpr, view: around });
    if (!plan.detail) dropDetail(view);
    else renderDetail(view, sourceOf(page, dpr), plan.detail, width, height, seen);
  }

  // Abstand der Seite zur Mitte des Fensters: was zu sehen ist, kommt zuerst.
  function distance(view) {
    const outer = container.getBoundingClientRect();
    const inner = view.el.getBoundingClientRect();
    const middle = outer.top + outer.height / 2;
    return inner.top <= middle && inner.bottom >= middle ? 0 : Math.min(Math.abs(inner.top - middle), Math.abs(inner.bottom - middle));
  }

  function pump() {
    while (painting < AT_ONCE && waiting.size > 0) {
      const [next] = [...waiting].sort((a, b) => distance(a) - distance(b));
      waiting.delete(next);
      painting += 1;
      renderBase(next).catch((error) => console.error(error)).finally(() => {
        painting -= 1;
        pump();
      });
    }
  }

  // Meldet die Seite zum Zeichnen an.
  function want(view) {
    waiting.add(view);
    pump();
  }

  function renderView(view) {
    want(view);
    renderSharp(view);
  }

  // seen: das Fenster in CSS-Pixeln der Seite; detail darf darüber hinausreichen.
  function renderDetail(view, source, detail, width, height, seen) {
    const { x, y, w, h, scale: sharpness } = detail;
    const area = [x, y, x + w / sharpness, y + h / sharpness];
    const done = view.detail;
    // Deckt der vorhandene Ausschnitt alles Sichtbare ab, bleibt er.
    const need = [Math.max(0, seen.x), Math.max(0, seen.y), Math.min(width, seen.x + seen.w), Math.min(height, seen.y + seen.h)];
    const covered = done.source === source
      && done.area[0] <= need[0] + 1 && done.area[1] <= need[1] + 1
      && done.area[2] >= need[2] - 1 && done.area[3] >= need[3] - 1;
    if (covered) {
      // Ein noch laufender Auftrag für einen anderen Ausschnitt ist überholt.
      cancel(done);
      return;
    }
    // Ein Ausschnitt eines anderen Zooms oder Inhalts darf nicht stehen bleiben.
    if (done.source && done.source !== source) dropDetail(view);
    // In Prozent, damit er beim Zoomen bis zum Neuzeichnen mitwächst.
    const place = (canvas) => {
      view.detail.source = source;
      view.detail.area = area;
      Object.assign(canvas.style, {
        left: `${(x / width) * 100}%`,
        top: `${(y / height) * 100}%`,
        width: `${(w / sharpness / width) * 100}%`,
        height: `${(h / sharpness / height) * 100}%`,
      });
    };
    const offset = [x * sharpness, y * sharpness];
    paint(view, 'detail', `${source}|${area.join(',')}`, detail, scale * sharpness, offset, place);
  }

  function update() {
    clearTimeout(quietTimer);
    quietTimer = 0;
    for (const view of views.values()) {
      if (view.visible) renderView(view);
      else release(view, { keep: true });
    }
  }

  function updateSoon() {
    clearTimeout(quietTimer);
    quietTimer = setTimeout(update, QUIET_MS);
  }

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const view = views.get(entry.target.dataset.pageId);
      if (!view) continue;
      view.visible = entry.isIntersecting;
      // Die Geste verschiebt die Seiten nur vorübergehend: nichts freigeben.
      if (pinch) continue;
      if (!view.visible) release(view, { keep: true });
      // Die Seite selbst sofort, auch mitten im Scrollen; der Ausschnitt in der Ruhe.
      else if (quietTimer) want(view);
      else renderView(view);
    }
  }, { root: container, rootMargin: `${AHEAD} 0px` });

  // --- Vergrösserung ---

  // Die Seite am oberen Rand bzw. unter dem Punkt (y in Bildschirmkoordinaten).
  function viewAt(y) {
    const all = [...pagesEl.children];
    const el = all.find((section) => section.getBoundingClientRect().bottom > y) ?? all.at(-1);
    return el && views.get(el.dataset.pageId);
  }

  const currentView = () => viewAt(container.getBoundingClientRect().top + container.clientHeight / 3);

  // Vergrösserung, bei der die Seite (sonst die aktuelle) in die Breite passt.
  function fitScale(view = currentView()) {
    const available = container.clientWidth - 2 * PADDING;
    if (!view || available <= 0) return 1;
    return Math.min(MAX_SCALE, available / transformOf(pageState(view.pageId), 1).width);
  }

  // anchor: Bildschirmpunkt, der beim Zoomen stehen bleibt (Standard: Mitte).
  function zoomTo(next, anchor) {
    // Grosse Pläne passen erst unter 25 % in die Breite, das bleibt erlaubt.
    const clamped = Math.min(MAX_SCALE, Math.max(Math.min(MIN_SCALE, fitScale()), next));
    if (clamped === scale) return;
    const box = container.getBoundingClientRect();
    const point = anchor ?? { x: box.left + container.clientWidth / 2, y: box.top + container.clientHeight / 2 };
    const view = viewAt(point.y);
    const before = view?.el.getBoundingClientRect();
    scale = clamped;
    for (const other of views.values()) {
      cancel(other.base);
      cancel(other.detail);
    }
    layout();
    if (view) {
      const after = view.el.getBoundingClientRect();
      const moved = (edge, size, at) => after[edge] + ((at - before[edge]) / before[size]) * after[size] - at;
      container.scrollLeft += moved('left', 'width', point.x);
      container.scrollTop += moved('top', 'height', point.y);
    }
    updateSoon();
    for (const listener of [...scaleListeners]) listener(scale);
  }

  function setScale(next, anchor) {
    fitting = false;
    zoomTo(next, anchor);
  }

  // Alle Seiten liegen auf derselben Mittelachse. Ist eine breiter als das
  // Fenster, steht eine eingepasste nur hier ganz im Bild.
  const centreLeft = () => (container.scrollWidth - container.clientWidth) / 2;

  function fitTo(view) {
    zoomTo(fitScale(view));
    container.scrollLeft = centreLeft();
  }

  function fitWidth() {
    fitting = true;
    fitTo();
  }

  // --- Gesten ---

  const listening = new AbortController();
  const on = (target, type, handler, options) => {
    target.addEventListener(type, handler, { signal: listening.signal, ...options });
  };

  // Mac: Ctrl + Rad (so meldet Chrome auch die Zwei-Finger-Geste des Trackpads).
  on(container, 'wheel', (event) => {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const pixels = event.deltaMode === 0 ? event.deltaY : event.deltaY * 16;
    const step = Math.max(-50, Math.min(50, pixels));
    setScale(scale * Math.exp(-step * 0.005), { x: event.clientX, y: event.clientY });
  }, { passive: false });

  // Touch: während der Geste nur CSS-Transform, danach neu zeichnen.
  const touchPair = ([a, b]) => ({
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    x: (a.clientX + b.clientX) / 2,
    y: (a.clientY + b.clientY) / 2,
  });

  on(container, 'touchstart', (event) => {
    lastTouch = event.timeStamp;
    if (pinch || event.touches.length !== 2) return;
    const start = touchPair(event.touches);
    if (start.distance === 0) return;
    const box = pagesEl.getBoundingClientRect();
    pagesEl.style.transformOrigin = `${start.x - box.left}px ${start.y - box.top}px`;
    pinch = { start, now: start, factor: 1, min: Math.min(MIN_SCALE, fitScale()) };
  }, { passive: true });

  on(container, 'touchmove', (event) => {
    lastTouch = event.timeStamp;
    if (!pinch || event.touches.length < 2) return;
    event.preventDefault();
    const now = touchPair(event.touches);
    pinch.now = now;
    pinch.factor = Math.min(MAX_SCALE / scale, Math.max(pinch.min / scale, now.distance / pinch.start.distance));
    const { x, y } = pinch.start;
    pagesEl.style.transform = `translate(${now.x - x}px, ${now.y - y}px) scale(${pinch.factor})`;
  }, { passive: false });

  function endPinch(event) {
    lastTouch = event.timeStamp;
    if (!pinch || event.touches.length >= 2) return;
    const { start, now, factor } = pinch;
    pinch = null;
    pagesEl.style.transform = '';
    pagesEl.style.transformOrigin = '';
    setScale(scale * factor, start);
    updateSoon(); // auch ohne Zoomänderung gilt: Sichtbarkeit neu auswerten
    container.scrollLeft -= now.x - start.x;
    container.scrollTop -= now.y - start.y;
  }
  on(container, 'touchend', endPinch);
  on(container, 'touchcancel', endPinch);

  // Safari am Mac meldet die Trackpad-Geste nur so. Auf iOS kommen zusätzlich
  // Touch-Ereignisse, dort gilt die Behandlung oben (auch für Nachzügler).
  let gestureStart = 0;
  on(container, 'gesturestart', (event) => {
    event.preventDefault();
    gestureStart = scale;
  });
  on(container, 'gesturechange', (event) => {
    event.preventDefault();
    if (!pinch && event.timeStamp - lastTouch > 500) setScale(gestureStart * event.scale, { x: event.clientX, y: event.clientY });
  });

  on(container, 'scroll', updateSoon, { passive: true });

  // Fenstergrösse oder Ausrichtung geändert.
  // Neu eingepasst wird nur bei anderer Breite: auf iOS ändert sich die Höhe
  // schon durch die ein- und ausfahrende Adressleiste.
  let lastWidth = container.clientWidth;
  const resizeObserver = new ResizeObserver(() => {
    const width = container.clientWidth;
    if (width === 0) return;
    if (width !== lastWidth && fitting) fitWidth();
    lastWidth = width;
    updateSoon();
  });

  function scrollToPage(pageId) {
    const el = views.get(pageId)?.el;
    if (!el) return;
    container.scrollTop += el.getBoundingClientRect().top - container.getBoundingClientRect().top - PADDING;
  }

  const unsubscribe = store.subscribe((state) => {
    if (state.pages === shownPages) return;
    const turned = state.pages.find((page) => shownPages.some(
      (old) => old.id === page.id && old.addRotation !== page.addRotation));
    const restore = keepPlace(container, currentView()?.el, (el) => scrollToPage(el.dataset.pageId));
    // Eine breitere Seite verschiebt die Mittelachse: den Abstand zu ihr halten.
    const aside = container.scrollLeft - centreLeft();
    syncPages();
    container.scrollLeft = centreLeft() + aside;
    restore();
    // Eingepasst passt sich die Anzeige der gedrehten Seite an.
    if (turned && fitting) fitTo(views.get(turned.id));
    updateSoon();
  });

  syncPages();
  scale = fitScale(views.get(store.get().pages[0].id));
  layout();
  container.scrollLeft = centreLeft();
  resizeObserver.observe(container);

  return {
    setScale,
    getScale: () => scale,
    fitWidth,

    scrollToPage,

    // rotation: statt der aktuellen die Ansicht bei dieser Drehung (turn.js).
    transformFor(pageId, rotation) {
      const page = pageState(pageId);
      if (!page) return null;
      return rotation === undefined ? transformOf(page) : makeTransform({ ...geometry(page), rotation, scale });
    },

    // Die Seite, an der man gerade ist, und die Mitte ihres sichtbaren Teils in
    // CSS-Pixeln der Seite.
    currentPlace() {
      const view = currentView();
      const { x, y, w, h } = visibleArea(view);
      const { width, height } = transformOf(pageState(view.pageId));
      const middle = (from, size, whole) => (Math.max(0, from) + Math.min(whole, from + size)) / 2;
      return { pageId: view.pageId, center: [middle(x, w, width), middle(y, h, height)] };
    },

    pageElement: (pageId) => views.get(pageId)?.el ?? null,

    renderRegion,

    // fn(pageId) nach jedem Zeichnen einer Seite; liefert die Abmeldung.
    onPageRendered(fn) {
      renderedListeners.add(fn);
      return () => renderedListeners.delete(fn);
    },

    onScaleChange(fn) {
      scaleListeners.add(fn);
      return () => scaleListeners.delete(fn);
    },

    // Alles Sichtbare neu zeichnen.
    refresh() {
      syncPages();
      for (const view of views.values()) {
        cancel(view.base);
        cancel(view.detail);
        view.base.key = null;
        view.detail.source = null;
      }
      update();
    },

    destroy() {
      clearTimeout(quietTimer);
      listening.abort();
      observer.disconnect();
      resizeObserver.disconnect();
      unsubscribe();
      for (const job of regionJobs.values()) job.task?.cancel();
      regionJobs.clear();
      for (const view of views.values()) release(view);
      views.clear();
      pagesEl.remove();
    },
  };
}
