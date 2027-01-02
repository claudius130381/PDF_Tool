import { test, assert, assertEqual, assertThrows } from './runner.js';
import { createState, createStore, newId } from '../js/model.js';

const store = (pageCount = 3) => createStore(createState(new Uint8Array([1, 2, 3]), 'a.pdf', pageCount));
const note = (id, pageId = 'p1') => ({ id, pageId, type: 'note', x: 10, y: 20, text: 'Hallo' });
const add = (s, id, pageId) => s.dispatch({ type: 'addElement', element: note(id, pageId) });
const pageIds = (s) => s.get().pages.map((p) => p.id);

test('addElement rückgängig und wiederholen', () => {
  const s = store();
  add(s, 'e1');
  s.undo();
  assertEqual(s.get().elements.length, 0);
  s.redo();
  assertEqual(s.get().elements.length, 1);
});

test('removePage entfernt Elemente, undo bringt beides zurück', () => {
  const s = store();
  add(s, 'e1', 'p2');
  add(s, 'e2', 'p1');
  s.dispatch({ type: 'removePage', pageId: 'p2' });
  assertEqual(pageIds(s), ['p1', 'p3']);
  assertEqual(s.get().elements.map((e) => e.id), ['e2']);
  s.undo();
  assertEqual(pageIds(s), ['p1', 'p2', 'p3']);
  assertEqual(s.get().elements.map((e) => e.id), ['e1', 'e2']);
});

test('letzte Seite lässt sich nicht löschen', () => {
  const s = store(1);
  const before = s.get();
  assertThrows(() => s.dispatch({ type: 'removePage', pageId: 'p1' }), 'LAST_PAGE');
  assert(s.get() === before, 'Zustand verändert');
  assert(!s.canUndo(), 'Verlauf verändert');
});

test('rotatePage rechnet modulo 360', () => {
  const s = store();
  const rotate = (by) => s.dispatch({ type: 'rotatePage', pageId: 'p1', by });
  for (let i = 0; i < 4; i += 1) rotate(90);
  assertEqual(s.get().pages[0].addRotation, 0);
  rotate(-90);
  assertEqual(s.get().pages[0].addRotation, 270);
});

test('movePage verschiebt an den Zielindex', () => {
  const s = store();
  s.dispatch({ type: 'movePage', pageId: 'p1', toIndex: 2 });
  assertEqual(pageIds(s), ['p2', 'p3', 'p1']);
});

test('appendDoc fügt Seiten nach afterPageId ein', () => {
  const s = store();
  const bytes = new Uint8Array([4, 5]);
  s.dispatch({ type: 'appendDoc', docId: 'd2', bytes, name: 'b.pdf', pageCount: 2, afterPageId: 'p1' });
  const { pages, docs } = s.get();
  assertEqual(pages.length, 5);
  assertEqual(pages.slice(1, 3).map((p) => [p.docId, p.srcIndex, p.addRotation]), [['d2', 0, 0], ['d2', 1, 0]]);
  assertEqual([pages[0].id, pages[3].id, pages[4].id], ['p1', 'p2', 'p3']);
  assertEqual(new Set(pageIds(s)).size, 5, 'Seiten-IDs doppelt:');
  assertEqual(docs.d2.name, 'b.pdf');
  assert(docs.d2.bytes === bytes, 'bytes kopiert');
});

test('gleicher coalesceKey ergibt einen Rückgängig-Schritt', () => {
  const s = store();
  add(s, 'e1');
  for (const x of [11, 12, 13]) {
    s.dispatch({ type: 'updateElement', id: 'e1', patch: { x }, coalesceKey: 'drag-e1' });
  }
  assertEqual(s.get().elements[0].x, 13);
  s.undo();
  assertEqual(s.get().elements[0].x, 10);
});

test('Verlauf hat höchstens 100 Schritte', () => {
  const s = store();
  for (let i = 0; i < 101; i += 1) add(s, `e${i}`);
  for (let i = 0; i < 100; i += 1) {
    assert(s.canUndo(), `undo ${i + 1} nicht möglich`);
    s.undo();
  }
  assert(!s.canUndo(), '101. undo möglich');
  s.undo();
  assertEqual(s.get().elements.length, 1);
});

test('markSaved setzt dirty zurück und ist kein Rückgängig-Schritt', () => {
  const s = store();
  add(s, 'e1');
  assertEqual(s.get().dirty, true);
  s.dispatch({ type: 'markSaved' });
  assertEqual(s.get().dirty, false);
  s.undo();
  assertEqual(s.get().elements.length, 0, 'markSaved war ein Schritt:');
  assertEqual(s.get().dirty, true);
  s.dispatch({ type: 'markSaved' });
  assert(s.canRedo(), 'markSaved verwirft redo');
  s.redo();
  assertEqual(s.get().dirty, true);
});

test('createState und newId', () => {
  const bytes = new Uint8Array([1]);
  const state = createState(bytes, 'a.pdf', 2);
  assertEqual(state.pages, [
    { id: 'p1', docId: 'd1', srcIndex: 0, addRotation: 0 },
    { id: 'p2', docId: 'd1', srcIndex: 1, addRotation: 0 },
  ]);
  assertEqual([state.elements, state.formValues, state.images, state.dirty], [[], {}, {}, false]);
  assert(state.docs.d1.bytes === bytes, 'bytes kopiert');
  const a = newId('e');
  assert(a.startsWith('e') && a !== newId('e'), `newId nicht eindeutig: ${a}`);
});

test('updateElement und removeElement ändern nur ihr Element', () => {
  const s = store();
  add(s, 'e1');
  add(s, 'e2');
  const before = s.get();
  s.dispatch({ type: 'updateElement', id: 'e1', patch: { text: 'neu' } });
  assertEqual(s.get().elements.map((e) => e.text), ['neu', 'Hallo']);
  assertEqual(before.elements[0].text, 'Hallo', 'alter Zustand verändert:');
  s.dispatch({ type: 'removeElement', id: 'e1' });
  assertEqual(s.get().elements.map((e) => e.id), ['e2']);
});

test('setFormValue und addImage', () => {
  const s = store();
  s.dispatch({ type: 'setFormValue', name: 'Ort', value: 'Bern' });
  s.dispatch({ type: 'setFormValue', name: 'AGB', value: true });
  const bytes = new Uint8Array([9]);
  s.dispatch({ type: 'addImage', id: 'i1', image: { bytes, mime: 'image/png', width: 1, height: 1 } });
  assertEqual(s.get().formValues, { Ort: 'Bern', AGB: true });
  assert(s.get().images.i1.bytes === bytes, 'bytes kopiert');
});

test('neue Aktion verwirft redo und beendet das Zusammenfassen', () => {
  const s = store();
  add(s, 'e1');
  const move = (x) => s.dispatch({ type: 'updateElement', id: 'e1', patch: { x }, coalesceKey: 'k' });
  move(11);
  s.undo();
  move(12);
  assert(!s.canRedo(), 'redo noch möglich');
  s.undo();
  assertEqual(s.get().elements[0].x, 10);
  s.redo();
  s.dispatch({ type: 'markSaved' });
  move(13);
  s.undo();
  assertEqual(s.get().elements[0].x, 12);
});

test('subscribe meldet jede Änderung bis zur Abmeldung', () => {
  const s = store();
  const seen = [];
  const unsubscribe = s.subscribe((state) => seen.push([state.elements.length, state.dirty]));
  add(s, 'e1');
  s.undo();
  s.redo();
  s.dispatch({ type: 'markSaved' });
  unsubscribe();
  add(s, 'e2');
  assertEqual(seen, [[1, true], [0, true], [1, true], [1, false]]);
});

test('unbekannte Aktion oder Seite wirft und ändert nichts', () => {
  const s = store();
  const before = s.get();
  assertThrows(() => s.dispatch({ type: 'gibtsNicht' }), 'UNKNOWN_ACTION');
  assertThrows(() => s.dispatch({ type: 'movePage', pageId: 'p9', toIndex: 0 }), 'UNKNOWN_PAGE');
  assert(s.get() === before && !s.canUndo(), 'Zustand verändert');
});

test('updateElement und removeElement mit unbekannter id tun nichts', () => {
  const s = store();
  add(s, 'e1');
  add(s, 'e2');
  s.undo();
  s.dispatch({ type: 'markSaved' });
  const before = s.get();
  let calls = 0;
  s.subscribe(() => { calls += 1; });
  s.dispatch({ type: 'updateElement', id: 'gibtsNicht', patch: { x: 1 } });
  s.dispatch({ type: 'removeElement', id: 'gibtsNicht' });
  assert(s.get() === before, 'Zustand verändert');
  assertEqual([s.get().dirty, calls], [false, 0]);
  assert(s.canRedo(), 'redo verworfen');
  s.undo();
  assertEqual(s.get().elements.length, 0, 'ein Rückgängig-Schritt kam dazu:');
});

test('movePage lehnt ungültigen Zielindex ab', () => {
  const s = store();
  const before = s.get();
  for (const toIndex of [-1, 3, 1.5, NaN, '1', undefined]) {
    assertThrows(() => s.dispatch({ type: 'movePage', pageId: 'p1', toIndex }), 'BAD_INDEX');
  }
  assert(s.get() === before && !s.canUndo(), 'Zustand verändert');
});

test('holdsDoc: solange das Dokument da ist oder zurückkommen kann', () => {
  const s = store();
  assertEqual([s.holdsDoc('d1'), s.holdsDoc('d2')], [true, false]);
  s.dispatch({ type: 'appendDoc', docId: 'd2', bytes: new Uint8Array([4]), name: 'b.pdf', pageCount: 1, afterPageId: 'p1' });
  assertEqual(s.holdsDoc('d2'), true);
  s.undo();
  assertEqual(s.holdsDoc('d2'), true);
  add(s, 'e1');
  assertEqual(s.holdsDoc('d2'), false);
});

test('appendDoc lehnt eine vorhandene docId ab', () => {
  const s = store();
  const before = s.get();
  const again = { type: 'appendDoc', docId: 'd1', bytes: new Uint8Array([7]), name: 'x.pdf', pageCount: 1, afterPageId: 'p1' };
  assertThrows(() => s.dispatch(again), 'DUPLICATE_DOC');
  assert(s.get() === before && !s.canUndo(), 'Zustand verändert');
});

test('anderer oder fehlender coalesceKey beendet die Gruppe', () => {
  const s = store();
  add(s, 'e1');
  const move = (x, coalesceKey) => s.dispatch({ type: 'updateElement', id: 'e1', patch: { x }, coalesceKey });
  move(11, 'a');
  move(12, 'b');
  move(13, 'a');
  move(14, undefined);
  move(15, 'a');
  for (const x of [14, 13, 12, 11, 10]) {
    s.undo();
    assertEqual(s.get().elements[0].x, x);
  }
});

const SCALE_100 = { ratio: 100, calibrated: false };
const SCALE_50 = { ratio: 50, calibrated: true };
const measure = (id, ratio, pageId = 'p1') => ({
  id, pageId, type: 'measure', kind: 'distance', points: [[0, 0], [10, 0]], offset: 0,
  scale: { ratio, calibrated: false }, unit: 'm', decimals: 2, color: [0, 0, 0], width: 1, size: 10,
});
const scaleOf = (s, pageId = 'p1') => s.get().pages.find((p) => p.id === pageId).scale;
const ratios = (s) => s.get().elements.map((el) => el.scale?.ratio);

test('setPageScale setzt den Massstab der Seite, Rückgängig entfernt ihn', () => {
  const s = store();
  s.dispatch({ type: 'setPageScale', pageId: 'p2', scale: SCALE_100 });
  assertEqual(scaleOf(s, 'p2'), SCALE_100);
  assertEqual([scaleOf(s, 'p1'), scaleOf(s, 'p3')], [undefined, undefined]);
  assert(s.get().dirty);
  s.undo();
  assertEqual(scaleOf(s, 'p2'), undefined);
  assert(!Object.hasOwn(s.get().pages[1], 'scale'), 'Feld bleibt nicht leer zurück');
  s.redo();
  assertEqual(scaleOf(s, 'p2'), SCALE_100);
});

test('setPageScale: unbekannte Seite', () => {
  assertThrows(() => store().dispatch({ type: 'setPageScale', pageId: 'zz', scale: SCALE_100 }), 'UNKNOWN_PAGE');
});

test('setPageScale lässt die Masse der Seite unverändert', () => {
  const s = store();
  s.dispatch({ type: 'setPageScale', pageId: 'p1', scale: SCALE_100 });
  s.dispatch({ type: 'addElement', element: measure('m1', 100) });
  s.dispatch({ type: 'setPageScale', pageId: 'p1', scale: SCALE_50 });
  assertEqual(scaleOf(s), SCALE_50);
  assertEqual(ratios(s), [100]);
});

test('correctPageScale ändert genau die Masse mit dem bisherigen Massstab der Seite, ein Rückgängig-Schritt', () => {
  const s = store();
  s.dispatch({ type: 'setPageScale', pageId: 'p1', scale: SCALE_100 });
  s.dispatch({ type: 'setPageScale', pageId: 'p2', scale: SCALE_100 });
  s.dispatch({ type: 'addElement', element: measure('m1', 100) });
  s.dispatch({ type: 'addElement', element: measure('m2', 20) });
  s.dispatch({ type: 'addElement', element: measure('m3', 100) });
  s.dispatch({ type: 'addElement', element: measure('m4', 100, 'p2') }); // andere Seite
  s.dispatch({ type: 'addElement', element: note('e1') });
  const before = s.get();
  s.dispatch({ type: 'correctPageScale', pageId: 'p1', scale: SCALE_50 });
  assertEqual(scaleOf(s), SCALE_50);
  assertEqual(scaleOf(s, 'p2'), SCALE_100);
  assertEqual(ratios(s), [50, 20, 50, 100, undefined]);
  assertEqual(s.get().elements[0].scale, SCALE_50);
  assertEqual(s.get().elements[4], note('e1'));
  s.undo();
  assertEqual(s.get().pages, before.pages);
  assertEqual(s.get().elements, before.elements);
  s.redo();
  assertEqual(ratios(s), [50, 20, 50, 100, undefined]);
});

test('correctPageScale ohne bisherigen Massstab wirkt wie setPageScale', () => {
  const s = store();
  s.dispatch({ type: 'addElement', element: measure('m1', 100) });
  s.dispatch({ type: 'correctPageScale', pageId: 'p1', scale: SCALE_50 });
  assertEqual(scaleOf(s), SCALE_50);
  assertEqual(ratios(s), [100]);
  s.undo();
  assertEqual(scaleOf(s), undefined);
});
