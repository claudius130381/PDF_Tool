// Drehen wie ein Blatt Papier: Aufrechtes (Text, Häkchen, Beschriftung,
// Unterschrift, Foto) merkt sich in el.rotation die Drehung der Seite beim
// Erstellen und dreht sich danach mit ihr. Ohne die Angabe gilt die aktuelle.

// Ein Winkel in Grad als nächstes Vielfaches von 90, von 0 bis 270.
export const quarterTurn = (degrees) => (((Math.round(degrees / 90) * 90) % 360) + 360) % 360;

// /Rotate einer Seite aus pdf-lib, so wie es in der Datei steht; NaN, wenn es
// keine Zahl ist.
export function writtenRotation(page) {
  try {
    return page.getRotation().angle;
  } catch (error) {
    return NaN;
  }
}

// Die Drehung dieser Seite, für Anzeige und Export: 0, 90, 180 oder 270, auch wenn
// in der Datei etwas Krummes steht.
export const rotationOf = (page) => quarterTurn(writtenRotation(page) || 0);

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
