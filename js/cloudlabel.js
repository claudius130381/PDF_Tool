// Platz der Beschriftung einer Änderungswolke (rein). Gerechnet wird, wie man
// die Seite sieht (transform wie viewer.transformFor), gespeichert im
// Benutzerraum: { x, y } oben links der ersten Zeile, w die längste Zeile.
import { labelOffset, BUMP, LABEL_SIZE } from './cloudpath.js';
import { layoutText, LINE_HEIGHT } from './export/pdfops.js';

const WRAP_EMS = 20; // mal Schriftgrösse: so breit darf eine Beschriftung mindestens werden

// Mit Pfeil (label.arrow) steht das Textfeld um so viel weiter von der Wolke weg.
export const arrowGap = (label, size = label.size ?? LABEL_SIZE) => (label?.arrow ? 3 * size : 0);

const clamp = (value, max) => Math.max(0, Math.min(value, max));
const longest = (lines) => Math.max(...lines.map((line) => line.width));

// Fläche am Bildschirm für umbrochene Zeilen.
const areaOf = (transform, lines, size) => ({
  width: longest(lines) * transform.scale,
  height: lines.length * size * LINE_HEIGHT * transform.scale,
});

// Fläche der Beschriftung, wie sie gespeichert ist.
export function labelArea(transform, { text, size = LABEL_SIZE, w = Infinity }) {
  return areaOf(transform, layoutText(text, size, w), size);
}

// Liegt eine Fläche mit der Ecke oben links (x, y) ganz auf der Seite?
export const onPage = (transform, [x, y], { width, height }) => (
  x >= -0.5 && y >= -0.5 && x + width <= transform.width + 0.5 && y + height <= transform.height + 0.5);

// Der Text neben der Wolke rect, umbrochen bei höchstens der Wolkenbreite oder
// WRAP_EMS Schriftgrössen: { lines, w }.
function wrap(transform, rect, size, text) {
  const { scale } = transform;
  const most = Math.min(Math.max(transform.rectToScreen(rect).width / scale, WRAP_EMS * size), transform.width / scale);
  const lines = layoutText(text, size, most);
  // So breit wie die längste Zeile: bricht gleich um, und /Rect bleibt auf der Seite.
  return { lines, w: longest(lines) };
}

// Neben der Wolke, frei von den Bögen: rechts oben, sonst links oben, rechts
// unten, links unten; bei sehr breiter Wolke darüber oder darunter. Passt nichts,
// steht der Text in der Wolke.
// away: zusätzlicher Abstand in Punkten, siehe arrowGap.
export function labelSpot(transform, rect, bump, size, text, away = 0) {
  const box = transform.rectToScreen(rect);
  const off = (labelOffset(rect, bump, size) + away) * transform.scale;
  const { lines, w } = wrap(transform, rect, size, text);
  const area = areaOf(transform, lines, size);
  const [right, left] = [box.left + box.width + off, box.left - off - area.width];
  const [top, bottom] = [box.top, box.top + box.height - area.height];
  const along = clamp(box.left, transform.width - area.width);
  const spot = [
    [right, top], [left, top], [right, bottom], [left, bottom],
    [along, box.top - off - area.height], [along, box.top + box.height + off],
  ].find((corner) => onPage(transform, corner, area)) ?? [
    clamp(box.left + off, transform.width - area.width),
    clamp(box.top + off, transform.height - area.height),
  ];
  const [x, y] = transform.toPdf(spot);
  return { x, y, w };
}

const automatic = (transform, el, rect, text) => {
  const size = el.label.size ?? LABEL_SIZE;
  return { ...el.label, ...labelSpot(transform, rect, el.bump ?? BUMP, size, text, arrowGap(el.label, size)), text };
};

// Die Beschriftung label, wenn die Wolke von el nun rect ist: bleibt, solange sie
// ganz auf der Seite liegt, sonst bekommt sie einen neuen Platz.
export function movedLabel(transform, el, rect, label) {
  if (!label.text) return label;
  const fits = onPage(transform, transform.toScreen([label.x, label.y]), labelArea(transform, label));
  return fits ? label : automatic(transform, { ...el, label }, rect, label.text);
}

// Für sich gezogen: auf der Seite gehalten.
export function heldOnPage(transform, label) {
  const at = transform.toScreen([label.x, label.y]);
  const area = labelArea(transform, label);
  if (onPage(transform, at, area)) return label;
  const [x, y] = transform.toPdf([clamp(at[0], transform.width - area.width), clamp(at[1], transform.height - area.height)]);
  return { ...label, x, y };
}

// Die Beschriftung von el, wenn die Wolke rect und der Text text wird: eine von
// selbst gesetzte sucht ihren Platz neu, eine verschobene bleibt, solange sie auf
// die Seite passt. shifted: wohin eine verschobene mit dem Rechteck wandert.
export function relabel(transform, el, rect, text, shifted = el.label) {
  const { label } = el;
  if (!label.text) return automatic(transform, el, rect, text);
  const size = label.size ?? LABEL_SIZE;
  const spot = labelSpot(transform, el.rect, el.bump ?? BUMP, size, label.text, arrowGap(label, size));
  if (Math.hypot(spot.x - label.x, spot.y - label.y) < 0.5) return automatic(transform, el, rect, text);
  const { lines, w } = wrap(transform, rect, size, text);
  const at = transform.toScreen([shifted.x, shifted.y]);
  return onPage(transform, at, areaOf(transform, lines, size))
    ? { ...shifted, w, text } : automatic(transform, el, rect, text);
}
