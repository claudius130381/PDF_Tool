// Vermassung auf der echten Seite der App. Hier: der Punktwähler (js/pointpick.js),
// der Geste, Lupe und Einrasten verbindet.
import { test, assert, assertEqual } from './runner.js';
import { loadApp, until } from './app-driver.js';
import { makeDensePlanPdf, makeEdgeLinesPdf, makePlanPdf, makeScanPdf, makeStrayLinesPdf } from './fixtures.js';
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
