// Masse im PDF. Gezeichnet wird nur, was measureGeometry (js/measure.js) liefert:
// dieselben Striche und Zahlen wie am Bildschirm. Als Anmerkung ist die Strecke
// ein echtes Mass (/Line mit /IT /LineDimension und /Measure), das andere
// Programme erkennen; mit «Endgültig einbetten» wird sie Seiteninhalt.
import { PDFHexString } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { MSG } from '../messages.js';
import { MM_PER_POINT, UNITS, DEFAULT_DECIMALS, measureGeometry } from '../measure.js';
import { toWritable, layoutText, nums, fillColor, strokeColor, polylineOps } from './pdfops.js';

const text = (value) => PDFHexString.fromText(value);
const short = (value) => String(Number(value));

// Der Massstab als Text: „1 mm = 100 mm“, Vergrösserung „2 mm = 1 mm“. Ein
// kalibrierter mit vier gültigen Stellen (gerechnet wird mit dem genauen Wert).
function ratioText({ ratio, calibrated }) {
  const round = (value) => short(calibrated ? value.toPrecision(4) : value.toFixed(4));
  return ratio >= 1 ? `1 mm = ${round(ratio)} mm` : `${round(1 / ratio)} mm = 1 mm`;
}

// /Measure: so rechnen andere Programme aus Punkten des Benutzerraums die wahre Länge.
function measureDict(el, userUnit) {
  const decimals = el.decimals ?? DEFAULT_DECIMALS[el.unit];
  const format = (unit, factor) => ({
    Type: 'NumberFormat', U: text(unit), C: factor, D: 10 ** decimals, F: 'D', RD: text('.'), RT: text(''),
  });
  // X: wahre Länge in der gewählten Einheit je Punkt. Länge (D) und Fläche (A)
  // gehen von dieser Einheit aus und rechnen nicht neu um.
  const perPoint = (userUnit * MM_PER_POINT * el.scale.ratio) / UNITS[el.unit];
  return {
    Type: 'Measure', Subtype: 'RL', R: text(ratioText(el.scale)),
    X: [format(el.unit, perPoint)], D: [format(el.unit, 1)], A: [format(`${el.unit}²`, 1)],
  };
}

// Einträge der Anmerkung je Art des Masses. Kettenmass, Fläche und Winkel folgen.
const ENTRIES = {
  distance(el) {
    const offset = el.offset ?? 0;
    return {
      subtype: 'Line',
      extra: {
        L: el.points.flat(),
        IT: 'LineDimension',
        LE: ['Slash', 'Slash'],
        // Hilfslinien: /LL zählt im Uhrzeigersinn der Richtung, offset nach links.
        ...(offset !== 0 && { LL: -offset, LLE: 0, LLO: 0 }),
        Cap: true,
        CP: 'Top',
      },
    };
  },
};

// Die Zahl: at ist die Mitte der Grundlinie, angle in Grad im Benutzerraum.
function labelOps({ text: shown, at, angle }, el, font, warn) {
  const { text: writable, replaced } = toWritable(shown);
  if (replaced) warn(MSG.CHAR_REPLACED);
  const radians = (angle * Math.PI) / 180;
  const [cos, sin] = [Math.cos(radians), Math.sin(radians)].map((value) => Number(value.toFixed(6)));
  const [{ width }] = layoutText(writable, el.size, Infinity);
  const start = [at[0] - (cos * width) / 2, at[1] - (sin * width) / 2];
  return `${cos} ${sin} ${-sin} ${cos} ${nums(start)} Tm\n${font.encodeText(writable)} Tj`;
}

// Renderer für „measure“, siehe elements.js. ctx.rotation ist die Drehung der
// Seite in der Datei: Die Zahl ist dort von unten oder von rechts lesbar.
export function renderMeasure(el, { fonts, rotation, userUnit = 1, pageScale, warn }) {
  const entries = ENTRIES[el.kind]?.(el);
  const { strokes, labels, bounds } = measureGeometry(el, { userUnit, rotation, pageScale });
  if (!entries || strokes.length === 0) return null;
  const ops = [
    strokeColor(el.color),
    // Rund wie am Bildschirm: so ragt nichts über bounds hinaus.
    `${nums(el.width)} w 1 J 1 j`,
    ...strokes.map((points) => `${polylineOps(points)}\nS`),
  ];
  if (labels.length > 0) {
    ops.push('BT', `/Helv ${nums(el.size)} Tf`, fillColor(el.color), ...labels.map((label) => labelOps(label, el, fonts.helv, warn)), 'ET');
  }
  // Ohne gültigen Massstab gibt es keine Zahl: dann auch kein /Contents und kein /Measure.
  const measured = labels.length > 0 && {
    Contents: text(labels.map((label) => label.text).join(' ')),
    Measure: measureDict(el, userUnit),
  };
  return {
    subtype: entries.subtype,
    rect: bounds,
    ops: ops.join('\n'),
    resources: labels.length > 0 ? { Font: { Helv: fonts.helv.ref } } : {},
    extra: { ...entries.extra, C: el.color, BS: { W: el.width }, ...measured },
  };
}
