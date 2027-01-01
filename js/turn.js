// Drehen wie ein Blatt Papier: Aufrechtes (Text, Häkchen, Beschriftung,
// Unterschrift, Foto) merkt sich in el.rotation die Drehung der Seite beim
// Erstellen und dreht sich danach mit ihr. Ohne die Angabe gilt die aktuelle.

// Um so viel (0, 90, 180, 270, im Uhrzeigersinn) steht das Element am
// Bildschirm gedreht. transform wie viewer.transformFor.
export const turnOf = ({ rotation }, transform) => (
  (transform.rotation - (rotation ?? transform.rotation) + 360) % 360);

// Rahmen am Bildschirm, nachdem er um [cx, cy] gedreht wurde.
export function turnBox({ left, top, width, height }, turn, [cx, cy]) {
  if (!turn) return { left, top, width, height };
  const spin = ([x, y]) => ({
    90: [cx - (y - cy), cy + (x - cx)],
    180: [2 * cx - x, 2 * cy - y],
    270: [cx + (y - cy), cy - (x - cx)],
  })[turn];
  const [ax, ay] = spin([left, top]);
  const [bx, by] = spin([left + width, top + height]);
  return { left: Math.min(ax, bx), top: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
}

export const turnAttribute = (turn, [x, y]) => `rotate(${turn} ${x} ${y})`;

// Ein Eingabefeld, gerechnet in der Ansicht des Elements (view), an seinen Platz
// am gedrehten Bildschirm (transform) setzen.
export function placeField(field, view, transform, left, top) {
  const turn = (transform.rotation - view.rotation + 360) % 360;
  const [x, y] = turn ? transform.toScreen(view.toPdf([left, top])) : [left, top];
  Object.assign(field.style, {
    left: `${x}px`, top: `${y}px`, transformOrigin: '0 0', transform: turn ? `rotate(${turn}deg)` : '',
  });
}
