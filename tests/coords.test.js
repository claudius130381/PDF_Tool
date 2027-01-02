import { test, assertEqual, assertClose } from './runner.js';
import { makeTransform } from '../js/coords.js';

const t = (rotation, scale = 1, box = [0, 0, 600, 800]) => makeTransform({ box, rotation, scale });

test('rot 0', () => { assertClose(t(0).toScreen([0, 800]), [0, 0]); assertClose(t(0).toScreen([600, 0]), [600, 800]); });
test('rot 90', () => { const m = t(90); assertEqual([m.width, m.height], [800, 600]);
  assertClose(m.toScreen([0, 0]), [0, 0]); assertClose(m.toScreen([0, 800]), [800, 0]); assertClose(m.toScreen([600, 0]), [0, 600]); });
test('rot 180', () => { assertClose(t(180).toScreen([0, 0]), [600, 0]); });
test('rot 270', () => { assertClose(t(270).toScreen([0, 0]), [800, 600]); });
test('Box-Ursprung', () => { assertClose(t(0, 1, [10, 20, 610, 820]).toScreen([10, 820]), [0, 0]); });
test('Massstab', () => { assertClose(t(0, 2).toScreen([600, 0]), [1200, 1600]); });
test('hin und zurück', () => { for (const r of [0, 90, 180, 270]) { const m = t(r, 1.5, [10, 20, 610, 820]);
  assertClose(m.toPdf(m.toScreen([123, 456])), [123, 456]); } });
test('rectToScreen rot 90', () => { assertEqual(t(90).rectToScreen([0, 0, 100, 50]), { left: 0, top: 0, width: 50, height: 100 }); });
// Box [10,20,610,820]: der Punkt [110,620] liegt 100 von links und 200 von oben.
test('Box-Ursprung rot 180', () => { const m = t(180, 1, [10, 20, 610, 820]); assertEqual([m.width, m.height], [600, 800]);
  assertClose(m.toScreen([10, 820]), [600, 800]); assertClose(m.toScreen([110, 620]), [500, 600]); });
test('Box-Ursprung rot 270', () => { const m = t(270, 1, [10, 20, 610, 820]); assertEqual([m.width, m.height], [800, 600]);
  assertClose(m.toScreen([10, 820]), [0, 600]); assertClose(m.toScreen([110, 620]), [200, 500]); });
test('rectToScreen rot 270', () => { assertEqual(t(270, 1, [10, 20, 610, 820]).rectToScreen([110, 620, 310, 720]),
  { left: 100, top: 300, width: 100, height: 200 }); });
test('userUnit wird durchgereicht, ändert die Umrechnung nicht', () => {
  const m = makeTransform({ box: [0, 0, 600, 800], rotation: 0, scale: 2, userUnit: 3 });
  assertEqual(m.userUnit, 3);
  assertEqual([m.width, m.height], [1200, 1600]);
  assertClose(m.toScreen([600, 0]), [1200, 1600]);
  assertEqual(t(0).userUnit, 1);
});
