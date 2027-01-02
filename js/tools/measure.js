// Werkzeug «Messen» und Zeichner für den Typ „measure“. Gezeichnet wird nur, was
// measureGeometry (js/measure.js) liefert: Striche und Zahlen. Die Punkte setzt
// der Punktwähler (Lupe, Einrasten).
//
// Maus: Klick setzt den ersten Punkt, die Bewegung zeigt die Vorschau mit dem
// laufenden Wert, der nächste Klick den zweiten. Finger: Auflegen, Zielen,
// Loslassen setzt je einen Punkt.
import { planFactor } from '../cloudpath.js';
import { newId } from '../model.js';
import { svg, cssColor } from '../svg.js';
import { layoutText, charWidth } from '../export/pdfops.js';
import { DEFAULT_DECIMALS, distanceMm, formatLength, measureGeometry, scaleLabel } from '../measure.js';
import { MSG } from '../messages.js';

const FINGER = 44; // px, so breit ist die Trefferfläche entlang der Striche
const TOO_CLOSE = 2; // CSS-Pixel: näher beieinander sind zwei Punkte keine Strecke
const SAME = 0.01; // pt: so nah beieinander gäbe die Strecke keine Richtung mehr
const TEXT_SIZE = 10; // pt, Schrift eines neuen Masses (mal planFactor)
const GRIP_GAP = 0.8; // Abstand des Griffs in der Mitte von der Masslinie, mal Schriftgrösse
const DOT = 3.5; // px, Radius des Zeichens am ersten Punkt

// --- Zeichner ---

// Die Zahl: Mitte der Grundlinie auf at, gedreht um angle (Grad im Benutzerraum).
// Jedes Zeichen steht, wo es die Datei hinsetzt (wie drawText).
function drawLabel({ text, at, angle }, el, transform) {
  const [x, y] = transform.toScreen(at);
  const radians = (angle * Math.PI) / 180;
  const [tx, ty] = transform.toScreen([at[0] + Math.cos(radians), at[1] + Math.sin(radians)]);
  const turn = (Math.atan2(ty - y, tx - x) * 180) / Math.PI;
  const size = el.size * transform.scale;
  const [{ width }] = layoutText(text, el.size, Infinity);
  const starts = [];
  let left = (-width * transform.scale) / 2;
  for (const char of text) {
    // Ein Wert je UTF-16-Einheit; der zweite eines Paars zählt nicht.
    for (let unit = 0; unit < char.length; unit += 1) starts.push(Math.round(left * 100) / 100);
    left += charWidth(char) * size;
  }
  const node = svg('text', {
    x: starts.join(' '), y: 0, 'font-size': size, fill: cssColor(el.color), transform: `translate(${x} ${y}) rotate(${turn})`,
  });
  node.textContent = text;
  return node;
}

// pageScale: der Massstab der Seite; weicht der des Masses ab, steht er hinter der Zahl.
export function drawMeasure(el, transform, pageScale) {
  const view = { userUnit: transform.userUnit, rotation: transform.rotation, pageScale };
  const { strokes, labels, bounds } = measureGeometry(el, view);
  const d = strokes.map((points) => `M ${points.map((point) => transform.toScreen(point).join(' ')).join(' L ')}`).join(' ');
  const width = el.width * transform.scale;
  const style = { d, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const box = transform.rectToScreen(bounds);
  return svg('g', { class: 'measure' },
    svg('rect', { class: 'bounds', x: box.left, y: box.top, width: box.width, height: box.height }),
    svg('path', { ...style, stroke: cssColor(el.color), 'stroke-width': width }),
    // Der breite durchsichtige Rand zum Treffen, siehe hit.js.
    svg('path', { ...style, class: 'halo', stroke: 'transparent', 'stroke-width': Math.max(FINGER, width) }),
    ...labels.map((label) => drawLabel(label, el, transform)));
}

// --- Griffe der Strecke: die zwei Messpunkte und die Mitte der Masslinie ---

// Quer zur Strecke, nach links, mit der Länge 1.
function normalOf([[ax, ay], [bx, by]]) {
  const length = Math.hypot(bx - ax, by - ay);
  return length < SAME ? [0, 1] : [-(by - ay) / length, (bx - ax) / length];
}

// Die Seite der Masslinie, auf der die Zahl steht (Länge 1): Der Griff in der Mitte
// sitzt gegenüber, damit er die Zahl nicht verdeckt.
function labelSide(el, view) {
  const [label] = measureGeometry(el, view).labels;
  if (!label) return normalOf(el.points);
  const radians = (label.angle * Math.PI) / 180;
  return [-Math.sin(radians), Math.cos(radians)];
}

// So weit neben der Masslinie sitzt der Griff in der Mitte.
function gripShift(el, view) {
  const [ux, uy] = labelSide(el, view);
  return [-ux * GRIP_GAP * el.size, -uy * GRIP_GAP * el.size];
}

function handlePoints(el, view) {
  const { points, offset = 0 } = el;
  const [a, b] = points;
  const [nx, ny] = normalOf(points);
  const [sx, sy] = gripShift(el, view);
  return [a, b, [(a[0] + b[0]) / 2 + nx * offset + sx, (a[1] + b[1]) / 2 + ny * offset + sy]];
}

function moveHandle(el, index, [x, y], view) {
  const [a, b] = el.points;
  if (index === 2) {
    // Die Masslinie quer wegziehen: nur der Versatz ändert, der Wert bleibt.
    const [nx, ny] = normalOf(el.points);
    const [sx, sy] = gripShift(el, view);
    return { offset: (x - sx - (a[0] + b[0]) / 2) * nx + (y - sy - (a[1] + b[1]) / 2) * ny };
  }
  const other = el.points[1 - index];
  if (Math.hypot(x - other[0], y - other[1]) < SAME) return null; // zwei gleiche Punkte sind kein Mass
  return { points: index === 0 ? [[x, y], b] : [a, [x, y]] };
}

// --- Werkzeug ---

// picker: siehe pointpick.js. scaleSheet: siehe scalesheet.js.
// onNotice(text): ein Hinweis für den Benutzer. onValue(text | null): der
// laufende Wert, solange ein Mass angefangen ist. onChange(): options hat sich
// geändert. afterSheet(): das Blatt «Massstab» aus der Leiste ist wieder zu.
// Liefert { options, setOption(key, value), isSnapOn(), remember(values), commit(), destroy() }.
export function createMeasureTool({
  viewer, store, overlay, picker, scaleSheet, onNotice = () => {}, onValue = () => {}, onChange = () => {}, afterSheet = () => {},
}) {
  // Was für das nächste neue Mass gilt. unit und decimals: wie zuletzt gewählt.
  const chosen = { kind: 'distance', color: [0.85, 0, 0], width: 1, snap: true, unit: 'm', decimals: DEFAULT_DECIMALS.m };
  const lines = new Map(); // pageId -> 'some' | 'none' | 'tooMany', sobald gelesen
  const aimed = new Set(); // auf diesen Seiten wurde schon gezielt
  const warned = new Set(); // für diese Seiten ist gesagt, dass Einrasten abgeschaltet ist
  let first = null; // der erste Punkt eines angefangenen Masses: { pageId, point }
  let live = null; // die Stelle, auf die gerade gezielt wird (auf der Seite von first)
  let pressed = null; // Seite, auf der die laufende Geste begann
  let shown = null; // Seite, auf die zuletzt gezielt wurde (dort steht die Lupe)
  let preview = null; // was vom angefangenen Mass zu sehen ist
  let value = null; // der zuletzt gemeldete laufende Wert
  let asking = 0; // > 0: das Blatt «Massstab» ist für einen ersten Punkt offen
  let round = 0; // zählt hoch, wenn Angefangenes verworfen wird
  let destroyed = false;

  const pageOf = (pageId) => store.get().pages.find((page) => page.id === pageId);
  const scaleOf = (pageId) => pageOf(pageId)?.scale;
  const here = () => viewer.currentPlace().pageId;

  // Wie die Seite gerade gezeigt wird, für measureGeometry.
  function viewOf(pageId) {
    const { userUnit = 1, rotation = 0 } = viewer.transformFor(pageId) ?? {};
    return { userUnit, rotation, pageScale: scaleOf(pageId) };
  }

  overlay.registerDrawer('measure', (el, transform) => drawMeasure(el, transform, scaleOf(el.pageId)), {
    hollow: true,
    handles: {
      of: (el) => handlePoints(el, viewOf(el.pageId)),
      move: (el, index, point) => moveHandle(el, index, point, viewOf(el.pageId)),
      // Die Messpunkte laufen durch den Punktwähler; die Mitte der Masslinie nicht.
      pick(el, index, point, event) {
        if (index === 2) return point;
        return picker.track(el.pageId, point, event, { extra: ownPoints(el.pageId, el.id), from: el.points[1 - index] }).point;
      },
      release: () => picker.release(),
    },
  });

  // Liest die Linien der Seite beim ersten Mal; bis dahin null.
  function linesOf(pageId) {
    if (!lines.has(pageId)) {
      lines.set(pageId, null);
      picker.linesOf(pageId).then(({ size, tooMany }) => {
        if (destroyed) return;
        lines.set(pageId, tooMany ? 'tooMany' : size > 0 ? 'some' : 'none');
        if (aimed.has(pageId)) warnTooMany(pageId);
        onChange();
      });
    }
    return lines.get(pageId);
  }

  // Einmal je Seite: Der Plan hat zu viele Linien, Einrasten ist abgeschaltet.
  function warnTooMany(pageId) {
    if (linesOf(pageId) !== 'tooMany' || warned.has(pageId)) return;
    warned.add(pageId);
    onNotice(MSG.SNAP_TOO_MANY_OFF);
  }

  // Punkte der schon gesetzten Masse der Seite: auch dort wird eingerastet.
  function ownPoints(pageId, exceptId = null) {
    return store.get().elements
      .filter((el) => el.pageId === pageId && el.type === 'measure' && el.id !== exceptId).flatMap((el) => el.points);
  }

  // Ein neues Mass zwischen zwei Punkten, ohne id.
  function elementOf(pageId, points) {
    const grow = planFactor(viewer.transformFor(pageId).scale); // auf grossen Plänen grösser
    return {
      pageId, type: 'measure', kind: 'distance', points: points.map(([x, y]) => [x, y]), offset: 0,
      scale: { ...scaleOf(pageId) }, unit: chosen.unit, decimals: chosen.decimals,
      color: chosen.color, width: chosen.width * grow, size: Math.round(TEXT_SIZE * grow),
    };
  }

  // Der erste Punkt und, sobald gezielt wird, das Mass bis dorthin mit seinem Wert.
  function drawPreview() {
    preview?.remove();
    preview = null;
    let text = null;
    const layer = first && viewer.pageElement(first.pageId)?.querySelector('svg.overlay');
    const transform = first && viewer.transformFor(first.pageId);
    const scale = first && scaleOf(first.pageId);
    if (layer && transform && scale) {
      const [cx, cy] = transform.toScreen(first.point);
      const parts = [svg('circle', { cx, cy, r: DOT })];
      if (live) {
        const el = elementOf(first.pageId, [first.point, live]);
        parts.unshift(drawMeasure(el, transform, scale));
        text = formatLength(distanceMm(first.point, live, scale, transform.userUnit), el.unit, el.decimals);
      }
      preview = svg('g', { class: 'measure-preview', fill: cssColor(chosen.color) }, ...parts);
      layer.append(preview);
    }
    if (text !== value) {
      value = text;
      onValue(text);
    }
  }

  function aimAt(point) {
    live = point;
    drawPreview();
  }

  // Verwirft ein angefangenes Mass.
  function drop() {
    round += 1;
    first = null;
    aimAt(null);
  }

  // Zielt auf die Stelle pt der Seite. Liefert den Punkt (eingerastet) oder null:
  // neben den Seiten oder nicht auf der Seite des ersten Punkts.
  function aim(pageId, pt, event) {
    if (!pageId || (first && pageId !== first.pageId)) {
      picker.release();
      aimAt(null);
      return null;
    }
    aimed.add(pageId);
    shown = pageId;
    warnTooMany(pageId);
    const { point } = picker.track(pageId, pt, event, { extra: ownPoints(pageId), from: first?.point ?? null });
    aimAt(first ? point : null);
    return point;
  }

  // Der erste Punkt. Fehlt der Massstab der Seite, fragt zuerst das Blatt danach;
  // gesetzt wird erst, wenn er festgelegt ist.
  function begin(pageId, point) {
    if (scaleOf(pageId)) {
      first = { pageId, point };
      aimAt(null);
      return;
    }
    picker.release();
    const mine = round;
    asking += 1;
    scaleSheet.open(pageId).then((scale) => {
      asking -= 1;
      if (destroyed || !scale || mine !== round || first || !scaleOf(pageId)) return;
      first = { pageId, point };
      aimAt(null);
    });
  }

  function place(pageId, point) {
    if (!point) {
      onNotice(MSG.MEASURE_OTHER_PAGE);
      return;
    }
    if (!first) {
      begin(pageId, point);
      return;
    }
    const transform = viewer.transformFor(pageId);
    const [[ax, ay], [bx, by]] = [first.point, point].map((p) => transform.toScreen(p));
    if (Math.hypot(bx - ax, by - ay) < TOO_CLOSE) {
      onNotice(MSG.SCALE_SAME_POINT);
      aimAt(null);
      return;
    }
    const element = { id: newId('el'), ...elementOf(pageId, [first.point, point]) };
    drop();
    store.dispatch({ type: 'addElement', element });
  }

  overlay.registerTool('measure', {
    cursor: 'crosshair',
    onDown(pt, pageId, event) {
      pressed = pageId;
      if (!asking) aim(pageId, pt, event);
    },
    onMove(pt, event) {
      if (!asking) aim(pressed, pt, event);
    },
    onUp(pt, event) {
      if (asking) return;
      const point = aim(pressed, pt, event);
      // Die Maus zielt weiter, der Finger ist weg.
      if (event.pointerType !== 'mouse') picker.release();
      place(pressed, point);
    },
    onCancel() {
      picker.release();
      aimAt(null);
    },
    // Maus ohne gedrückte Taste: Lupe und Vorschau folgen dem Zeiger.
    onHover(pt, pageId, event) {
      if (!asking) aim(pageId, pt, event);
    },
  });

  const listening = new AbortController();
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && first) drop();
  }, { signal: listening.signal });
  const unsubscribe = [
    // Seite oder Massstab können verschwinden (Rückgängig, Löschen); der Massstab kann wechseln.
    store.subscribe(() => {
      // Die Lupe zeigt eine Seite, die es nicht mehr gibt: weg damit, nicht erst bei der nächsten Bewegung.
      if (shown && !pageOf(shown)) {
        shown = null;
        picker.release();
      }
      if (first && !scaleOf(first.pageId)) drop();
      else drawPreview();
    }),
    viewer.onScaleChange(drawPreview),
    viewer.onPageRendered(drawPreview),
  ];

  return {
    // Massstab und Einrasten gelten der Seite, an der man gerade ist.
    get options() {
      const pageId = here();
      const scale = scaleOf(pageId);
      return { ...chosen, scale: scale ? scaleLabel(scale) : null, lines: linesOf(pageId) };
    },

    isSnapOn: () => chosen.snap,

    setOption(key, value) {
      if (key === 'scale' || key === 'correct') {
        scaleSheet.open(here(), { correct: key === 'correct' }).then(() => { if (!destroyed) afterSheet(); });
        return;
      }
      if (key !== 'snap') chosen[key] = value;
      else if (linesOf(here()) === 'none') onNotice(MSG.SNAP_NO_LINES);
      else if (linesOf(here()) === 'tooMany') onNotice(MSG.SNAP_TOO_MANY);
      else chosen.snap = !chosen.snap;
      drawPreview();
      onChange();
    },

    // Einheit und Stellen, wie sie zuletzt an einem Mass gewählt wurden.
    remember({ unit = chosen.unit, decimals = chosen.decimals }) {
      Object.assign(chosen, { unit, decimals });
    },

    // Ein angefangenes Mass wird verworfen (Werkzeugwechsel, Speichern).
    commit() {
      drop();
      picker.release();
    },

    destroy() {
      destroyed = true;
      drop();
      listening.abort();
      for (const stop of unsubscribe) stop();
    },
  };
}
