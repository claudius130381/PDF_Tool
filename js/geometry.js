// Verschieben und Vergrössern von Elementen aller Typen (rein). Rahmen am
// Bildschirm: { left, top, width, height } in CSS-Pixeln der Seite.

const MIN_SIZE = 12; // kleinster Rahmen in CSS-Pixeln

// Wendet map(Punkt) auf alle Koordinaten des Elements an; liefert nur die
// geänderten Felder.
export function mapCoordinates(el, map) {
  const patch = {};
  const pairs = (numbers) => {
    const result = [];
    for (let i = 0; i < numbers.length; i += 2) result.push(...map([numbers[i], numbers[i + 1]]));
    return result;
  };
  if ('x' in el) [patch.x, patch.y] = map([el.x, el.y]);
  if ('x1' in el) [patch.x1, patch.y1, patch.x2, patch.y2] = pairs([el.x1, el.y1, el.x2, el.y2]);
  if (el.rect) {
    const [ax, ay, bx, by] = pairs(el.rect);
    patch.rect = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  }
  if (el.points) patch.points = el.points.map(map);
  if (el.quads) patch.quads = el.quads.map(pairs);
  if (el.label) patch.label = { ...el.label, ...mapCoordinates(el.label, map) };
  return patch;
}

// Typen mit festem Seitenverhältnis.
export const keepsAspect = (type) => ['mark', 'signature', 'image'].includes(type);

// Neuer Rahmen, wenn die Ecke um dx, dy gezogen wird. corner: { right, bottom }
// sagt, welche Ecke; die gegenüberliegende bleibt stehen.
export function resizeBox(from, { right, bottom }, dx, dy, aspect = false) {
  const atLeast = (size) => Math.min(MIN_SIZE, size);
  let width = Math.max(atLeast(from.width), from.width + (right ? dx : -dx));
  let height = Math.max(atLeast(from.height), from.height + (bottom ? dy : -dy));
  if (aspect) {
    const shorter = Math.min(from.width, from.height);
    const factor = Math.max(width / from.width, height / from.height, atLeast(shorter) / shorter);
    width = from.width * factor;
    height = from.height * factor;
  }
  return {
    left: right ? from.left : from.left + from.width - width,
    top: bottom ? from.top : from.top + from.height - height,
    width,
    height,
  };
}

// Änderung am Element, damit sein Rahmen from danach auf to liegt. Text ändert
// nur die Breite, die Höhe ergibt sich aus dem Umbruch.
export function resizePatch(el, transform, from, to) {
  const ratio = (a, b) => (b === 0 ? 1 : a / b);
  const fx = ratio(to.width, from.width);
  const fy = ratio(to.height, from.height);
  const text = el.type === 'text';
  const patch = mapCoordinates(el, (point) => {
    const [x, y] = transform.toScreen(point);
    return transform.toPdf([to.left + (x - from.left) * fx, text ? y : to.top + (y - from.top) * fy]);
  });
  if (text) patch.w = el.w * fx;
  if (el.type === 'mark') patch.size = el.size * fx;
  return patch;
}
