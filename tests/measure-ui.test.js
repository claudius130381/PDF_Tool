// Vermassung auf der echten Seite der App: der Punktwähler (js/pointpick.js), der
// Geste, Lupe und Einrasten verbindet, und das Blatt «Massstab» (js/scalesheet.js)
// samt dem Werkzeug «Messen» in der Leiste.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { chooseFile, loadApp, openInApp, pointer, until } from './app-driver.js';
import { makeDensePlanPdf, makeEdgeLinesPdf, makePlanPdf, makeScanPdf, makeStrayLinesPdf, makeTextPdf } from './fixtures.js';
import { MAX_SEGMENTS } from '../js/planlines.js';
import { measureGeometry } from '../js/measure.js';
import { planFactor } from '../js/cloudpath.js';

const ROOT = new URL('../js/', import.meta.url).href;
const SIZE = { width: 1280, height: 800 };
const near = (a, b, eps = 1e-6) => Math.abs(a[0] - b[0]) <= eps && Math.abs(a[1] - b[1]) <= eps;

// Die Seite der App, darin ein Viewer mit dem PDF, eine Lupe und ein Punktwähler.
// Die Module stammen aus dem Fenster der App.
async function withPicker(source, run, { snapOn = true } = {}) {
  const app = await loadApp(SIZE);
  const { win, doc } = app;
  const load = (name) => win.eval(`import(${JSON.stringify(ROOT + name)})`);
  const [{ openPdf, createViewer }, { createState, createStore }, { createLoupe }, { createPointPicker }] = await Promise.all([
    load('viewer.js'), load('model.js'), load('loupe.js'), load('pointpick.js'),
  ]);
  const bytes = new win.Uint8Array(source);
  const opened = await openPdf(bytes);
  doc.querySelector('#start').hidden = true;
  const container = doc.querySelector('#viewer');
  container.hidden = false;
  const viewer = createViewer(container, createStore(createState(bytes, 'plan.pdf', opened.pageCount)), () => opened);
  const loupe = createLoupe(doc.body, viewer);
  const a = {
    ...app, viewer, loupe, snapOn,
    asked: [], // für diese Seiten wurde die pdf.js-Seite verlangt
    loupes: () => [...doc.querySelectorAll('.loupe')],
    scale: () => viewer.transformFor('p1').scale,
    // Fensterkoordinaten eines PDF-Punkts der ersten Seite.
    client([x, y]) {
      const page = doc.querySelector('#viewer .page').getBoundingClientRect();
      const [sx, sy] = viewer.transformFor('p1').toScreen([x, y]);
      return [page.left + sx, page.top + sy];
    },
    // Eine Bewegung an dieser Stelle der ersten Seite.
    track(point, { shiftKey = false, pointerType = 'mouse', ...more } = {}) {
      const [clientX, clientY] = a.client(point);
      return a.picker.track('p1', point, { clientX, clientY, pointerType, shiftKey }, more);
    },
    // Der PDF-Punkt, der am Bildschirm um (dx, dy) CSS-Pixel neben point liegt.
    beside(point, dx, dy) {
      const transform = viewer.transformFor('p1');
      const [sx, sy] = transform.toScreen(point);
      return transform.toPdf([sx + dx, sy + dy]);
    },
  };
  a.picker = createPointPicker({
    viewer,
    loupe,
    getPdfPage: (pageId) => { a.asked.push(pageId); return opened.pdf.getPage(1); },
    isSnapOn: () => a.snapOn,
  });
  try {
    await until(() => doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
    await run(a);
  } finally {
    a.picker.destroy();
    loupe.destroy();
    viewer.destroy();
    await opened.pdf.destroy();
    app.remove();
  }
}

for (const [name, options] of [['', {}], [', Blatt verschoben und gedreht', { cropOffset: [30, 20], rotate: 90 }], [', UserUnit 2', { userUnit: 2 }]]) {
  test(`Punktwähler: rastet an Enden und Kreuzungen ein${name}`, async () => {
    const plan = await makePlanPdf(options);
    await withPicker(plan.bytes, async (a) => {
      const end = plan.ends[1];
      const cross = plan.crossings[0];
      // Solange die Linien nicht gelesen sind, wird nicht eingerastet.
      const raw = a.beside(end, 5, -4);
      assertEqual(a.track(raw), { point: raw, snap: null });
      assertEqual(a.asked, ['p1']);
      const lines = await a.picker.linesOf('p1');
      assertEqual([lines.size > 10, lines.tooMany], [true, false]);
      // Innerhalb von 12 CSS-Pixeln: genau das Ende, genau die Kreuzung.
      for (const target of plan.ends) {
        assertEqual(a.track(a.beside(target, 6, 5)), { point: target, snap: 'end' });
      }
      const atCross = a.track(a.beside(cross, -7, 6));
      assert(near(atCross.point, cross), `Kreuzung ${cross}, erhalten ${atCross.point}`);
      assertEqual(atCross.snap, 'cross');
      assertEqual(a.track(a.beside(end, 0, 11.5)).snap, 'end');
      // Ausserhalb: der rohe Punkt.
      const far = a.beside(end, 9, -9); // 12.7 Pixel entfernt
      assertEqual(a.track(far), { point: far, snap: null });
      // Die Linien wurden nur einmal gelesen.
      assertEqual(a.asked, ['p1']);
    });
  });
}

test('Punktwähler: zeigt die Lupe an der eingerasteten Stelle, release nimmt sie weg', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    assertEqual(a.loupes().length, 0);
    a.track(a.beside(plan.ends[0], 4, 4));
    assertEqual([a.loupes().length, a.loupes()[0].dataset.snap], [1, 'end']);
    a.track(a.beside(plan.crossings[0], 4, 0), { pointerType: 'touch' });
    assertEqual([a.loupes().length, a.loupes()[0].dataset.snap], [1, 'cross']);
    a.track([200, 400]);
    assertEqual([a.loupes().length, a.loupes()[0].dataset.snap], [1, '']);
    a.picker.release();
    assertEqual(a.loupes().length, 0);
  });
});

test('Punktwähler: Einrasten abgestellt liefert den rohen Punkt', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const raw = a.beside(plan.ends[0], 3, 3);
    assertEqual(a.track(raw).snap, 'end');
    a.snapOn = false;
    assertEqual(a.track(raw), { point: raw, snap: null });
    assertEqual(a.track(raw, { extra: [plan.ends[0]] }), { point: raw, snap: null });
    assertEqual(a.loupes()[0].dataset.snap, '');
    a.snapOn = true;
    assertEqual(a.track(raw), { point: plan.ends[0], snap: 'end' });
  });
});

test('Punktwähler: rastet an schon gesetzten Messpunkten ein (extra)', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const own = [222.5, 431.25];
    assertEqual(a.track(a.beside(own, 5, 5)).snap, null);
    assertEqual(a.track(a.beside(own, 5, 5), { extra: [own] }), { point: own, snap: 'end' });
  });
});

test('Punktwähler: Scan ohne Linien hat nie ein Ziel', async () => {
  await withPicker(await makeScanPdf(), async (a) => {
    assertEqual(await a.picker.linesOf('p1'), { size: 0, tooMany: false });
    for (const point of [[100, 100], [297.5, 421], [10, 830], [590, 5]]) {
      assertEqual(a.track(point), { point, snap: null });
    }
    // Eigene Messpunkte gelten auch hier.
    assertEqual(a.track([101, 101], { extra: [[100, 100]] }), { point: [100, 100], snap: 'end' });
  });
});

test('Punktwähler: Umschalt hält die Richtung in 45°-Schritten, ohne Einrasten', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const from = [400, 400];
    const cases = [[10, 0], [40, 45], [80, 90], [100, 90], [130, 135], [170, 180], [-30, -45], [-100, -90], [215, -135]];
    for (const [angle, expected] of cases) {
      const to = [from[0] + 150 * Math.cos(angle * Math.PI / 180), from[1] + 150 * Math.sin(angle * Math.PI / 180)];
      const { point, snap } = a.track(to, { shiftKey: true, from });
      const want = [from[0] + 150 * Math.cos(expected * Math.PI / 180), from[1] + 150 * Math.sin(expected * Math.PI / 180)];
      assert(near(point, want, 1e-6), `${angle}° soll ${expected}° werden: ${point} statt ${want}`);
      assertEqual(snap, null);
    }
    // Nahe einem Ende: die Richtung gilt, eingerastet wird nicht.
    const [ex, ey] = plan.ends[1]; // (300, 100)
    const held = a.track([ex - 1, ey + 3], { shiftKey: true, from: [100, 100] });
    assertEqual([held.point[1], held.snap], [100, null]);
    assert(held.point[0] !== ex, 'doch eingerastet');
    assertEqual(a.loupes()[0].dataset.snap, '');
    // Ohne Anfangspunkt ändert Umschalt nichts.
    assertEqual(a.track(a.beside(plan.ends[1], 2, 2), { shiftKey: true }), { point: plan.ends[1], snap: 'end' });
  });
});

test('Punktwähler: der Punkt bleibt auf der Seite', async () => {
  const plan = await makePlanPdf({ cropOffset: [30, 20] });
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    // Blatt: (30, 20) bis (1221, 862).
    assertEqual(a.track([-50, 400]).point, [30, 400]);
    assert(near(a.track([5000, 900]).point, [1221, 862]), 'rechte obere Ecke');
    assertEqual(a.track([600, 0]).point, [600, 20]);
    assertEqual(a.track([600, 400]).point, [600, 400]);
    // Mit Umschalt: auf dem Strahl, nicht darüber hinaus.
    const held = a.track([900, 2000], { shiftKey: true, from: [600, 400] });
    assert(near(held.point, [600, 862]), `senkrecht bis zum Rand, erhalten ${held.point}`);
    const slant = a.track([2000, 1700], { shiftKey: true, from: [600, 400] });
    assert(near(slant.point, [1062, 862]), `45° bis zum Rand, erhalten ${slant.point}`);
  });
});

test('Punktwähler: Linien weit neben dem Blatt zählen nicht und stören nicht', async () => {
  await withPicker(await makeStrayLinesPdf(), async (a) => {
    // Die Linie weit unterhalb des Blatts fehlt; die lange bleibt, auf das Blatt gekürzt.
    assertEqual(await a.picker.linesOf('p1'), { size: 3, tooMany: false });
    assertEqual(a.track(a.beside([100, 100], 5, 5)), { point: [100, 100], snap: 'end' });
    const cross = a.track(a.beside([300, 300], 6, -6));
    assert(near(cross.point, [300, 300]), `Kreuzung, erhalten ${cross.point}`);
    assertEqual(cross.snap, 'cross');
    // Wo die lange Linie das Blatt verlässt, ist kein Ende.
    for (const point of [[1, 300], [594, 300], [0, 301]]) {
      assertEqual(a.track(point), { point, snap: null });
    }
  });
});

// Je nach Zoom ist der aus dem Bildschirm zurückgerechnete Blattrand um einen
// Rundungsrest daneben (etwa bei 754/595 und 902/595). Das darf kein Ende kosten.
test('Punktwähler: rastet in jeder Zoomstufe an Enden genau auf dem Blattrand ein', async () => {
  const edge = await makeEdgeLinesPdf();
  await withPicker(edge.bytes, async (a) => {
    assertEqual(await a.picker.linesOf('p1'), { size: 4, tooMany: false });
    const inward = [[3, -3], [3, 3], [3, 3], [-3, 3]]; // unten, links, oben, rechts
    for (let n = 500; n <= 1500; n += 8) {
      a.viewer.setScale(n / 595);
      assertEqual(a.scale(), n / 595);
      edge.ends.forEach((end, i) => {
        assertEqual(a.track(a.beside(end, ...inward[i])), { point: end, snap: 'end' }, `Ende ${end} bei Zoom ${n}/595`);
      });
      // Auch ein eigener Messpunkt auf dem Rand.
      assertEqual(a.track(a.beside([250, 0], 2, -2), { extra: [[250, 0]] }), { point: [250, 0], snap: 'end' }, `eigener Punkt bei Zoom ${n}/595`);
    }
  });
});

test('Punktwähler: zu viele Linien werden gemeldet, dann rastet nichts an Planlinien ein', async () => {
  await withPicker(await makeDensePlanPdf(MAX_SEGMENTS + 1), async (a) => {
    assertEqual(await a.picker.linesOf('p1'), { size: 0, tooMany: true });
    const raw = a.beside([20, 20], 2, -2); // Anfang der ersten Linie
    assertEqual(a.track(raw), { point: raw, snap: null });
    // Eigene Messpunkte gelten weiterhin.
    assertEqual(a.track(raw, { extra: [[20, 20]] }), { point: [20, 20], snap: 'end' });
  });
});

test('Punktwähler: merkt sich die Linien von höchstens drei Seiten', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    for (const pageId of ['p1', 'p2', 'p3', 'p2', 'p1']) await a.picker.linesOf(pageId);
    assertEqual(a.asked, ['p1', 'p2', 'p3']);
    await a.picker.linesOf('p4'); // verdrängt die am längsten nicht gebrauchte: p3
    await a.picker.linesOf('p1');
    await a.picker.linesOf('p2');
    assertEqual(a.asked, ['p1', 'p2', 'p3', 'p4']);
    await a.picker.linesOf('p3');
    assertEqual(a.asked, ['p1', 'p2', 'p3', 'p4', 'p3']);
    // Zweimal gleichzeitig verlangt: einmal gelesen.
    await Promise.all([a.picker.linesOf('p9'), a.picker.linesOf('p9')]);
    assertEqual(a.asked.filter((id) => id === 'p9').length, 1);
  });
});

test('Punktwähler: nach destroy geschieht nichts mehr', async () => {
  const plan = await makePlanPdf();
  await withPicker(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    a.track(a.beside(plan.ends[0], 3, 3));
    a.picker.destroy();
    assertEqual(a.loupes().length, 0);
    const raw = a.beside(plan.ends[0], 3, 3);
    assertEqual(a.track(raw), { point: raw, snap: null });
    assertEqual(a.loupes().length, 0);
  });
});

// --- Massstab festlegen ---

const MM_PER_POINT = 25.4 / 72;
const INVALID_SCALE = 'Bitte einen Massstab wie 1:100 eingeben (Vergrösserung: 2:1).';
const INVALID_LENGTH = 'Bitte eine Länge grösser als null eingeben, mit mm, cm oder m, zum Beispiel 5.00 m.';

// Was vom Blatt «Massstab» zu sehen ist und wie man es bedient.
function sheetParts({ win, doc }) {
  const $ = (selector) => doc.querySelector(selector);
  const s = {
    dialog: $('#scale-sheet'),
    input: $('#scale-input'),
    bar: $('#scale-pick'),
    title: () => $('#scale-title').textContent,
    hint: () => ($('#scale-hint').hidden ? '' : $('#scale-hint').textContent),
    barText: () => ($('#scale-pick').hidden ? null : $('#scale-pick-text').textContent),
    type(text) {
      s.input.value = text;
      s.input.dispatchEvent(new win.Event('input', { bubbles: true }));
    },
    accept: () => $('#scale-accept').click(),
    cancel: () => $('#scale-cancel').click(),
    calibrate: () => $('#scale-calibrate').click(),
    cancelPick: () => $('#scale-pick-cancel').click(),
    marks: () => doc.querySelectorAll('.overlay .scale-marks').length,
  };
  return s;
}

// Die Seite der App, darin Modell, Viewer, Ebene, Punktwähler und das Blatt, ohne
// die Verdrahtung aus main.js: so ist der Zustand direkt zu sehen.
async function withSheet(source, run) {
  const app = await loadApp(SIZE);
  const { win, doc } = app;
  win.confirm = () => true;
  const load = (name) => win.eval(`import(${JSON.stringify(ROOT + name)})`);
  const [{ openPdf, createViewer }, { createState, createStore }, { createLoupe }, { createPointPicker }, { createOverlay }, { createScaleSheet }] = await Promise.all(
    ['viewer.js', 'model.js', 'loupe.js', 'pointpick.js', 'overlay.js', 'scalesheet.js'].map(load),
  );
  const bytes = new win.Uint8Array(source);
  const opened = await openPdf(bytes);
  doc.querySelector('#start').hidden = true;
  const container = doc.querySelector('#viewer');
  container.hidden = false;
  const store = createStore(createState(bytes, 'plan.pdf', opened.pageCount));
  const viewer = createViewer(container, store, () => opened);
  const overlay = createOverlay(viewer, store, { getTool: () => 'hand', onSelect() {} });
  const loupe = createLoupe(doc.body, viewer);
  const picker = createPointPicker({ viewer, loupe, getPdfPage: () => opened.pdf.getPage(1), isSnapOn: () => true });
  const sheet = createScaleSheet({
    dialog: doc.querySelector('#scale-sheet'), bar: doc.querySelector('#scale-pick'), store, viewer, picker, overlay,
  });
  const a = {
    ...app, ...sheetParts(app), store, viewer, picker, sheet,
    hand: pointer(app),
    page: (index = 0) => store.get().pages[index],
    mode: () => doc.querySelector('.overlay').dataset.mode,
    loupes: () => doc.querySelectorAll('.loupe').length,
    // Fensterkoordinaten eines PDF-Punkts der ersten Seite, um (dx, dy) Pixel daneben.
    client([x, y], dx = 0, dy = 0) {
      const box = doc.querySelector('#viewer .page').getBoundingClientRect();
      const [sx, sy] = viewer.transformFor('p1').toScreen([x, y]);
      return [box.left + sx + dx, box.top + sy + dy];
    },
  };
  try {
    await until(() => doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
    viewer.setScale(0.6); // der ganze Plan im Fenster
    await run(a);
  } finally {
    sheet.destroy();
    picker.destroy();
    loupe.destroy();
    overlay.destroy();
    viewer.destroy();
    await opened.pdf.destroy();
    app.remove();
  }
}

test('Massstab: eintippen setzt den Massstab der Seite, ein Schritt im Verlauf', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    const result = a.sheet.open('p1');
    assertEqual([a.dialog.open, a.title(), a.input.value, a.hint()], [true, 'Massstab', '', '']);
    a.type(' 1:50 ');
    a.accept();
    assertEqual(await result, { ratio: 50, calibrated: false });
    assertEqual([a.dialog.open, a.page().scale, a.store.get().dirty], [false, { ratio: 50, calibrated: false }, true]);
    a.store.undo();
    assertEqual([Object.hasOwn(a.page(), 'scale'), a.store.canUndo()], [false, false]);
    // Vergrösserung und Kommazahl.
    const enlarged = a.sheet.open('p1');
    a.type('2:1');
    a.accept();
    assertEqual([await enlarged, a.page().scale], [{ ratio: 0.5, calibrated: false }, { ratio: 0.5, calibrated: false }]);
    const detail = a.sheet.open('p1');
    assertEqual(a.input.value, '2:1');
    a.type('1:2.5');
    // Die Eingabetaste übernimmt.
    a.input.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assertEqual([await detail, a.dialog.open], [{ ratio: 2.5, calibrated: false }, false]);
  });
});

test('Massstab: unbrauchbare Eingaben zeigen den Hinweis und setzen nichts', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    let settled = false;
    const result = a.sheet.open('p1');
    result.then(() => { settled = true; });
    for (const text of ['abc', '1:0', '', '   ', '0:5', '1:-5', '-1:5', '1;50', '1:', '100', '1:1e3', '1:50 m', '1:0.0']) {
      a.type(text);
      assertEqual(a.hint(), '', `Hinweis bleibt beim Tippen stehen: „${text}“`);
      a.accept();
      assertEqual([a.hint(), a.dialog.open], [INVALID_SCALE, true], `„${text}“`);
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEqual([settled, Object.hasOwn(a.page(), 'scale'), a.store.canUndo(), a.store.get().dirty], [false, false, false, false]);
    // Danach geht es normal weiter.
    a.type('1:20');
    a.accept();
    assertEqual([await result, a.page().scale], [{ ratio: 20, calibrated: false }, { ratio: 20, calibrated: false }]);
  });
});

test('Massstab: Abbrechen, Escape und eine verschwundene Seite setzen nichts', async () => {
  await withSheet(await makeTextPdf(2), async (a) => {
    const first = a.sheet.open('p1');
    a.type('1:50');
    a.cancel();
    assertEqual([await first, a.dialog.open], [null, false]);
    // Escape schliesst das Blatt von selbst.
    const second = a.sheet.open('p1');
    assertEqual(a.input.value, '');
    a.type('1:50');
    a.dialog.close();
    assertEqual(await second, null);
    // Ein neues Öffnen beendet das alte.
    const third = a.sheet.open('p1');
    const fourth = a.sheet.open('p2');
    assertEqual([await third, a.dialog.open], [null, true]);
    // Die Seite wird gelöscht, während das Blatt offen ist.
    a.type('1:50');
    a.store.dispatch({ type: 'removePage', pageId: 'p2' });
    assertEqual([await fourth, a.dialog.open], [null, false]);
    // Eine Seite, die es nicht gibt.
    assertEqual([await a.sheet.open('weg'), a.dialog.open], [null, false]);
    a.store.undo();
    assertEqual([a.store.get().pages.some((page) => page.scale), a.store.canUndo()], [false, false]);
  });
});

test('Massstab: kalibrieren an der 200-pt-Kante mit „5 m“', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const result = a.sheet.open('p1');
    a.calibrate();
    assertEqual([a.dialog.open, a.barText(), a.mode()], [false, 'Kalibrieren: ersten Punkt der bekannten Strecke setzen.', 'draw']);
    // Knapp daneben getippt: eingerastet wird auf die Enden (100, 100) und (300, 100).
    a.hand.down(a.client(plan.ends[0], 4, -3));
    assertEqual(a.loupes(), 1);
    a.hand.up(a.client(plan.ends[0], 4, -3));
    assertEqual([a.barText(), a.marks(), a.dialog.open], ['Kalibrieren: zweiten Punkt der bekannten Strecke setzen.', 1, false]);
    // Maus ohne gedrückte Taste: die Lupe folgt dem Zeiger und rastet ein, die Strecke läuft mit.
    const over = a.client(plan.ends[2], 3, 3);
    a.doc.elementFromPoint(...over).dispatchEvent(new a.win.PointerEvent('pointermove', {
      bubbles: true, clientX: over[0], clientY: over[1], pointerType: 'mouse', buttons: 0,
    }));
    assertEqual([a.loupes(), a.doc.querySelector('.loupe').dataset.snap, a.doc.querySelectorAll('.scale-marks line').length], [1, 'end', 1]);
    a.hand.down(a.client(plan.ends[1], 40, 30)).move(a.client(plan.ends[1], -5, 4)).up(a.client(plan.ends[1], -5, 4));
    assertEqual([a.dialog.open, a.barText(), a.marks(), a.mode(), a.title(), a.input.value], [true, null, 0, '', 'Wahre Länge', '']);
    assert(!a.doc.querySelector('#scale-calibrate').checkVisibility(), 'Kalibrieren steht noch da');
    a.type('5 m');
    a.accept();
    const scale = await result;
    assertEqual([scale.calibrated, a.page().scale, a.dialog.open, a.loupes()], [true, scale, false, 0]);
    assertClose(scale.ratio, 5000 / (200 * MM_PER_POINT), 1e-9);
    const { scaleLabel } = await a.win.eval(`import(${JSON.stringify(`${ROOT}measure.js`)})`);
    assertEqual(scaleLabel(scale), '≈ 1:70.9 (kalibriert)');
    // Ein Schritt im Verlauf.
    a.store.undo();
    assertEqual([Object.hasOwn(a.page(), 'scale'), a.store.canUndo()], [false, false]);
  });
});

test('Massstab: kalibrieren rechnet mit UserUnit und versetztem Blatt', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: [30, 20] });
  await withSheet(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const result = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0], 2, 2));
    a.hand.tap(a.client(plan.ends[1], -2, 2));
    a.type('2000 cm');
    a.accept();
    // 200 Punkte sind auf diesem Blatt 400/72 Zoll.
    assertClose((await result).ratio, 20000 / (400 * MM_PER_POINT), 1e-9);
  });
});

test('Massstab: kalibrieren auf einer um 90° gedrehten Seite', async () => {
  const plan = await makePlanPdf({ rotate: 90 });
  await withSheet(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const result = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0], 3, 2));
    a.hand.tap(a.client(plan.ends[1], -2, -3));
    a.type('5 m');
    a.accept();
    // Dieselbe Kante von 200 Punkten, gleich wie die Seite gedreht ist.
    assertClose((await result).ratio, 5000 / (200 * MM_PER_POINT), 1e-9);
  });
});

test('Massstab: Punkte auf einer anderen Seite gelten nicht', async () => {
  await withSheet(await makeTextPdf(2), async (a) => {
    const other = 'Bitte beide Punkte auf der Seite setzen, deren Massstab festgelegt wird.';
    // Fensterkoordinaten eines PDF-Punkts der zweiten Seite.
    const onSecond = ([x, y]) => {
      const box = a.doc.querySelectorAll('#viewer .page')[1].getBoundingClientRect();
      const [sx, sy] = a.viewer.transformFor('p2').toScreen([x, y]);
      return [box.left + sx, box.top + sy];
    };
    const result = a.sheet.open('p1');
    a.calibrate();
    // Schon der erste Punkt: Hinweis, nichts gesetzt, keine Lupe.
    a.hand.down(onSecond([100, 800]));
    assertEqual([a.loupes(), a.marks()], [0, 0]);
    a.hand.up(onSecond([100, 800]));
    a.hand.tap(onSecond([300, 800]));
    assertEqual([a.barText(), a.marks(), a.dialog.open, a.mode()], [other, 0, false, 'draw']);
    // Erster Punkt richtig, zweiter daneben: das Setzen geht weiter.
    a.hand.tap(a.client([100, 700]));
    assertEqual([a.barText(), a.marks()], ['Kalibrieren: zweiten Punkt der bekannten Strecke setzen.', 1]);
    a.hand.tap(onSecond([300, 800]));
    assertEqual([a.barText(), a.marks(), a.dialog.open], [other, 1, false]);
    a.hand.tap(a.client([300, 700]));
    assertEqual([a.dialog.open, a.title()], [true, 'Wahre Länge']);
    a.type('1 m');
    a.accept();
    assertClose((await result).ratio, 1000 / (200 * MM_PER_POINT), 1e-9);
    assertEqual([a.page(0).scale.calibrated, Object.hasOwn(a.page(1), 'scale')], [true, false]);
  });
});

test('Massstab: unbrauchbare Länge beim Kalibrieren zeigt den Hinweis und setzt nichts', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const result = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0]));
    a.hand.tap(a.client(plan.ends[1]));
    for (const text of ['', 'abc', '0', '0 m', '-5 m', '5 km', '1:50', '5 m 20', '0.0 mm']) {
      a.type(text);
      a.accept();
      assertEqual([a.hint(), a.dialog.open], [INVALID_LENGTH, true], `„${text}“`);
    }
    assertEqual([Object.hasOwn(a.page(), 'scale'), a.store.canUndo()], [false, false]);
    // Abbrechen bei der Länge: nichts gesetzt.
    a.cancel();
    assertEqual([await result, Object.hasOwn(a.page(), 'scale'), a.dialog.open], [null, false, false]);
    // Komma und fehlende Einheit (Meter) gelten.
    const again = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0]));
    a.hand.tap(a.client(plan.ends[1]));
    a.type('2,5');
    a.accept();
    assertClose((await again).ratio, 2500 / (200 * MM_PER_POINT), 1e-9);
  });
});

test('Massstab: zwei gleiche Punkte geben einen Hinweis; Abbrechen beim Setzen hinterlässt nichts', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    await a.picker.linesOf('p1');
    const result = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0], 3, 3));
    a.hand.tap(a.client(plan.ends[0], -3, 2)); // rastet auf dasselbe Ende ein
    assertEqual([a.dialog.open, a.mode(), a.marks()], [false, 'draw', 1]);
    assertEqual(a.barText(), 'Die zwei Punkte liegen aufeinander. Bitte den zweiten Punkt an einer anderen Stelle setzen.');
    // Eine abgebrochene Geste (zweiter Finger) setzt keinen Punkt.
    a.hand.down(a.client(plan.ends[1])).cancel(a.client(plan.ends[1]));
    assertEqual([a.dialog.open, a.loupes()], [false, 0]);
    a.cancelPick();
    assertEqual([await result, a.barText(), a.marks(), a.mode(), a.loupes(), a.dialog.open], [null, null, 0, '', 0, false]);
    assertEqual([Object.hasOwn(a.page(), 'scale'), a.store.canUndo()], [false, false]);
    // Escape bricht das Setzen ebenfalls ab.
    const again = a.sheet.open('p1');
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0]));
    a.win.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([await again, a.barText(), a.marks(), a.mode()], [null, null, 0, '']);
    // Und cancel() von aussen (Werkzeugwechsel).
    const third = a.sheet.open('p1');
    a.calibrate();
    a.sheet.cancel();
    assertEqual([await third, a.barText(), a.mode()], [null, null, '']);
  });
});

test('Massstab: korrigieren rechnet die Masse mit dem bisherigen Massstab um, ein Schritt', async () => {
  const plan = await makePlanPdf();
  await withSheet(plan.bytes, async (a) => {
    const measure = (id, ratio) => ({
      id, pageId: 'p1', type: 'measure', kind: 'distance', points: [[100, 100], [300, 100]], offset: 0,
      scale: { ratio, calibrated: false }, unit: 'm', decimals: 2, color: [0, 0, 0], width: 1, size: 10,
    });
    a.store.dispatch({ type: 'setPageScale', pageId: 'p1', scale: { ratio: 100, calibrated: false } });
    a.store.dispatch({ type: 'addElement', element: measure('m1', 100) });
    a.store.dispatch({ type: 'addElement', element: measure('m2', 20) });
    const before = a.store.get();
    const ratios = () => a.store.get().elements.map((el) => el.scale.ratio);
    // Umstellen: nur für neue Masse.
    const changed = a.sheet.open('p1');
    assertEqual([a.title(), a.input.value], ['Massstab', '1:100']);
    a.type('1:50');
    a.accept();
    await changed;
    assertEqual([a.page().scale.ratio, ratios()], [50, [100, 20]]);
    a.store.undo();
    assertEqual(a.store.get(), before);
    // Korrigieren: die Masse mit 1:100 folgen, das mit 1:20 bleibt.
    const corrected = a.sheet.open('p1', { correct: true });
    assertEqual([a.title(), a.input.value], ['Massstab korrigieren', '1:100']);
    a.type('1:200');
    a.accept();
    assertEqual(await corrected, { ratio: 200, calibrated: false });
    assertEqual([a.page().scale.ratio, ratios()], [200, [200, 20]]);
    a.store.undo();
    assertEqual([a.page().scale.ratio, ratios()], [100, [100, 20]]);
  });
});

test('Massstab: eine Seite ohne Massstab schlägt den zuletzt gewählten vor, übernimmt ihn aber nicht', async () => {
  await withSheet(await makeTextPdf(3), async (a) => {
    const first = a.sheet.open('p1');
    assertEqual(a.input.value, '');
    a.type('1:50');
    a.accept();
    await first;
    const second = a.sheet.open('p2');
    assertEqual(a.input.value, '1:50');
    a.cancel();
    assertEqual([await second, Object.hasOwn(a.page(1), 'scale')], [null, false]);
    // Unverändert übernommen: gilt.
    const third = a.sheet.open('p2');
    a.accept();
    assertEqual([await third, a.page(1).scale], [{ ratio: 50, calibrated: false }, { ratio: 50, calibrated: false }]);
    // Die eigene Seite zeigt ihren Massstab; unverändert übernommen ändert nichts.
    const state = a.store.get();
    const same = a.sheet.open('p1');
    assertEqual(a.input.value, '1:50');
    a.accept();
    assertEqual([await same, a.store.get() === state], [{ ratio: 50, calibrated: false }, true]);
    // Ein kalibrierter bleibt genau, auch als Vorschlag.
    const odd = { ratio: 98.7654321, calibrated: true };
    a.store.dispatch({ type: 'setPageScale', pageId: 'p1', scale: odd });
    const kept = a.sheet.open('p1');
    assertEqual([a.input.value, a.doc.querySelector('#scale-note').textContent.includes('≈ 1:98.8 (kalibriert)')], ['1:98.7654', true]);
    const unchanged = a.store.get();
    a.accept();
    assertEqual([await kept, a.store.get() === unchanged], [odd, true]);
  });
});

// --- Das Werkzeug «Messen» in der Leiste der App ---

const PHONE = { width: 390, height: 844 };

async function inPlanApp(bytes, run, { width = 1280, height = 800, pointerType = 'mouse' } = {}) {
  const app = await openInApp(bytes, { width, height, name: 'plan.pdf' });
  const { win, doc } = app;
  win.confirm = () => true;
  const $ = (selector) => doc.querySelector(selector);
  const a = {
    ...app, ...sheetParts(app), $,
    hand: pointer(app, { pointerType }),
    tool: (name) => $(`[data-tool="${name}"]`).click(),
    options: () => [...doc.querySelectorAll('.tool-options button')],
    option: (key) => $(`.tool-options [data-option="${key}"]`),
    scaleText: () => $('.tool-options [data-option="scale"]').textContent,
    // Fensterkoordinaten eines PDF-Punkts auf dem Plan (A3 quer, nicht gedreht).
    client([x, y], dx = 0, dy = 0) {
      const box = $('#viewer .page').getBoundingClientRect();
      const scale = box.width / 1191;
      return [box.left + x * scale + dx, box.top + (842 - y) * scale + dy];
    },
  };
  try {
    // Der ganze Plan im Fenster.
    if (width > 1000) for (let i = 0; i < 3; i += 1) $('#zoom-out').click();
    await run(a);
  } finally {
    app.remove();
  }
}

test('Leiste: „Messen und Masse“ zeigt den Massstab der Seite; festlegen, Rückgängig, Wiederholen', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    a.tool('measure');
    assertEqual(a.$('[data-tool="measure"]').getAttribute('aria-label'), 'Messen und Masse');
    const labels = () => a.options().map((button) => button.getAttribute('aria-label'));
    assertEqual(labels(), ['Strecke', 'Massstab festlegen', 'Einrasten an Linien', 'Rot', 'Schwarz', 'Blau', 'Grün', 'Stärke 1 pt', 'Stärke 2 pt']);
    assertEqual([a.scaleText(), a.option('kind').getAttribute('aria-pressed')], ['Massstab festlegen', 'true']);
    a.option('scale').click();
    assertEqual([a.dialog.open, a.title()], [true, 'Massstab']);
    a.type('abc');
    a.accept();
    assertEqual([a.hint(), a.dialog.open, a.scaleText(), a.$('#undo').disabled], [INVALID_SCALE, true, 'Massstab festlegen', true]);
    a.type('1:50');
    a.accept();
    assertEqual([a.dialog.open, a.scaleText(), a.option('scale').getAttribute('aria-label')], [false, '1:50', 'Massstab: 1:50']);
    // Die Knöpfe sind neu gebaut: der Fokus steht wieder auf dem Massstab.
    await until(() => a.doc.activeElement === a.option('scale'), 'Fokus auf dem Massstab-Knopf');
    // Auch wenn die Leiste später neu gebaut wird (Linien gelesen, Einrasten umgestellt).
    await until(() => a.option('snap').getAttribute('aria-busy') === 'false', 'Linien gelesen');
    assert(a.doc.activeElement === a.option('scale'), 'Fokus nach dem Lesen der Linien verloren');
    a.option('snap').focus();
    a.option('snap').click();
    assert(a.doc.activeElement === a.option('snap'), 'Fokus nach dem Umstellen verloren');
    a.option('snap').click();
    assert(labels().includes('Massstab korrigieren'), 'Korrigieren fehlt');
    a.$('#undo').click();
    assertEqual([a.scaleText(), labels().includes('Massstab korrigieren')], ['Massstab festlegen', false]);
    a.$('#redo').click();
    assertEqual(a.scaleText(), '1:50');
    // Korrigieren öffnet dasselbe Blatt mit anderem Titel.
    a.option('correct').click();
    assertEqual([a.dialog.open, a.title(), a.input.value], [true, 'Massstab korrigieren', '1:50']);
    a.type('1:100');
    a.accept();
    assertEqual(a.scaleText(), '1:100');
    // Farbe und Stärke werden gemerkt.
    a.option('color').parentNode.querySelector('[aria-label="Blau"]').click();
    a.tool('hand');
    a.tool('measure');
    assertEqual(a.options().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('aria-label')),
      ['Strecke', 'Einrasten an Linien', 'Blau', 'Stärke 1 pt']);
  });
});

test('Leiste: kalibrieren in der App zeigt „≈ 1:70.9 (kalibriert)“; ein Werkzeugwechsel bricht das Setzen ab', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    a.tool('measure');
    await until(() => a.option('snap').getAttribute('aria-busy') === 'false', 'Linien gelesen');
    a.option('scale').click();
    a.calibrate();
    assertEqual([a.dialog.open, a.barText() !== null], [false, true]);
    a.tool('line');
    assertEqual([a.barText(), a.$('.overlay').dataset.mode], [null, 'draw']);
    assertEqual([a.doc.querySelectorAll('.overlay .element').length, a.$('#undo').disabled], [0, true]);
    a.tool('measure');
    a.option('scale').click();
    a.calibrate();
    a.hand.tap(a.client(plan.ends[0], 3, -2));
    a.hand.tap(a.client(plan.ends[1], -3, 3));
    assertEqual([a.dialog.open, a.title()], [true, 'Wahre Länge']);
    a.type('5 m');
    a.accept();
    assertEqual([a.dialog.open, a.scaleText(), a.barText()], [false, '≈ 1:70.9 (kalibriert)', null]);
    a.$('#undo').click();
    assertEqual([a.scaleText(), a.$('#undo').disabled], ['Massstab festlegen', true]);
  });
});

test('Leiste: Einrasten lässt sich abstellen; grau ohne Linien und bei zu vielen, je Dokument neu', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    const snap = () => a.option('snap');
    const state = () => [snap().getAttribute('aria-pressed'), snap().getAttribute('aria-disabled'), snap().title];
    const read = () => until(() => snap()?.getAttribute('aria-busy') === 'false', 'Linien gelesen');
    a.tool('measure');
    await read();
    assertEqual(state(), ['true', 'false', 'Einrasten an Linien']);
    snap().click();
    assertEqual(state(), ['false', 'false', 'Einrasten an Linien']);
    snap().click();
    assertEqual(state(), ['true', 'false', 'Einrasten an Linien']);
    // Ein Scan: keine Linien. Die Linien des vorigen Plans gelten nicht mehr.
    await chooseFile(a, new File([await makeScanPdf()], 'scan.pdf', { type: 'application/pdf' }));
    await until(() => a.$('#filename').textContent === 'scan.pdf', 'Scan offen');
    a.tool('measure');
    await read();
    assertEqual(state(), ['false', 'true', 'Dieser Plan hat keine Linien zum Einrasten']);
    // Antippen sagt, warum, und stellt nichts um.
    snap().click();
    assertEqual([a.$('#message-text').textContent, a.$('#message').hidden], ['Dieser Plan hat keine Linien zum Einrasten', false]);
    assertEqual(state(), ['false', 'true', 'Dieser Plan hat keine Linien zum Einrasten']);
    await chooseFile(a, new File([await makeDensePlanPdf(MAX_SEGMENTS + 1)], 'dicht.pdf', { type: 'application/pdf' }));
    await until(() => a.$('#filename').textContent === 'dicht.pdf', 'dichter Plan offen');
    a.tool('measure');
    await read();
    assertEqual(state(), ['false', 'true', 'Zu viele Linien zum Einrasten']);
    // Beim ersten Zielen sagt die App von sich aus, dass Einrasten abgeschaltet ist: einmal.
    assertEqual(a.$('#message').hidden, true);
    hover(a, a.client([300, 300]));
    assertEqual([a.$('#message-text').textContent, a.$('#message').hidden, a.$('#message').getAttribute('role')], [TOO_MANY_OFF, false, 'status']);
    a.$('#message-close').click();
    hover(a, a.client([320, 300]));
    assertEqual(a.$('#message').hidden, true);
  });
});

test('Leiste: beim Blättern gilt der Massstab der Seite, an der man ist', async () => {
  await inPlanApp(await makeTextPdf(3), async (a) => {
    a.tool('measure');
    a.option('scale').click();
    a.type('1:20');
    a.accept();
    assertEqual(a.scaleText(), '1:20');
    const pages = a.doc.querySelectorAll('#viewer .page');
    pages[2].scrollIntoView();
    await until(() => a.scaleText() === 'Massstab festlegen', 'Leiste folgt der Seite');
    assert(!a.option('correct'), 'Korrigieren ohne Massstab');
    // Das Blatt schlägt den zuletzt gewählten vor.
    a.option('scale').click();
    assertEqual(a.input.value, '1:20');
    a.cancel();
    pages[0].scrollIntoView();
    await until(() => a.scaleText() === '1:20', 'zurück auf Seite 1');
  });
});

test('Telefon: Blatt „Massstab“, Leiste und Kalibrieren sind mit dem Finger bedienbar', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    const fits = (el, what) => {
      const box = el.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${what}: ${box.width}×${box.height}`);
      assert(box.left >= 0 && box.right <= PHONE.width + 0.5 && box.top >= 0 && box.bottom <= PHONE.height + 0.5,
        `${what} nicht im Fenster: ${[box.left, box.top, box.right, box.bottom]}`);
    };
    const visibleIn = (root) => [...root.querySelectorAll('button, input')].filter((el) => el.checkVisibility());
    a.tool('measure');
    await until(() => a.option('snap')?.getAttribute('aria-busy') === 'false', 'Linien gelesen');
    for (const button of a.options()) {
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${button.getAttribute('aria-label')}: ${box.width}×${box.height}`);
    }
    a.option('scale').scrollIntoView();
    fits(a.option('scale'), 'Massstab-Knopf');
    a.option('scale').click();
    assertEqual(visibleIn(a.dialog).map((el) => el.id), ['scale-input', 'scale-calibrate', 'scale-cancel', 'scale-accept']);
    for (const el of visibleIn(a.dialog)) fits(el, el.id);
    a.accept();
    fits(a.$('#scale-hint'), 'Hinweis');
    for (const el of visibleIn(a.dialog)) fits(el, `${el.id} mit Hinweis`);
    a.calibrate();
    fits(a.$('#scale-pick-cancel'), 'Abbrechen beim Setzen');
    const bar = a.bar.getBoundingClientRect();
    assert(bar.left >= 0 && bar.right <= PHONE.width + 0.5, 'Band breiter als das Fenster');
    // Mit dem Finger: auflegen, zielen, loslassen. Die Lupe liegt nicht unter dem Finger.
    const from = a.client(plan.ends[0], 2, 2);
    a.hand.down(from);
    const loupe = a.$('.loupe').getBoundingClientRect();
    assert(from[0] < loupe.left || from[0] > loupe.right || from[1] < loupe.top || from[1] > loupe.bottom, 'Lupe unter dem Finger');
    a.hand.up(from);
    assertEqual(a.doc.querySelectorAll('.loupe').length, 0);
    a.hand.down(a.client(plan.ends[1], 30, 30)).move(a.client(plan.ends[1], -2, 2)).up(a.client(plan.ends[1], -2, 2));
    assertEqual([a.dialog.open, a.title()], [true, 'Wahre Länge']);
    assertEqual(visibleIn(a.dialog).map((el) => el.id), ['scale-input', 'scale-cancel', 'scale-accept']);
    for (const el of visibleIn(a.dialog)) fits(el, `${el.id} bei der Länge`);
    a.type('5 m');
    a.accept();
    assertEqual(a.scaleText(), '≈ 1:70.9 (kalibriert)');
    a.option('correct').scrollIntoView();
    fits(a.option('correct'), 'Korrigieren');
    assertEqual(a.doc.documentElement.scrollWidth, PHONE.width);
  }, { ...PHONE, pointerType: 'touch' });
});

// --- Strecke am Bildschirm (js/tools/measure.js) ---

const SAME_POINT = 'Die zwei Punkte liegen aufeinander. Bitte den zweiten Punkt an einer anderen Stelle setzen.';
const OTHER_PAGE = 'Bitte beide Punkte eines Masses auf derselben Seite setzen.';
const TOO_MANY_OFF = 'Dieser Plan hat zu viele Linien: Einrasten ist abgeschaltet. Die Lupe hilft beim Zielen.';
const RED = [0.85, 0, 0];
const scaleOf = (ratio) => ({ ratio, calibrated: false });

// Die Maus bewegt sich ohne gedrückte Taste an diese Stelle des Fensters.
function hover({ win, doc }, [x, y], init = {}) {
  doc.elementFromPoint(x, y).dispatchEvent(new win.PointerEvent('pointermove', {
    bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerType: 'mouse', pointerId: 1, isPrimary: true,
    button: -1, buttons: 0, ...init,
  }));
}

// Die Zahlen der gesetzten Masse und der Vorschau, wie sie am Bildschirm stehen.
const measureTexts = (doc) => [...doc.querySelectorAll('.overlay .element .measure text')].map((text) => text.textContent);
const previewTexts = (doc) => [...doc.querySelectorAll('.overlay .measure-preview text')].map((text) => text.textContent);
// Winkel einer Zahl am Bildschirm, gegen den Uhrzeigersinn: von unten lesbar 0°, von rechts 90°.
function readingAngle(text) {
  const { a, b } = text.getScreenCTM();
  return (-Math.atan2(b, a) * 180) / Math.PI;
}

// Die Seite der App, darin Modell, Viewer, Ebene, Punktwähler, Blatt und das
// Werkzeug «Messen», ohne die Verdrahtung aus main.js: so ist der Zustand zu sehen.
async function withMeasure(source, run, { size = SIZE, pointerType = 'mouse', zoom = 0.6 } = {}) {
  const app = await loadApp(size);
  const { win, doc } = app;
  win.confirm = () => true;
  const load = (name) => win.eval(`import(${JSON.stringify(ROOT + name)})`);
  const [{ openPdf, createViewer }, { createState, createStore }, { createLoupe }, { createPointPicker }, { createOverlay }, { createScaleSheet }, { createMeasureTool }] = await Promise.all(
    ['viewer.js', 'model.js', 'loupe.js', 'pointpick.js', 'overlay.js', 'scalesheet.js', 'tools/measure.js'].map(load),
  );
  const bytes = new win.Uint8Array(source);
  const opened = await openPdf(bytes);
  doc.querySelector('#start').hidden = true;
  const container = doc.querySelector('#viewer');
  container.hidden = false;
  const store = createStore(createState(bytes, 'plan.pdf', opened.pageCount));
  const viewer = createViewer(container, store, () => opened);
  let toolName = 'measure';
  let measure = null;
  const overlay = createOverlay(viewer, store, { getTool: () => toolName, onSelect() {} });
  const loupe = createLoupe(doc.body, viewer);
  const pdfPage = (pageId) => opened.pdf.getPage(store.get().pages.find((page) => page.id === pageId).srcIndex + 1);
  const picker = createPointPicker({ viewer, loupe, getPdfPage: pdfPage, isSnapOn: () => measure.isSnapOn() });
  const sheet = createScaleSheet({
    dialog: doc.querySelector('#scale-sheet'), bar: doc.querySelector('#scale-pick'), store, viewer, picker, overlay,
  });
  const notices = [];
  const values = [];
  measure = createMeasureTool({
    viewer, store, overlay, picker, scaleSheet: sheet, onNotice: (text) => notices.push(text), onValue: (text) => values.push(text),
  });
  const a = {
    ...app, ...sheetParts(app), store, viewer, picker, sheet, overlay, measure, notices, values,
    hand: pointer(app, { pointerType }),
    hover: (at, init) => hover(app, at, init),
    elements: () => store.get().elements,
    page: (index = 0) => store.get().pages[index],
    texts: () => measureTexts(doc),
    previews: () => doc.querySelectorAll('.overlay .measure-preview').length,
    previewTexts: () => previewTexts(doc),
    loupes: () => doc.querySelectorAll('.loupe').length,
    pageScale: (ratio, pageId = 'p1') => store.dispatch({ type: 'setPageScale', pageId, scale: scaleOf(ratio) }),
    // Wie ein Klick in der Leiste: ein anderes Werkzeug.
    use(name) {
      measure.commit();
      sheet.cancel();
      toolName = name;
      overlay.toolChanged();
    },
    // Fensterkoordinaten eines PDF-Punkts, um (dx, dy) Pixel daneben.
    client([x, y], dx = 0, dy = 0, pageId = 'p1') {
      const box = viewer.pageElement(pageId).getBoundingClientRect();
      const [sx, sy] = viewer.transformFor(pageId).toScreen([x, y]);
      return [box.left + sx + dx, box.top + sy + dy];
    },
    // Mitte der Tippfläche eines Griffs des gewählten Elements.
    grip(index) {
      const box = doc.querySelector(`.overlay .selection [data-corner="end${index}"] .grip`).getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    },
  };
  try {
    await until(() => doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
    if (zoom) viewer.setScale(zoom); // der ganze Plan im Fenster
    await picker.linesOf('p1');
    await run(a);
  } finally {
    measure.destroy();
    sheet.destroy();
    picker.destroy();
    loupe.destroy();
    overlay.destroy();
    viewer.destroy();
    await opened.pdf.destroy();
    app.remove();
  }
}

test('Strecke: zwei Klicks auf die Enden der 200-pt-Kante bei 1:100 geben „7.06 m“, eingerastet', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.pageScale(100);
    a.hover(a.client([200, 150]));
    assertEqual([a.loupes(), a.previews()], [1, 0]); // die Lupe folgt dem Zeiger
    a.hand.tap(a.client(p, 3, -2));
    assertEqual([a.elements().length, a.previews(), a.previewTexts(), a.dialog.open], [0, 1, [], false]);
    // Bewegung: Vorschau mit laufendem Wert, auch für die Leiste.
    a.hover(a.client([200, 100]));
    assertEqual([a.previewTexts(), a.values.at(-1), a.elements().length], [['3.53 m'], '3.53 m', 0]);
    a.hover(a.client(q, -4, 5));
    assertEqual([a.previewTexts(), a.values.at(-1)], [['7.06 m'], '7.06 m']);
    a.hand.tap(a.client(q, -4, 5));
    assertEqual(a.elements().length, 1);
    const [{ id, ...el }] = a.elements();
    assert(typeof id === 'string' && id.length > 0, 'ohne id');
    assertEqual(el, {
      pageId: 'p1', type: 'measure', kind: 'distance', points: [p, q], offset: 0,
      scale: scaleOf(100), unit: 'm', decimals: 2, color: RED, width: 1, size: 10,
    });
    assertEqual([a.texts(), a.previews(), a.values.at(-1)], [['7.06 m'], 0, null]);
    // Der Rahmen am Bildschirm ist der aus measureGeometry.
    const transform = a.viewer.transformFor('p1');
    const want = transform.rectToScreen(measureGeometry(a.elements()[0], { userUnit: 1, rotation: 0, pageScale: scaleOf(100) }).bounds);
    const got = a.doc.querySelector('.overlay .element .bounds').getBBox();
    assertClose(got.x, want.left, 0.01);
    assertClose(got.y, want.top, 0.01);
    assertClose(got.width, want.width, 0.01);
    assertClose(got.height, want.height, 0.01);
    // Gleich das nächste Mass; Rückgängig je Schritt.
    a.hand.tap(a.client(plan.ends[2], 2, 2));
    a.hand.tap(a.client(plan.ends[3], 2, 2));
    assertEqual([a.texts(), a.elements()[1].points], [['7.06 m', '7.06 m'], [plan.ends[2], plan.ends[3]]]);
    a.store.undo();
    assertEqual(a.texts(), ['7.06 m']);
    a.store.undo();
    assertEqual([a.texts(), a.elements()], [[], []]);
    a.store.redo();
    assertEqual(a.texts(), ['7.06 m']);
  });
});

test('Strecke: mit dem Finger am Telefon, Auflegen–Zielen–Loslassen setzt je einen Punkt', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.pageScale(100);
    a.hand.down(a.client(p, 25, 30));
    assertEqual([a.loupes(), a.previews()], [1, 0]);
    a.hand.move(a.client(p, 3, 3)).up(a.client(p, 3, 3));
    assertEqual([a.loupes(), a.previews(), a.elements().length], [0, 1, 0]);
    a.hand.down(a.client(q, -30, -20)).move(a.client([200, 100]));
    assertEqual([a.previewTexts(), a.loupes()], [['3.53 m'], 1]);
    a.hand.move(a.client(q, -3, 2)).up(a.client(q, -3, 2));
    assertEqual([a.loupes(), a.previews(), a.texts()], [0, 0, ['7.06 m']]);
    const [el] = a.elements();
    assertEqual([el.points, el.scale], [[p, q], scaleOf(100)]);
    // Auf dem kleinen Bildschirm wachsen Strich und Schrift wie bei den übrigen Elementen.
    const grow = planFactor(a.viewer.transformFor('p1').scale);
    assert(grow > 1, `planFactor ${grow}`);
    assertClose(el.width, grow, 1e-9);
    assertEqual(el.size, Math.round(10 * grow));
    // Ein zweiter Finger bricht das Zielen ab und setzt nichts.
    a.hand.down(a.client(plan.ends[2], 20, 20));
    pointer(a, { pointerType: 'touch', pointerId: 2, isPrimary: false }).down(a.client(plan.ends[3]));
    assertEqual([a.loupes(), a.previews(), a.elements().length], [0, 0, 1]);
  }, { size: PHONE, pointerType: 'touch', zoom: null });
});

test('Strecke: ohne Massstab öffnet sich zuerst das Blatt; ohne Festlegen entsteht nichts', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.hand.tap(a.client(p, 2, 2));
    assertEqual([a.dialog.open, a.title(), a.elements().length, a.previews()], [true, 'Massstab', 0, 0]);
    a.cancel();
    await until(() => !a.dialog.open, 'Blatt zu');
    await new Promise((resolve) => setTimeout(resolve, 50));
    a.hover(a.client([200, 100]));
    assertEqual([a.previews(), a.elements().length, a.store.canUndo()], [0, 0, false]);
    // Der nächste Punkt fragt wieder; nach dem Festlegen ist er gesetzt.
    a.hand.tap(a.client(p, 2, 2));
    assertEqual(a.dialog.open, true);
    a.type('1:100');
    a.accept();
    await until(() => a.previews() === 1, 'erster Punkt gesetzt');
    assertEqual([a.page().scale, a.elements().length], [scaleOf(100), 0]);
    a.hand.tap(a.client(q, 2, 2));
    assertEqual([a.texts(), a.elements()[0].points], [['7.06 m'], [p, q]]);
    a.store.undo();
    assertEqual([a.elements().length, a.page().scale], [0, scaleOf(100)]);
    a.store.undo();
    assertEqual([a.page().scale, a.store.canUndo()], [undefined, false]);
  });
});

test('Strecke: UserUnit 2 und versetztes Blatt zeigen die wahre Länge „14.11 m“', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: [30, 40] });
  await withMeasure(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    assertEqual([p, q], [[130, 140], [330, 140]]);
    a.pageScale(100);
    a.hand.tap(a.client(p, -3, 2));
    a.hover(a.client(q, 2, 2));
    assertEqual(a.previewTexts(), ['14.11 m']);
    a.hand.tap(a.client(q, 2, 2));
    assertEqual([a.texts(), a.elements()[0].points], [['14.11 m'], [p, q]]);
    // Die Zahl steht über der Mitte der Strecke, nicht um das Blatt versetzt.
    const text = a.doc.querySelector('.overlay .element .measure text').getBoundingClientRect();
    const [mx, my] = a.client([230, 140]);
    assertClose((text.left + text.right) / 2, mx, 3);
    assert(text.bottom <= my + 1 && text.bottom > my - 30, `Zahl bei ${text.bottom}, Strecke bei ${my}`);
  });
});

test('Strecke: auf der um 90° gedrehten Seite gleicher Wert, die Zahl nie auf dem Kopf', async () => {
  const plan = await makePlanPdf({ rotate: 90 });
  await withMeasure(plan.bytes, async (a) => {
    const texts = () => [...a.doc.querySelectorAll('.overlay .element .measure text')];
    const angles = () => texts().map((text) => Math.round(readingAngle(text) * 100) / 100);
    const upright = () => angles().every((angle) => angle > -90 && angle <= 90);
    a.pageScale(100);
    a.hand.tap(a.client(plan.ends[0], 3, 3)); // waagrechte Kante: am Bildschirm senkrecht
    a.hand.tap(a.client(plan.ends[1], 3, 3));
    a.hand.tap(a.client(plan.ends[1], 3, -3)); // senkrechte Kante: am Bildschirm waagrecht
    a.hand.tap(a.client(plan.ends[2], -3, 3));
    assertEqual([a.texts(), a.elements().map((el) => el.points)],
      [['7.06 m', '3.53 m'], [[plan.ends[0], plan.ends[1]], [plan.ends[1], plan.ends[2]]]]);
    assertEqual(angles(), [90, 0]); // von rechts und von unten lesbar
    // Danach gedreht: dieselbe Regel gilt neu für die gedrehte Ansicht.
    for (const turned of [[0, 90], [90, 0], [0, 90]]) {
      a.store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
      await until(() => texts().length === 2 && JSON.stringify(angles()) === JSON.stringify(turned), `gedreht: ${angles()}`);
      assert(upright(), `auf dem Kopf: ${angles()}`);
      assertEqual(a.texts(), ['7.06 m', '3.53 m']);
    }
  }, { zoom: 0.5 });
});

test('Strecke: einen Griff ziehen rastet ein und ändert den Wert; die Mitte ändert nur den Versatz', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q, r] = plan.ends;
    a.pageScale(100);
    a.hand.tap(a.client(p));
    a.hand.tap(a.client(q));
    a.use('hand');
    const { id } = a.elements()[0];
    a.overlay.select(id);
    assertEqual(a.doc.querySelectorAll('.overlay .selection [data-corner]').length, 3);
    // Das Ende von (300, 100) in die Nähe von (300, 200): genau dorthin.
    const from = a.grip(1);
    const [[qx, qy], [rx, ry]] = [a.client(q), a.client(r, 4, -3)];
    const to = [from[0] + rx - qx, from[1] + ry - qy];
    a.hand.down(from).move([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
    assertEqual(a.loupes(), 1); // mit Lupe
    a.hand.move(to);
    assertEqual([a.loupes(), a.doc.querySelector('.loupe').dataset.snap, a.texts()], [1, 'end', ['7.89 m']]);
    a.hand.up(to);
    assertEqual([a.loupes(), a.elements()[0].points, a.elements()[0].offset, a.texts()], [0, [p, r], 0, ['7.89 m']]);
    // Die Mitte der Masslinie quer wegziehen: nur der Versatz ändert.
    const middle = a.grip(2);
    const before = a.elements()[0];
    const normal = [-(r[1] - p[1]), r[0] - p[0]].map((value) => value / Math.hypot(r[0] - p[0], r[1] - p[1]));
    const [ax, ay] = a.client([0, 0]);
    const [bx, by] = a.client([normal[0] * 50, normal[1] * 50]);
    const away = [middle[0] + bx - ax, middle[1] + by - ay];
    a.hand.down(middle).move([(middle[0] + away[0]) / 2, (middle[1] + away[1]) / 2]);
    assertEqual(a.loupes(), 0);
    a.hand.move(away).up(away);
    const { offset, ...rest } = a.elements()[0];
    assertClose(offset, 50, 0.01);
    assertEqual([rest, a.texts()], [(({ offset: _, ...others }) => others)(before), ['7.89 m']]);
    // Hilfslinien von den Messpunkten zur Masslinie: mehr Striche als ohne Versatz.
    const strokes = (el) => measureGeometry(el, { userUnit: 1, rotation: 0, pageScale: scaleOf(100) }).strokes.length;
    assertEqual([strokes(before), strokes(a.elements()[0])], [3, 5]);
    // Je Ziehen ein Schritt.
    a.store.undo();
    assertEqual(a.elements()[0], before);
    a.store.undo();
    assertEqual([a.elements()[0].points, a.texts()], [[p, q], ['7.06 m']]);
    // Das ganze Mass verschieben (neben dem Griff in der Mitte gefasst): beide Punkte wandern, der Wert bleibt.
    const [sx, sy] = a.client([140, 100]);
    a.hand.drag([sx, sy], [sx + 30, sy + 60]);
    const [m0, m1] = a.elements()[0].points;
    assertClose(m0[0], p[0] + 50, 0.01);
    assertClose(m0[1], p[1] - 100, 0.01);
    assertClose(m1[0] - m0[0], 200, 1e-6);
    assertEqual(a.texts(), ['7.06 m']);
  });
});

test('Strecke: Umstellen des Massstabs gilt nur für neue Masse, Korrigieren nur für die mit dem bisherigen', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q, r, s] = plan.ends;
    a.pageScale(100);
    a.hand.tap(a.client(p));
    a.hand.tap(a.client(q));
    assertEqual(a.texts(), ['7.06 m']);
    a.measure.setOption('scale');
    assertEqual([a.dialog.open, a.title()], [true, 'Massstab']);
    a.type('1:20');
    a.accept();
    assertEqual([a.page().scale, a.texts()], [scaleOf(20), ['7.06 m (1:100)']]);
    a.hand.tap(a.client(r));
    a.hand.tap(a.client(s));
    assertEqual([a.texts(), a.elements().map((el) => el.scale.ratio)], [['7.06 m (1:100)', '1.41 m'], [100, 20]]);
    a.measure.setOption('correct');
    assertEqual(a.title(), 'Massstab korrigieren');
    a.type('1:50');
    a.accept();
    assertEqual([a.page().scale, a.texts()], [scaleOf(50), ['7.06 m (1:100)', '3.53 m']]);
    // Rückgängig je Schritt.
    a.store.undo();
    assertEqual([a.page().scale, a.texts()], [scaleOf(20), ['7.06 m (1:100)', '1.41 m']]);
    a.store.undo();
    assertEqual(a.texts(), ['7.06 m (1:100)']);
    a.store.undo();
    assertEqual([a.page().scale, a.texts()], [scaleOf(100), ['7.06 m']]);
  });
});

test('Strecke: zwei gleiche Punkte geben kein Mass, sondern einen Hinweis; danach geht es weiter', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.pageScale(100);
    a.hand.tap(a.client(p, 2, 2));
    a.hand.tap(a.client(p, -3, 1)); // rastet auf denselben Punkt ein
    assertEqual([a.elements().length, a.notices, a.previews()], [0, [SAME_POINT], 1]);
    // Auch ohne Einrasten: näher als 2 Pixel.
    a.measure.setOption('snap');
    assertEqual(a.measure.isSnapOn(), false);
    a.hand.tap(a.client(p, 1, 1));
    assertEqual([a.elements().length, a.notices.length], [0, 2]);
    a.measure.setOption('snap');
    a.hand.tap(a.client(q, 2, 2));
    assertEqual([a.texts(), a.elements()[0].points, a.store.canUndo()], [['7.06 m'], [p, q], true]);
    a.store.undo();
    a.store.undo(); // der Massstab
    assertEqual(a.store.canUndo(), false);
  });
});

test('Strecke: Escape und ein Werkzeugwechsel verwerfen ein angefangenes Mass', async () => {
  const plan = await makePlanPdf();
  await withMeasure(plan.bytes, async (a) => {
    const [p, q, r] = plan.ends;
    a.pageScale(100);
    a.hand.tap(a.client(p));
    a.hover(a.client([200, 100]));
    assertEqual([a.previews(), a.values.at(-1)], [1, '3.53 m']);
    a.win.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([a.previews(), a.values.at(-1)], [0, null]);
    a.hand.tap(a.client(q)); // wieder ein erster Punkt
    assertEqual([a.elements().length, a.previews()], [0, 1]);
    a.use('hand');
    assertEqual([a.previews(), a.loupes()], [0, 0]);
    a.use('measure');
    a.hand.tap(a.client(r));
    assertEqual([a.elements().length, a.previews()], [0, 1]);
    a.hand.tap(a.client(q));
    assertEqual([a.elements().map((el) => el.points), a.texts()], [[[r, q]], ['3.53 m']]);
    // Verschwindet die Seite des angefangenen Masses nicht, bleibt es; Rückgängig lässt es stehen.
    a.hand.tap(a.client(p));
    a.store.undo();
    assertEqual([a.previews(), a.elements().length], [1, 0]);
  });
});

test('Strecke: eingerastet wird an den Punkten gesetzter Masse, nicht an anderen Elementen', async () => {
  await withMeasure(await makeScanPdf(), async (a) => {
    a.pageScale(50);
    const own = [[120.5, 300.25], [260.75, 410.5]];
    a.store.dispatch({ type: 'addElement', element: {
      id: 'm1', pageId: 'p1', type: 'measure', kind: 'distance', points: own, offset: 0,
      scale: scaleOf(50), unit: 'm', decimals: 2, color: RED, width: 1, size: 10,
    } });
    a.store.dispatch({ type: 'addElement', element: { id: 'l1', pageId: 'p1', type: 'line', x1: 300, y1: 600, x2: 400, y2: 650, color: [0, 0, 0], width: 1 } });
    a.hand.tap(a.client(own[1], 4, -5));
    a.hover(a.client([300, 600], 3, 3));
    assertEqual(a.doc.querySelector('.loupe').dataset.snap, '');
    a.hand.tap(a.client([300, 600], 3, 3));
    const [, , el] = a.elements();
    assertEqual(el.points[0], own[1]);
    assert(!near(el.points[1], [300, 600], 1), `an der Linie eingerastet: ${el.points[1]}`);
    assert(near(el.points[1], [300, 600], 12), `weit daneben: ${el.points[1]}`);
  }, { zoom: 0.8 });
});

test('Strecke: beide Punkte gehören auf dieselbe Seite', async () => {
  await withMeasure(await makeTextPdf(2), async (a) => {
    a.pageScale(100);
    a.pageScale(100, 'p2');
    a.hand.tap(a.client([100, 700]));
    a.hand.tap(a.client([100, 700], 0, 0, 'p2'));
    assertEqual([a.elements().length, a.notices, a.previews()], [0, [OTHER_PAGE], 1]);
    a.hand.tap(a.client([300, 700]));
    assertEqual([a.elements().length, a.elements()[0].pageId, a.texts()], [1, 'p1', ['7.06 m']]);
  }, { zoom: 0.4 });
});

test('Strecke: wird die Seite unter dem Zeiger gelöscht, verschwinden Lupe und Angefangenes sofort', async () => {
  await withMeasure(await makeTextPdf(3), async (a) => {
    a.pageScale(100);
    a.pageScale(100, 'p2');
    // Nur gezielt, noch kein Punkt gesetzt.
    a.hover(a.client([100, 700]));
    assertEqual(a.loupes(), 1);
    a.store.dispatch({ type: 'removePage', pageId: 'p1' });
    assertEqual(a.loupes(), 0);
    // Mit einem angefangenen Mass.
    a.hand.tap(a.client([100, 700], 0, 0, 'p2'));
    a.hover(a.client([300, 700], 0, 0, 'p2'));
    assertEqual([a.loupes(), a.previews()], [1, 1]);
    a.store.dispatch({ type: 'removePage', pageId: 'p2' });
    assertEqual([a.loupes(), a.previews(), a.values.at(-1)], [0, 0, null]);
    // Eine andere Änderung lässt die Lupe stehen.
    a.hover(a.client([100, 700], 0, 0, 'p3'));
    a.pageScale(50, 'p3');
    assertEqual(a.loupes(), 1);
  }, { zoom: 0.4 });
});

// --- Strecke in der echten App ---

// Fensterkoordinaten eines PDF-Punkts auf dem Plan (A3 quer, nicht gedreht), auch
// mit versetztem Blatt.
function onPlan({ doc }, [x, y], [cx, cy] = [0, 0], dx = 0, dy = 0) {
  const box = doc.querySelector('#viewer .page').getBoundingClientRect();
  const scale = box.width / 1191;
  return [box.left + (x - cx) * scale + dx, box.top + (842 - (y - cy)) * scale + dy];
}

test('App: Strecke auf einem Plan mit UserUnit 2 und versetztem Blatt zeigt „14.11 m“', async () => {
  const crop = [30, 40];
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: crop });
  await inPlanApp(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.tool('measure');
    await until(() => a.option('snap').getAttribute('aria-busy') === 'false', 'Linien gelesen');
    // Ohne Massstab fragt der erste Punkt danach.
    a.hand.tap(onPlan(a, p, crop, 3, 3));
    assertEqual([a.dialog.open, a.doc.querySelectorAll('.overlay .element').length], [true, 0]);
    a.type('1:100');
    a.accept();
    await until(() => a.doc.querySelector('.overlay .measure-preview'), 'erster Punkt gesetzt');
    assertEqual(a.scaleText(), '1:100');
    // Die Leiste zeigt den laufenden Wert.
    hover(a, onPlan(a, q, crop, -3, 2));
    assertEqual([previewTexts(a.doc), a.$('.tool-options .tool-note').textContent], [['14.11 m'], '14.11 m']);
    a.hand.tap(onPlan(a, q, crop, -3, 2));
    assertEqual([measureTexts(a.doc), a.$('.tool-note')], [['14.11 m'], null]);
    // Die senkrechte Kante, 100 pt: 7.06 m.
    a.hand.tap(onPlan(a, q, crop, 2, 2));
    a.hand.tap(onPlan(a, plan.ends[2], crop, 2, 2));
    assertEqual(measureTexts(a.doc), ['14.11 m', '7.06 m']);
    a.$('#undo').click();
    a.$('#undo').click();
    assertEqual([measureTexts(a.doc), a.scaleText()], [[], '1:100']);
    a.$('#undo').click();
    assertEqual([a.scaleText(), a.$('#undo').disabled], ['Massstab festlegen', true]);
  });
});

test('App: ein gewähltes Mass zeigt Einheit, Stellen, seinen Massstab, Farbe, Stärke und Schriftgrösse', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    const [p, q, r, s] = plan.ends;
    const labels = () => a.options().map((button) => button.getAttribute('aria-label'));
    const pressed = () => a.options().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('aria-label'));
    const choose = (label) => a.options().find((button) => button.getAttribute('aria-label') === label).click();
    const path = () => a.$('.overlay .element .measure path');
    const fontSize = () => Number(a.$('.overlay .element .measure text').getAttribute('font-size'));
    a.tool('measure');
    await until(() => a.option('snap').getAttribute('aria-busy') === 'false', 'Linien gelesen');
    a.option('scale').click();
    a.type('1:100');
    a.accept();
    a.hand.tap(a.client(p, 2, 2));
    a.hand.tap(a.client(q, 2, 2));
    assertEqual(measureTexts(a.doc), ['7.06 m']);
    // Mit der Hand antippen wählt es.
    a.tool('hand');
    a.hand.tap(a.client([200, 100]));
    assert(a.$('.overlay .selection'), 'nicht gewählt');
    assertEqual(labels(), [
      'Meter', 'Zentimeter', 'Millimeter',
      'Keine Nachkommastelle', '1 Nachkommastelle', '2 Nachkommastellen', '3 Nachkommastellen',
      'Massstab dieses Masses: 1:100',
      'Rot', 'Schwarz', 'Blau', 'Grün', 'Stärke 1 pt', 'Stärke 2 pt',
      'Grösse 8', 'Grösse 10', 'Grösse 12', 'Grösse 14', 'Grösse 18', 'Grösse 24',
    ]);
    assertEqual(pressed(), ['Meter', '2 Nachkommastellen', 'Rot', 'Stärke 1 pt', 'Grösse 10']);
    choose('Zentimeter');
    assertEqual([measureTexts(a.doc), pressed().slice(0, 2)], [['705.6 cm'], ['Zentimeter', '1 Nachkommastelle']]);
    choose('2 Nachkommastellen');
    assertEqual(measureTexts(a.doc), ['705.56 cm']);
    const before = { width: Number(path().getAttribute('stroke-width')), size: fontSize(), stroke: path().getAttribute('stroke') };
    choose('Blau');
    choose('Stärke 2 pt');
    choose('Grösse 14');
    assertClose(Number(path().getAttribute('stroke-width')), 2 * before.width, 1e-6);
    // Die Schrift ist auf ganze Punkte gerundet: ungefähr 14 zu 10.
    assert(fontSize() > 1.3 * before.size && fontSize() < 1.5 * before.size, `Schrift ${before.size} -> ${fontSize()}`);
    assert(path().getAttribute('stroke') !== before.stroke, 'Farbe nicht geändert');
    assertEqual(pressed(), ['Zentimeter', '2 Nachkommastellen', 'Blau', 'Stärke 2 pt', 'Grösse 14']);
    // Der Massstab nur dieses Masses.
    a.option('scale').click();
    assertEqual([a.dialog.open, a.title(), a.input.value], [true, 'Massstab dieses Masses', '1:100']);
    a.type('abc');
    a.accept();
    assertEqual([a.hint(), a.dialog.open], [INVALID_SCALE, true]);
    a.type('1:50');
    a.accept();
    assertEqual([a.dialog.open, measureTexts(a.doc), a.option('scale').getAttribute('aria-label')],
      [false, ['352.78 cm (1:50)'], 'Massstab dieses Masses: 1:50']);
    // Der Massstab der Seite bleibt; ein neues Mass nimmt ihn, dazu Einheit und Stellen wie zuletzt gewählt.
    a.tool('measure');
    assertEqual(a.scaleText(), '1:100');
    a.hand.tap(a.client(r, 2, 2));
    a.hand.tap(a.client(s, 2, 2));
    assertEqual(measureTexts(a.doc), ['352.78 cm (1:50)', '705.56 cm']);
    // Rückgängig je Schritt.
    a.$('#undo').click();
    assertEqual(measureTexts(a.doc), ['352.78 cm (1:50)']);
    a.$('#undo').click();
    assertEqual(measureTexts(a.doc), ['705.56 cm']);
    for (let i = 0; i < 3; i += 1) a.$('#undo').click(); // Grösse, Stärke, Farbe
    a.$('#undo').click();
    assertEqual(measureTexts(a.doc), ['705.6 cm']);
    a.$('#undo').click();
    assertEqual(measureTexts(a.doc), ['7.06 m']);
  });
});

test('App: zwei gleiche Punkte melden sich in der Leiste; Werkzeugwechsel und Escape verwerfen', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    const started = () => a.doc.querySelectorAll('.overlay .measure-preview').length;
    a.tool('measure');
    await until(() => a.option('snap').getAttribute('aria-busy') === 'false', 'Linien gelesen');
    a.option('scale').click();
    a.type('1:100');
    a.accept();
    a.hand.tap(a.client(p, 2, 2));
    a.hand.tap(a.client(p, -2, 3));
    assertEqual([a.$('#message-text').textContent, a.$('#message').hidden, a.$('#message').getAttribute('role'), started()],
      [SAME_POINT, false, 'status', 1]);
    assertEqual(a.doc.querySelectorAll('.overlay .element').length, 0);
    a.tool('line');
    assertEqual([started(), a.doc.querySelectorAll('.loupe').length], [0, 0]);
    a.tool('measure');
    a.hand.tap(a.client(q, 2, 2));
    assertEqual(started(), 1);
    a.win.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([started(), a.doc.querySelectorAll('.overlay .element').length], [0, 0]);
    // Nur der Massstab steht im Verlauf.
    a.$('#undo').click();
    assertEqual(a.$('#undo').disabled, true);
  });
});

test('Telefon: Strecke mit dem Finger; die Leiste des gewählten Masses ist bedienbar', async () => {
  const plan = await makePlanPdf();
  await inPlanApp(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    a.tool('measure');
    await until(() => a.option('snap')?.getAttribute('aria-busy') === 'false', 'Linien gelesen');
    a.option('scale').click();
    a.type('1:100');
    a.accept();
    const aim = (point) => {
      const at = a.client(point, 2, -2);
      a.hand.down(a.client(point, 20, 25)).move(at);
      const loupe = a.$('.loupe').getBoundingClientRect();
      assert(at[0] < loupe.left || at[0] > loupe.right || at[1] < loupe.top || at[1] > loupe.bottom, 'Lupe unter dem Finger');
      a.hand.up(at);
    };
    aim(p);
    aim(q);
    assertEqual([measureTexts(a.doc), a.doc.querySelectorAll('.loupe').length], [['7.06 m'], 0]);
    a.tool('hand');
    a.hand.tap(a.client([200, 100]));
    assert(a.$('.overlay .selection'), 'nicht gewählt');
    assertEqual(a.options().length, 20);
    for (const button of a.options()) {
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${button.getAttribute('aria-label')}: ${box.width}×${box.height}`);
    }
    // Die drei Griffe sind gross genug für den Finger.
    const grips = [...a.doc.querySelectorAll('.overlay .selection .grip')].map((grip) => grip.getBoundingClientRect());
    assertEqual(grips.length, 3);
    for (const box of grips) assert(box.width >= 43.9 && box.height >= 43.9, `Griff ${box.width}×${box.height}`);
    a.options().find((button) => button.getAttribute('aria-label') === 'Millimeter').click();
    assertEqual(measureTexts(a.doc), ['7056 mm']);
    assertEqual(a.doc.documentElement.scrollWidth, PHONE.width);
  }, { ...PHONE, pointerType: 'touch' });
});
