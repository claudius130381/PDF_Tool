// Welches Element der Ebene ein Druck meint: nach der wirklichen Nähe.
//
// Direkt getroffen (Abstand 0) ist, was zu sehen ist. Daneben zählen zwei
// unsichtbare Flächen: der ergänzte Rand kleiner Elemente (.pad, Abstand zu
// ihrer Fläche) und der breite Rand einer Form (.halo, Abstand zu ihrem Strich).

const STEP = 2; // px, so fein wird der Strich einer Form abgetastet

// Abstand eines Punkts vom Rahmen, innerhalb 0.
const distance = ([x, y], { left, top, width, height }) => Math.hypot(
  Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height));

// Abstand vom sichtbaren Strich; der Rand liegt über ihm und hat seinen Verlauf.
// Rechnet eine Form ihn selbst (halo.strokeDistance), entfällt das Abtasten.
function strokeDistance(halo, [x, y]) {
  let best = halo.strokeDistance?.([x, y]) ?? Infinity;
  if (!halo.strokeDistance) {
    const length = halo.getTotalLength();
    for (let at = 0; ; at += STEP) {
      const point = halo.getPointAtLength(Math.min(at, length));
      best = Math.min(best, Math.hypot(point.x - x, point.y - y));
      if (at >= length) break;
    }
  }
  return Math.max(0, best - Number(halo.previousElementSibling.getAttribute('stroke-width')) / 2);
}

// Umschliesst der Umriss (Rechteck, Oval, Wolke) die Fläche? Dann ist sie umrahmt.
function frames(halo, core) {
  if (!halo.matches('rect, ellipse, .frames')) return false;
  const { x, y, width, height } = halo.getBBox();
  return core.left >= x && core.top >= y && core.left + core.width <= x + width && core.top + core.height <= y + height;
}

// point: in CSS-Pixeln der Seite, client: im Fenster. cores: g.element -> seine
// sichtbare Fläche. exact lässt die ergänzten Ränder kleiner Elemente weg.
// Ohne exact weicht zudem eine grosse Fläche (Leuchtstift, Unterschrift), die
// unter dem Rand einer darüber gezeichneten Form liegt, dieser Form – ausser die
// Form umrahmt sie.
// Liefert { id, halo: nur der breite Rand einer Form ist getroffen, away: Abstand
// zur sichtbaren Fläche in CSS-Pixeln } oder null.
export function hitElement(layer, point, [clientX, clientY], { cores, exact, large }) {
  const found = new Map(); // g.element -> Treffer, oberstes zuerst
  for (const node of document.elementsFromPoint(clientX, clientY)) {
    const group = layer.contains(node) ? node.closest('.element') : null;
    if (!group) continue;
    const halo = node.matches('.halo') ? node : null;
    const pad = node.matches('.pad');
    let away = 0;
    if (halo) away = strokeDistance(halo, point);
    else if (pad) away = distance(point, cores.get(group));
    if (exact && pad && away > 0) continue;
    const hit = found.get(group) ?? { group, id: group.dataset.id, away: Infinity };
    if (halo) hit.halo = halo;
    if (away < hit.away) Object.assign(hit, { away, soft: Boolean(halo) && away > 0 });
    found.set(group, hit);
  }
  const hits = [...found.values()];
  const yields = (area) => {
    const core = cores.get(area.group);
    return area.away === 0 && !area.halo && (core.width >= large || core.height >= large)
      && hits.some(({ group, halo }) => halo && !frames(halo, core)
        && area.group.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING);
  };
  let best = null;
  for (const hit of hits) {
    if ((exact || !yields(hit)) && (!best || hit.away < best.away)) best = hit;
  }
  return best && { id: best.id, halo: best.soft, away: best.away };
}
