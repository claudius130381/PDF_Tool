// Platz der Beschriftung einer Änderungswolke (rein).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { labelArea, onPage, labelSpot, relabel, movedLabel, heldOnPage } from '../js/cloudlabel.js';
import { makeTransform } from '../js/coords.js';

const page = makeTransform({ box: [0, 0, 595, 842], rotation: 0, scale: 1 });
const OFF = 10.14; // Bogen 7.14 + 12/4
const RECT = [100, 600, 300, 700];
const label = (x, y, text = 'Rev. B', w = 40) => ({ x, y, w, text, size: 12 });
const cloud = (rect, fields) => ({ type: 'cloud', rect, bump: 14, label: fields });
const inside = (transform, l) => onPage(transform, transform.toScreen([l.x, l.y]), labelArea(transform, l));

test('Fläche: Zeilen mal Zeilenhöhe, im Massstab', () => {
  const zoomed = makeTransform({ box: [0, 0, 595, 842], rotation: 0, scale: 2 });
  const { width, height } = labelArea(zoomed, label(0, 0, 'eins\nzwei'));
  assertClose(height, 2 * 14.4 * 2);
  assert(width > 30 && width <= 80, `${width}`);
});

test('Platz: rechts oben, sonst links oben', () => {
  const right = labelSpot(page, RECT, 14, 12, 'Rev. B');
  assertClose([right.x, right.y], [300 + OFF, 700], 0.1);
  const left = labelSpot(page, [480, 780, 575, 830], 14, 12, 'Fundament');
  assertClose([left.x + left.w, left.y], [480 - OFF, 830], 0.5);
});

test('Gedrehte Seite: der Platz liegt am Bildschirm rechts oben', () => {
  const turned = makeTransform({ box: [0, 0, 595, 842], rotation: 90, scale: 1 });
  const spot = labelSpot(turned, [200, 300, 300, 500], 14, 12, 'Rev. B');
  assertClose([spot.x, spot.y], [200, 500 + OFF], 0.1);
});

test('Verschoben: starr, solange die Beschriftung ganz auf der Seite bleibt', () => {
  const el = cloud(RECT, label(310, 700));
  assertEqual(movedLabel(page, el, [200, 600, 400, 700], label(410, 700)), label(410, 700));
});

test('Verschoben über den Rand: neuer Platz für das neue Rechteck', () => {
  const el = cloud(RECT, label(310, 700));
  const moved = movedLabel(page, el, [390, 600, 590, 700], label(600, 700));
  assert(inside(page, moved), `${moved.x}`);
  assertClose(moved.x + moved.w, 390 - OFF, 0.5);
});

test('Ohne Text bleibt die Lage, wie sie ist', () => {
  const empty = label(600, 900, '', 0);
  assertEqual(movedLabel(page, cloud(RECT, empty), RECT, empty), empty);
});

test('Allein gezogen: auf die Seite zurückgehalten', () => {
  const { width } = labelArea(page, label(590, 900)); // die Breite des Texts, nicht w
  assertClose([heldOnPage(page, label(590, 900)).x, heldOnPage(page, label(590, 900)).y], [595 - width, 842], 0.5);
  assertClose([heldOnPage(page, label(-30, 5)).x, heldOnPage(page, label(-30, 5)).y], [0, 14.4], 0.5);
  assertEqual(heldOnPage(page, label(100, 100)), label(100, 100));
});

test('Neu beschriftet: selbst gesetzt sucht neu, verschoben bleibt', () => {
  const auto = { ...label(0, 0, 'A'), ...labelSpot(page, RECT, 14, 12, 'A') };
  const long = 'Bewehrung gemäss Plan 17 ergänzen';
  const grown = relabel(page, cloud(RECT, auto), [300, 600, 500, 700], long);
  assert(inside(page, grown) && grown.x < 300, `${grown.x}`);
  const kept = relabel(page, cloud(RECT, label(100, 300)), RECT, 'neu');
  assertEqual([kept.x, kept.y, kept.text], [100, 300, 'neu']);
});
