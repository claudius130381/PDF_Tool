// Linien einer Seite zum Einrasten: gelesen aus den Zeichenbefehlen, die pdf.js
// liefert (Operatorliste), im Benutzerraum der Seite. Nichts wird gezeichnet.
import { OPS, AnnotationMode } from '../vendor/pdfjs/pdf.min.mjs';

// Mehr Abschnitte hat kein Plan, auf dem Einrasten noch flüssig bliebe: dann bleibt es aus.
export const MAX_SEGMENTS = 150_000;

const IDENTITY = [1, 0, 0, 1, 0, 0];

// Befehle, die den zuletzt gebauten Pfad zeichnen. close: der letzte Teilpfad
// wird vorher geschlossen; fill: jeder offene Teilpfad gilt als geschlossen.
const PAINT = new Map([
  [OPS.stroke, {}],
  [OPS.closeStroke, { close: true }],
  [OPS.fill, { fill: true }],
  [OPS.eoFill, { fill: true }],
  [OPS.fillStroke, { fill: true }],
  [OPS.eoFillStroke, { fill: true }],
  [OPS.closeFillStroke, { fill: true }],
  [OPS.closeEOFillStroke, { fill: true }],
]);

// Matrix m wirkt vor ctm (wie „cm“ im PDF).
const multiply = (ctm, m) => [
  ctm[0] * m[0] + ctm[2] * m[1],
  ctm[1] * m[0] + ctm[3] * m[1],
  ctm[0] * m[2] + ctm[2] * m[3],
  ctm[1] * m[2] + ctm[3] * m[3],
  ctm[0] * m[4] + ctm[2] * m[5] + ctm[4],
  ctm[1] * m[4] + ctm[3] * m[5] + ctm[5],
];

// Ein Pfad aus OPS.constructPath: Abschnitte in den Koordinaten des Pfads.
// lines: gezeichnete Abschnitte; open: je offenem Teilpfad der Abschnitt, der ihn schliessen würde;
// last: dieser Abschnitt für den letzten Teilpfad, null wenn der schon geschlossen ist.
// Von Kurven zählen nur die Enden, als Abschnitte der Länge 0.
function pathSegments(ops, coords) {
  const lines = [];
  const open = [];
  let i = 0;
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let drawn = false; // der laufende Teilpfad hat schon einen Abschnitt
  let last = null;
  const leave = () => {
    last = drawn && (x !== startX || y !== startY) ? [x, y, startX, startY] : null;
    if (last) open.push(last);
    drawn = false;
  };
  const curve = (count) => {
    lines.push([x, y, x, y]);
    x = coords[i + count - 2];
    y = coords[i + count - 1];
    lines.push([x, y, x, y]);
    i += count;
    drawn = true;
  };
  for (const op of ops) {
    if (op === OPS.moveTo) {
      leave();
      x = startX = coords[i];
      y = startY = coords[i + 1];
      i += 2;
    } else if (op === OPS.lineTo) {
      lines.push([x, y, coords[i], coords[i + 1]]);
      x = coords[i];
      y = coords[i + 1];
      i += 2;
      drawn = true;
    } else if (op === OPS.curveTo) {
      curve(6);
    } else if (op === OPS.curveTo2 || op === OPS.curveTo3) {
      curve(4);
    } else if (op === OPS.closePath) {
      if (drawn && (x !== startX || y !== startY)) lines.push([x, y, startX, startY]);
      x = startX;
      y = startY;
      drawn = false;
    } else if (op === OPS.rectangle) {
      leave();
      const x0 = coords[i];
      const y0 = coords[i + 1];
      const x1 = x0 + coords[i + 2];
      const y1 = y0 + coords[i + 3];
      i += 4;
      lines.push([x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]);
      x = startX = x0;
      y = startY = y0;
    }
  }
  leave();
  return { lines, open, last };
}

// Liefert { segments, tooMany }: gerade Abschnitte [x1, y1, x2, y2] aller Pfade,
// die gezeichnet werden (Strich oder Füllung). Beschneidungspfade, Text, Bilder
// und Anmerkungen zählen nicht. Bei mehr als MAX_SEGMENTS: tooMany, keine Abschnitte.
export async function readPlanLines(pdfPage) {
  const { fnArray, argsArray } = await pdfPage.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
  const segments = [];
  const stack = [];
  let ctm = IDENTITY;
  let path = null;
  for (let n = 0; n < fnArray.length; n += 1) {
    const fn = fnArray[n];
    const args = argsArray[n];
    if (fn === OPS.constructPath) {
      path = args;
    } else if (fn === OPS.endPath) {
      path = null; // nur Beschneidung, oder gar nichts
    } else if (PAINT.has(fn)) {
      if (!path) continue;
      const { close, fill } = PAINT.get(fn);
      const { lines, open, last } = pathSegments(path[0], path[1]);
      path = null;
      if (fill) for (const line of open) lines.push(line);
      else if (close && last) lines.push(last);
      if (segments.length + lines.length > MAX_SEGMENTS) return { segments: [], tooMany: true };
      const [a, b, c, d, e, f] = ctm;
      for (const [x1, y1, x2, y2] of lines) {
        segments.push([a * x1 + c * y1 + e, b * x1 + d * y1 + f, a * x2 + c * y2 + e, b * x2 + d * y2 + f]);
      }
    } else if (fn === OPS.save || fn === OPS.beginGroup) {
      stack.push(ctm);
    } else if (fn === OPS.restore || fn === OPS.endGroup || fn === OPS.paintFormXObjectEnd) {
      ctm = stack.pop() ?? ctm;
    } else if (fn === OPS.transform) {
      ctm = multiply(ctm, args);
    } else if (fn === OPS.paintFormXObjectBegin) {
      stack.push(ctm);
      if (args?.[0]) ctm = multiply(ctm, args[0]);
    }
  }
  return { segments, tooMany: false };
}
