// Blatt «Massstab»: den Massstab einer Seite eintippen (1:100) oder an einer
// bekannten Strecke kalibrieren: Das Blatt schliesst, zwei Punkte werden mit Lupe
// und Einrasten gesetzt, dann fragt es nach der wahren Länge. Unbrauchbare
// Eingaben geben einen Hinweis im Blatt und setzen nichts.
import { parseScale, parseLength, calibrate, scaleLabel } from './measure.js';
import { svg } from './svg.js';
import { isTouch } from './toolbar.js';
import { MSG } from './messages.js';

const TOO_CLOSE = 3; // CSS-Pixel: näher beieinander sind zwei Punkte keine Strecke
const TEXT = {
  scale: { title: 'Massstab', label: 'Massstab', placeholder: '1:100' },
  length: { title: 'Wahre Länge', label: 'Länge', placeholder: '5.00 m' },
};

// So steht ein Massstab im Eingabefeld: ohne «≈», auch wenn er kalibriert ist.
const typed = ({ ratio }) => scaleLabel({ ratio, calibrated: false });
const sameScale = (a, b) => Boolean(a && b) && a.ratio === b.ratio && a.calibrated === b.calibrated;

// dialog: das <dialog> aus index.html; bar: das Band, das beim Setzen der Punkte
// steht. picker: siehe pointpick.js. overlay: siehe overlay.js (capture).
// open(pageId, { correct, measureId }) liefert den neuen Massstab oder null
// (abgebrochen). correct: die Masse der Seite mit dem bisherigen Massstab
// übernehmen den neuen (correctPageScale), sonst gilt er nur für neue Masse.
// measureId: der Massstab dieses einen Masses statt der Seite.
export function createScaleSheet({ dialog, bar, store, viewer, picker, overlay }) {
  const doc = dialog.ownerDocument;
  const win = doc.defaultView;
  const part = (selector) => dialog.querySelector(selector);
  const input = part('#scale-input');
  const hint = part('#scale-hint');
  const barText = bar.querySelector('#scale-pick-text');
  // Der laufende Auftrag: { pageId, correct, measureId, resolve, step: 'scale' | 'pick' | 'length',
  //   prefill: { text, scale } | null, first: { point }, second, live: { point }, pressed, release, marks }
  let job = null;
  let last = null; // der zuletzt in diesem Dokument gewählte Massstab

  const pageOf = (pageId) => store.get().pages.find((page) => page.id === pageId);
  const measureOf = (id) => store.get().elements.find((el) => el.id === id && el.type === 'measure');
  // Was der Auftrag ändert, gibt es noch: die Seite und, falls gemeint, das Mass.
  const alive = ({ pageId, measureId }) => Boolean(pageOf(pageId)) && (!measureId || Boolean(measureOf(measureId)));
  const titleOf = ({ correct, measureId }) => (measureId ? 'Massstab dieses Masses' : correct ? 'Massstab korrigieren' : null);
  const noteOf = ({ correct, measureId }) => (measureId ? MSG.SCALE_FOR_ONE : correct ? MSG.SCALE_CORRECTS : MSG.SCALE_FOR_NEW);

  function say(text) {
    hint.textContent = text;
    hint.hidden = !text;
  }

  // Das Blatt zum Eintippen: des Massstabs oder, nach dem Kalibrieren, der Länge.
  function ask(step) {
    const { title, label, placeholder } = TEXT[step];
    const current = job.measureId ? measureOf(job.measureId).scale : pageOf(job.pageId).scale;
    job.step = step;
    part('#scale-title').textContent = (step === 'scale' && titleOf(job)) || title;
    part('#scale-label').textContent = label;
    part('#scale-note').textContent = step === 'length' ? MSG.LENGTH_ASK : [
      noteOf(job),
      ...(current ? [MSG.SCALE_NOW(scaleLabel(current))] : []),
    ].join(' ');
    part('#scale-calibrate').hidden = step === 'length';
    input.placeholder = placeholder;
    input.value = step === 'scale' ? job.prefill?.text ?? '' : '';
    say('');
    if (!dialog.open) dialog.showModal();
    // Mit dem Finger erst das Blatt zeigen: die Tastatur kommt beim Antippen des Felds.
    if (isTouch()) {
      dialog.focus();
    } else {
      input.focus();
      input.select();
    }
  }

  // --- Punkte setzen ---

  // Schon gesetzte Messpunkte der Seite: auch dort wird eingerastet.
  const ownPoints = (pageId) => store.get().elements
    .filter((el) => el.pageId === pageId && el.type === 'measure').flatMap((el) => el.points);

  // Der erste Punkt und die Strecke bis zur Stelle, auf die gerade gezielt wird.
  function drawMarks() {
    if (job?.step !== 'pick') return;
    job.marks?.remove();
    job.marks = null;
    const { pageId } = job;
    const layer = viewer.pageElement(pageId)?.querySelector('svg.overlay');
    const transform = viewer.transformFor(pageId);
    if (!layer || !transform) return;
    const dot = ({ point }) => {
      const [cx, cy] = transform.toScreen(point);
      return svg('circle', { cx, cy, r: 4 });
    };
    const to = job.live;
    const parts = [job.first, to].filter(Boolean).map(dot);
    if (job.first && to) {
      const [[x1, y1], [x2, y2]] = [job.first, to].map(({ point }) => transform.toScreen(point));
      parts.unshift(svg('line', { x1, y1, x2, y2 }));
    }
    if (parts.length === 0) return;
    job.marks = svg('g', { class: 'scale-marks' }, ...parts);
    layer.append(job.marks);
  }

  // Gezielt wird nur auf der Seite, deren Massstab festgelegt wird: Mit ihrer
  // Einheit wird gerechnet. Anderswo gibt es keinen Punkt (null).
  function aim(pageId, pt, event) {
    if (pageId !== job.pageId) {
      picker.release();
      job.live = null;
      drawMarks();
      return null;
    }
    const { point } = picker.track(pageId, pt, event, { extra: ownPoints(pageId), from: job.first?.point ?? null });
    job.live = { point };
    drawMarks();
    return point;
  }

  function place(point) {
    if (!point) {
      barText.textContent = MSG.SCALE_OTHER_PAGE;
    } else if (!job.first) {
      job.first = { point };
      barText.textContent = MSG.SCALE_SECOND_POINT;
    } else {
      const transform = viewer.transformFor(job.pageId);
      const [[ax, ay], [bx, by]] = [job.first.point, point].map((p) => transform.toScreen(p));
      if (Math.hypot(bx - ax, by - ay) < TOO_CLOSE) {
        barText.textContent = MSG.SCALE_SAME_POINT;
      } else {
        job.second = point;
        stopPicking(job);
        ask('length');
        return;
      }
    }
    job.live = null;
    drawMarks();
  }

  const handlers = {
    cursor: 'crosshair',
    onDown(pt, pageId, event) {
      job.pressed = pageId;
      aim(pageId, pt, event);
    },
    onMove(pt, event) {
      aim(job.pressed, pt, event);
    },
    onUp(pt, event) {
      const point = aim(job.pressed, pt, event);
      // Die Maus zielt weiter, der Finger ist weg.
      if (event.pointerType !== 'mouse') picker.release();
      place(point);
    },
    onCancel() {
      picker.release();
      if (!job) return; // abgebrochen, weil das Setzen zu Ende ist
      job.live = null;
      drawMarks();
    },
  };

  // Maus ohne gedrückte Taste: die Lupe folgt dem Zeiger.
  function hover(event) {
    if (job?.step !== 'pick' || event.pointerType !== 'mouse' || event.buttons !== 0) return;
    const pageEl = event.target.closest?.('svg.overlay')?.closest('.page');
    const transform = pageEl && viewer.transformFor(pageEl.dataset.pageId);
    if (!transform) {
      aim(null); // neben den Seiten: keine Lupe
      return;
    }
    const box = pageEl.getBoundingClientRect();
    aim(pageEl.dataset.pageId, transform.toPdf([event.clientX - box.left, event.clientY - box.top]), event);
  }

  function startPicking() {
    job.step = 'pick';
    job.first = null;
    job.live = null;
    dialog.close();
    barText.textContent = MSG.SCALE_FIRST_POINT;
    bar.hidden = false;
    job.release = overlay.capture(handlers);
  }

  function stopPicking(done) {
    done.release?.();
    done.release = null;
    done.marks?.remove();
    done.marks = null;
    picker.release();
    bar.hidden = true;
  }

  // --- Abschluss ---

  function finish(result) {
    const done = job;
    if (!done) return;
    job = null;
    stopPicking(done);
    if (dialog.open) dialog.close();
    done.resolve(result);
  }

  function apply(scale) {
    const { pageId, correct, measureId } = job;
    if (!alive(job)) {
      finish(null);
      return;
    }
    if (measureId) {
      if (!sameScale(measureOf(measureId).scale, scale)) {
        store.dispatch({ type: 'updateElement', id: measureId, patch: { scale: { ...scale } } });
      }
      finish(measureOf(measureId).scale);
      return;
    }
    if (!sameScale(pageOf(pageId).scale, scale)) {
      store.dispatch({ type: correct ? 'correctPageScale' : 'setPageScale', pageId, scale });
    }
    last = scale;
    finish(pageOf(pageId).scale);
  }

  function accept() {
    if (job?.step === 'scale') {
      // Unverändert übernommen gilt der genaue Wert, nicht der gerundete im Feld.
      const untouched = job.prefill && input.value === job.prefill.text;
      const scale = untouched ? job.prefill.scale : parseScale(input.value);
      if (scale) apply(scale);
      else say(MSG.SCALE_INVALID);
    } else if (job?.step === 'length') {
      const length = parseLength(input.value);
      const transform = viewer.transformFor(job.pageId);
      const scale = length && transform && calibrate(job.first.point, job.second, transform.userUnit, length.mm);
      if (scale) apply(scale);
      else say(MSG.LENGTH_INVALID);
    }
  }

  const listening = new AbortController();
  const on = (target, type, handler) => target.addEventListener(type, handler, { signal: listening.signal });
  on(part('#scale-accept'), 'click', accept);
  on(part('#scale-cancel'), 'click', () => finish(null));
  on(part('#scale-calibrate'), 'click', () => { if (job?.step === 'scale') startPicking(); });
  on(bar.querySelector('#scale-pick-cancel'), 'click', () => finish(null));
  on(input, 'input', () => say(''));
  on(input, 'keydown', (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    accept();
  });
  // Escape schliesst das Blatt von selbst. Das Ereignis kommt verzögert: Das Blatt
  // kann wieder offen sein, oder es ist fürs Setzen der Punkte geschlossen.
  on(dialog, 'close', () => { if (!dialog.open && job && job.step !== 'pick') finish(null); });
  on(win, 'keydown', (event) => { if (event.key === 'Escape' && job?.step === 'pick') finish(null); });
  on(doc, 'pointermove', hover);
  const unsubscribe = [
    // Die Seite kann verschwinden, während das Blatt offen ist (Rückgängig, Löschen).
    store.subscribe(() => { if (job && !alive(job)) finish(null); }),
    viewer.onScaleChange(drawMarks),
    viewer.onPageRendered(drawMarks),
  ];

  return {
    open(pageId, { correct = false, measureId = null } = {}) {
      finish(null); // ein Blatt, das noch offen ist
      const page = pageOf(pageId);
      if (!page || !alive({ pageId, measureId })) return Promise.resolve(null);
      // Ohne eigenen Massstab: der zuletzt gewählte als Vorschlag, sonst der einer anderen Seite.
      const known = (measureId ? measureOf(measureId).scale : page.scale)
        ?? last ?? store.get().pages.find((other) => other.scale)?.scale ?? null;
      return new Promise((resolve) => {
        job = { pageId, correct, measureId, resolve, prefill: known && { text: typed(known), scale: known } };
        ask('scale');
      });
    },

    // Bricht ab, was offen ist (Werkzeugwechsel).
    cancel: () => finish(null),

    destroy() {
      finish(null);
      listening.abort();
      for (const stop of unsubscribe) stop();
    },
  };
}
