// Vermassung auf der echten Seite der App: der Punktwähler (js/pointpick.js), der
// Geste, Lupe und Einrasten verbindet, und das Blatt «Massstab» (js/scalesheet.js)
// samt dem Werkzeug «Messen» in der Leiste.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { chooseFile, loadApp, openInApp, pointer, until } from './app-driver.js';
import { makeDensePlanPdf, makeEdgeLinesPdf, makePlanPdf, makeScanPdf, makeStrayLinesPdf, makeTextPdf } from './fixtures.js';
import { MAX_SEGMENTS } from '../js/planlines.js';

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
