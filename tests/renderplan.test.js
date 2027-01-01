import { test, assert, assertEqual, assertClose } from './runner.js';
import { planRender, MAX_CANVAS_PIXELS, MAX_CANVAS_SIDE } from '../js/renderplan.js';

test('kleine Seite: nur Basis, volle Schärfe', () => {
  const r = planRender({ pageW: 600, pageH: 800, scale: 1, dpr: 2, view: null });
  assertEqual([r.base.w, r.base.h, r.detail], [1200, 1600, null]);
});

test('grosse Seite: Basis gedeckelt, Seitenverhältnis bleibt', () => {
  const r = planRender({ pageW: 9536, pageH: 6736, scale: 4, dpr: 3, view: { x: 1000, y: 1000, w: 390, h: 700 } });
  assert(r.base.w * r.base.h <= 5_000_000);
  assert(r.base.w <= 4096 && r.base.h <= 4096);
  assertClose(r.base.w / r.base.h, 9536 / 6736, 0.01);
  assert(r.detail !== null);
  assert(r.detail.w * r.detail.h <= 5_000_000);
});

test('Ausschnitt wird auf die Seite begrenzt', () => {
  const r = planRender({ pageW: 9536, pageH: 6736, scale: 4, dpr: 3, view: { x: 9400, y: 6600, w: 390, h: 700 } });
  assert(r.detail.x + r.detail.w / r.detail.scale <= 9536 + 0.01);
});

test('Ausschnitt ausserhalb der Seite oder ohne Gewinn: kein Detail', () => {
  const big = { pageW: 9536, pageH: 6736, scale: 4, dpr: 3 };
  assertEqual(planRender({ ...big, view: { x: 0, y: 7000, w: 390, h: 700 } }).detail, null);
  assertEqual(planRender({ ...big, view: { x: -500, y: 0, w: 390, h: 700 } }).detail, null);
  assertEqual(planRender({ ...big, view: { x: 0, y: 0, w: 9536, h: 6736 } }).detail, null);
});

test('sehr langer Streifen bleibt unter der Seitenlänge', () => {
  const r = planRender({ pageW: 100, pageH: 20000, scale: 1, dpr: 2, view: { x: -10, y: 100, w: 390, h: 700 } });
  assert(r.base.h <= MAX_CANVAS_SIDE && r.base.w * r.base.h <= MAX_CANVAS_PIXELS);
  assertEqual([r.detail.x, r.detail.y, r.detail.w, r.detail.h, r.detail.scale], [0, 100, 200, 1400, 2]);
});
