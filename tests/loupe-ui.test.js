// Die Lupe (js/loupe.js) auf der echten Seite der App: Lage neben Finger und
// Zeiger, vergrösserter und dann scharfer Ausschnitt.
import { test, assert, assertEqual } from './runner.js';
import { loadApp, until } from './app-driver.js';
import { makePlanPdf } from './fixtures.js';
import { loupePlace } from '../js/loupe.js';

const ROOT = new URL('../js/', import.meta.url).href;

// Die Seite der App in einem Fenster dieser Grösse, darin ein Viewer mit dem
// Plan und eine Lupe. Die Module stammen aus dem Fenster der App.
async function withLoupe({ width, height }, run) {
  const app = await loadApp({ width, height });
  const { win, doc } = app;
  const load = (name) => win.eval(`import(${JSON.stringify(ROOT + name)})`);
  const [{ openPdf, createViewer }, { createState, createStore }, { createLoupe }] = await Promise.all([
    load('viewer.js'), load('model.js'), load('loupe.js'),
  ]);
  const bytes = new win.Uint8Array((await makePlanPdf({ stroke: [1, 0, 0] })).bytes);
  const opened = await openPdf(bytes);
  doc.querySelector('#start').hidden = true;
  const container = doc.querySelector('#viewer');
  container.hidden = false;
  const viewer = createViewer(container, createStore(createState(bytes, 'plan.pdf', opened.pageCount)), () => opened);
  const loupe = createLoupe(doc.body, viewer);
  try {
    await until(() => doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
    const a = {
      ...app, viewer, loupe,
      loupes: () => [...doc.querySelectorAll('.loupe')],
      box: () => doc.querySelector('.loupe').getBoundingClientRect(),
      canvas: () => doc.querySelector('.loupe canvas'),
      // Fensterkoordinaten eines PDF-Punkts der ersten Seite.
      client([x, y]) {
        const page = doc.querySelector('#viewer .page').getBoundingClientRect();
        const [sx, sy] = viewer.transformFor('p1').toScreen([x, y]);
        return [page.left + sx, page.top + sy];
      },
      centre() {
        const canvas = a.canvas();
        return [...canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data];
      },
      sharp: () => until(() => a.canvas().dataset.sharp === 'true', 'scharf gezeichnet'),
    };
    await run(a);
  } finally {
    loupe.destroy();
    viewer.destroy();
    await opened.pdf.destroy();
    app.remove();
  }
}

const SIZES = [['Telefon', { width: 390, height: 844 }], ['Mac', { width: 1280, height: 800 }]];
const inside = (box, [x, y]) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

for (const [name, size] of SIZES) {
  test(`Lupe: der Finger verdeckt sie nie, ${name}`, async () => {
    await withLoupe(size, async (a) => {
      const { width: w, height: h } = size;
      const spots = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [w / 2, h / 2], [3, 40], [w - 4, 90], [w / 2, 10], [w / 2, h - 2], [150, 100]];
      for (const spot of spots) {
        a.loupe.show('p1', [200, 100], spot, { pointerType: 'touch', snap: null });
        const box = a.box();
        assert(!inside(box, spot), `Lupe liegt unter dem Finger bei ${spot}`);
        // Ganz im Fenster, rund, 132 Pixel gross.
        assertEqual([Math.round(box.width), Math.round(box.height)], [132, 132]);
        assert(box.left >= 0 && box.top >= 0 && box.right <= w && box.bottom <= h, `Lupe ragt aus dem Fenster bei ${spot}: ${[box.left, box.top]}`);
      }
      // Wo Platz ist, steht sie über dem Finger, mit Abstand zum Finger.
      a.loupe.show('p1', [200, 100], [w / 2, h / 2], { pointerType: 'touch', snap: null });
      const box = a.box();
      assert(box.bottom <= h / 2 - 40, 'zu nah am Finger');
      assert(Math.abs((box.left + box.right) / 2 - w / 2) < 1, 'nicht über dem Finger');
      // Am oberen Rand: daneben, auf der Höhe des Fingers.
      a.loupe.show('p1', [200, 100], [w / 2, 30], { pointerType: 'touch', snap: null });
      const beside = a.box();
      assert(beside.right < w / 2 - 20 || beside.left > w / 2 + 20, 'am oberen Rand nicht daneben');
    });
  });

  test(`Lupe: bei Maus und Stift rechts unterhalb, am Rand gespiegelt, ${name}`, async () => {
    await withLoupe(size, async (a) => {
      const { width: w, height: h } = size;
      for (const pointerType of ['mouse', 'pen']) {
        for (const spot of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1], [w / 2, h / 2]]) {
          a.loupe.show('p1', [200, 100], spot, { pointerType, snap: null });
          const box = a.box();
          assert(!inside(box, spot), `Lupe liegt unter dem Zeiger bei ${spot}`);
          assert(box.left >= 0 && box.top >= 0 && box.right <= w && box.bottom <= h, `Lupe ragt aus dem Fenster bei ${spot}`);
          const right = spot[0] + 140 < w;
          const below = spot[1] + 140 < h;
          assertEqual([box.left > spot[0], box.top > spot[1]], [right, below], `Seite bei ${spot}`);
        }
      }
    });
  });

  test(`Lupe: zeigt die Stelle, erst vergrössert, dann scharf, ${name}`, async () => {
    await withLoupe(size, async (a) => {
      const onLine = [200, 100];
      a.loupe.show('p1', onLine, a.client(onLine), { pointerType: 'touch', snap: null });
      // Sofort: der vergrösserte Ausschnitt des vorhandenen Bilds.
      const [, g0, , a0] = a.centre();
      assert(a0 === 255 && g0 < 245, `sofort nichts von der Linie zu sehen: ${a.centre()}`);
      await a.sharp();
      const [r, g, b] = a.centre();
      assert(r > 240 && g < 40 && b < 40, `Mitte nicht rot: ${[r, g, b]}`);
      // 5 Punkte daneben ist die Mitte frei.
      const beside = [200, 95];
      a.loupe.show('p1', beside, a.client(beside), { pointerType: 'touch', snap: null });
      await a.sharp();
      const [r1, g1, b1] = a.centre();
      assert(r1 > 250 && g1 > 250 && b1 > 250, `5 Punkte daneben nicht weiss: ${[r1, g1, b1]}`);
      // Die Linie liegt in der Lupe 5 Punkte höher (y des PDF zeigt nach oben): mindestens 10 Pixel.
      const canvas = a.canvas();
      const perCss = canvas.width / 132;
      const magnified = Math.max(3 * a.viewer.getScale(), 2);
      const [r2, g2, b2] = canvas.getContext('2d').getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2 - 5 * magnified * perCss), 1, 1).data;
      assert(r2 > 240 && g2 < 40 && b2 < 40, `Linie nicht ${5 * magnified} Pixel höher: ${[r2, g2, b2]}`);
    });
  });
}

test('Lupe: Fadenkreuz, Zeichen beim Einrasten, weg nach hide, nie zwei', async () => {
  await withLoupe({ width: 1000, height: 800 }, async (a) => {
    assertEqual(a.loupes().length, 0);
    a.loupe.show('p1', [200, 100], [500, 400], { pointerType: 'mouse', snap: null });
    a.loupe.show('p1', [210, 100], [510, 400], { pointerType: 'mouse', snap: null });
    assertEqual(a.loupes().length, 1);
    const shown = (selector) => {
      const node = a.doc.querySelector(`.loupe ${selector}`);
      return Boolean(node) && a.win.getComputedStyle(node).display !== 'none';
    };
    assert(shown('.loupe-cross'), 'kein Fadenkreuz');
    assertEqual([shown('.loupe-end'), shown('.loupe-crossing')], [false, false]);
    a.loupe.show('p1', [300, 100], [510, 400], { pointerType: 'mouse', snap: 'end' });
    assertEqual([shown('.loupe-end'), shown('.loupe-crossing')], [true, false]);
    a.loupe.show('p1', [400, 300], [510, 400], { pointerType: 'mouse', snap: 'cross' });
    assertEqual([shown('.loupe-end'), shown('.loupe-crossing')], [false, true]);
    assertEqual(a.loupes().length, 1);
    // Sie fängt keine Zeiger ab und ist rund.
    const style = a.win.getComputedStyle(a.loupes()[0]);
    assertEqual(style.pointerEvents, 'none');
    assertEqual(style.position, 'fixed');
    assert(parseFloat(style.borderTopLeftRadius) >= 66 || style.borderTopLeftRadius === '50%', 'nicht rund');
    a.loupe.hide();
    assertEqual(a.loupes().length, 0);
    a.loupe.hide(); // zweimal schadet nicht
    // Rasch zeigen, verstecken, zeigen: genau eine, und sie wird wieder scharf.
    a.loupe.show('p1', [200, 100], a.client([200, 100]), { pointerType: 'mouse', snap: null });
    a.loupe.hide();
    a.loupe.show('p1', [200, 95], a.client([200, 95]), { pointerType: 'mouse', snap: null });
    a.loupe.show('p1', [200, 100], a.client([200, 100]), { pointerType: 'mouse', snap: null });
    assertEqual(a.loupes().length, 1);
    await a.sharp();
    const [r, g, b] = a.centre();
    assert(r > 240 && g < 40 && b < 40, `nach raschem Wechsel nicht die letzte Stelle: ${[r, g, b]}`);
    a.loupe.destroy();
    assertEqual(a.loupes().length, 0);
  });
});

// Schmale Fenster (kleines Telefon, geteilter Bildschirm): Am oberen Rand passt die
// Lupe auf keiner Seite mit vollem Abstand neben den Finger.
test('Lupe: auch im schmalen Fenster neben dem Finger, nie darunter, ganz im Fenster', () => {
  const SIZE = 132;
  const height = 568;
  for (const width of [300, 320, 340, 360, 375, 390]) {
    for (let x = 0; x <= width; x += 10) {
      for (let y = 0; y <= height; y += 10) {
        const [left, top] = loupePlace([x, y], 'touch', width, height);
        const where = `Breite ${width}, Finger ${x}/${y}: Lupe ${left}/${top}`;
        assert(left >= 0 && left + SIZE <= width && top >= 0 && top + SIZE <= height, `ragt aus dem Fenster – ${where}`);
        // Mindestens 8 px Luft zwischen Finger und Lupe.
        const covered = x > left - 8 && x < left + SIZE + 8 && y > top - 8 && y < top + SIZE + 8;
        assert(!covered, `unter dem Finger – ${where}`);
        assert(top <= Math.max(y, 8), `ganz unterhalb des Fingers, also unter der Hand – ${where}`);
      }
    }
  }
  // Auf der Seite mit mehr Platz, an den Rand geklemmt.
  assertEqual(loupePlace([150, 100], 'touch', 320, height)[0], 320 - 8 - SIZE);
  assertEqual(loupePlace([170, 100], 'touch', 320, height)[0], 8);
});
