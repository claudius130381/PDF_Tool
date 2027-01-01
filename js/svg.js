// Ein SVG-Element mit Attributen.
export function svg(name, attributes = {}, ...children) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  el.append(...children);
  return el;
}

export const cssColor = (color) => `rgb(${color.map((value) => Math.round(value * 255)).join(' ')})`;
