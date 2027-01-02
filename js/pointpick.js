// Punktwähler: macht aus einer Geste einen PDF-Punkt. Er zeigt die Lupe, rastet an
// Enden und Kreuzungen der Planlinien ein und hält mit Umschalt die Richtung.
import { readPlanLines } from './planlines.js';
import { createSnapIndex } from './snap.js';

const RADIUS = 12; // Fangradius in CSS-Pixeln
const KEPT = 3; // von so vielen Seiten bleiben die Linien im Speicher
const STEP = Math.PI / 4; // Umschalt: Richtung in 45°-Schritten
const EDGE = 0.1; // Rand ums Blatt fürs Suchraster, als Anteil der längeren Seite …
const MIN_EDGE = 36; // … mindestens so viele pt
const SLACK = 1e-6; // so viele pt darf ein Ziel über dem Blattrand liegen (Rundungsrest)

// Der Teil des Abschnitts im Rechteck [x0, y0, x1, y1] oder null (Liang–Barsky).
function clip([ax, ay, bx, by], [x0, y0, x1, y1]) {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (p === 0) {
      if (q < 0) return null;
    } else if (p < 0) {
      t0 = Math.max(t0, q / p);
    } else {
      t1 = Math.min(t1, q / p);
    }
  }
  if (!(t0 <= t1)) return null; // auch bei NaN
  return [t0 > 0 ? ax + t0 * dx : ax, t0 > 0 ? ay + t0 * dy : ay, t1 < 1 ? ax + t1 * dx : bx, t1 < 1 ? ay + t1 * dy : by];
}

// Nur was auf dem Blatt liegt (mit etwas Rand): Ein Abschnitt weit daneben machte
// das Suchraster grob und langsam. Abschnitte, die hinausreichen, werden gekürzt.
function onSheet(segments, [x0, y0, x1, y1]) {
  const edge = Math.max(MIN_EDGE, EDGE * Math.max(x1 - x0, y1 - y0));
  const area = [x0 - edge, y0 - edge, x1 + edge, y1 + edge];
  const kept = [];
  for (const segment of segments) {
    const part = clip(segment, area);
    if (part) kept.push(part);
  }
  return kept;
}

// Das Blatt in PDF-Punkten [x0, y0, x1, y1], aus den Ecken der angezeigten Seite.
function sheetOf(transform) {
  const [ax, ay] = transform.toPdf([0, 0]);
  const [bx, by] = transform.toPdf([transform.width, transform.height]);
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
}

const clamp = (value, low, high) => Math.min(Math.max(value, low), high);
// Das Blatt ist aus dem Bildschirm zurückgerechnet und je nach Zoom um einen
// Rundungsrest zu klein; ein Ende genau auf dem Rand gehört trotzdem dazu.
const inside = ([x, y], [x0, y0, x1, y1]) => x >= x0 - SLACK && x <= x1 + SLACK && y >= y0 - SLACK && y <= y1 + SLACK;

// Von from aus in der nächsten 45°-Richtung, so weit wie bis to, höchstens bis zum Rand des Blatts.
function held([fx, fy], [x, y], [x0, y0, x1, y1]) {
  const angle = Math.round(Math.atan2(y - fy, x - fx) / STEP) * STEP;
  // Ganze Schritte genau: waagrecht und senkrecht ohne Rest.
  const ux = Math.abs(Math.cos(angle)) < 1e-12 ? 0 : Math.cos(angle);
  const uy = Math.abs(Math.sin(angle)) < 1e-12 ? 0 : Math.sin(angle);
  let length = Math.hypot(x - fx, y - fy);
  if (ux > 0) length = Math.min(length, (x1 - fx) / ux);
  if (ux < 0) length = Math.min(length, (x0 - fx) / ux);
  if (uy > 0) length = Math.min(length, (y1 - fy) / uy);
  if (uy < 0) length = Math.min(length, (y0 - fy) / uy);
  length = Math.max(0, length); // from liegt schon ausserhalb
  return [clamp(fx + length * ux, x0, x1), clamp(fy + length * uy, y0, y1)];
}

// viewer: siehe viewer.js. loupe: siehe loupe.js. getPdfPage(pageId) liefert die
// pdf.js-Seite (auch als Promise). isSnapOn(): ob eingerastet werden soll.
export function createPointPicker({ viewer, loupe, getPdfPage, isSnapOn }) {
  const empty = createSnapIndex([]);
  const pages = new Map(); // pageId -> { index, result }, die zuletzt gebrauchte Seite zuhinterst
  let destroyed = false;

  async function read(pageId, entry) {
    let lines = { segments: [], tooMany: false };
    try {
      const pdfPage = await getPdfPage(pageId);
      const { segments, tooMany } = await readPlanLines(pdfPage);
      lines = { segments: onSheet(segments, pdfPage.view), tooMany };
    } catch (error) {
      console.warn(error); // dann eben ohne Einrasten an Linien
    }
    const index = createSnapIndex(lines.segments);
    if (!destroyed) entry.index = index;
    return { size: index.size, tooMany: lines.tooMany };
  }

  // Der Eintrag der Seite; liest ihre Linien, wenn sie noch nicht da sind.
  function entryOf(pageId) {
    let entry = pages.get(pageId);
    pages.delete(pageId);
    if (!entry) {
      entry = { index: null, result: null };
      entry.result = read(pageId, entry);
      while (pages.size >= KEPT) pages.delete(pages.keys().next().value);
    }
    pages.set(pageId, entry);
    return entry;
  }

  return {
    // Bei jeder Bewegung: pdfPoint ist die Stelle unter Finger oder Zeiger, event das
    // Zeigerereignis. extra: schon gesetzte Messpunkte der Seite, an denen auch
    // eingerastet wird. from: Anfang der Strecke, für Umschalt.
    // Liefert { point, snap: 'end' | 'cross' | null } und zeigt die Lupe dort.
    track(pageId, pdfPoint, event, { extra = [], from = null } = {}) {
      const transform = destroyed ? null : viewer.transformFor(pageId);
      if (!transform) return { point: pdfPoint, snap: null };
      const sheet = sheetOf(transform);
      let point = [clamp(pdfPoint[0], sheet[0], sheet[2]), clamp(pdfPoint[1], sheet[1], sheet[3])];
      let snap = null;
      const { index } = entryOf(pageId); // liest beim ersten Mal im Hintergrund
      if (event.shiftKey && from) {
        point = held(from, pdfPoint, sheet); // die Richtung gilt der Stelle des Zeigers, auch neben dem Blatt
      } else if (isSnapOn()) {
        // Bis die Linien da sind, gelten nur die eigenen Punkte.
        const target = (index ?? empty).nearest(point, RADIUS / transform.scale, extra);
        if (target && inside(target.point, sheet)) {
          point = target.point;
          snap = target.kind;
        }
      }
      loupe.show(pageId, point, [event.clientX, event.clientY], { pointerType: event.pointerType, snap });
      return { point, snap };
    },

    release() {
      loupe.hide();
    },

    // Liest die Linien der Seite und merkt sie sich. Liefert { size, tooMany }:
    // size ist die Zahl der Abschnitte zum Einrasten (0 bei einem Scan).
    linesOf(pageId) {
      if (destroyed) return Promise.resolve({ size: 0, tooMany: false });
      return entryOf(pageId).result;
    },

    destroy() {
      destroyed = true;
      pages.clear();
      loupe.hide();
    },
  };
}
