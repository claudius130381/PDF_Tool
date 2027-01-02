// Leuchtstift, Unterstreichen, Durchstreichen in der echten App (Rahmen).
import { test, skip, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeTextPdf, makeScanPdf, makeRotatedPdf } from './fixtures.js';
import { annotsOf } from './pdf-reader.js';
import { makeTransform } from '../js/coords.js';
import { PDFDocument, StandardFonts } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { layoutText } from '../js/export/pdfops.js';

const A4 = { box: [0, 0, 595, 842], rotation: 0 };
const width = (text) => layoutText(text, 12, 1000)[0].width;

function driver(app, { pointerType = 'mouse', page: info = A4 } = {}) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const pageBox = () => $('.page').getBoundingClientRect();
  const a = {
    ...app, $, all,
    hand: pointer(app, { pointerType }),
    // PDF-Punkt -> Fensterkoordinaten.
    at(x, y) {
      const box = pageBox();
      const sideways = info.rotation % 180 !== 0;
      const size = sideways ? info.box[3] - info.box[1] : info.box[2] - info.box[0];
      const [sx, sy] = makeTransform({ ...info, scale: box.width / size }).toScreen([x, y]);
      return [box.left + sx, box.top + sy];
    },
    tool: (name) => $(`[data-tool="${name}"]`).click(),
    option: (label) => $(`.tool-options [aria-label="${label}"]`).click(),
    elements: () => all('.overlay .element'),
    preview: () => $('.overlay .markup-preview'),
    async mark(from, to, count = a.elements().length + 1) {
      a.hand.drag(a.at(...from), a.at(...to));
      await until(() => a.elements().length === count, `${count} Markierungen`, 5000);
    },
    async save({ flatten = false } = {}) {
      let saved = null;
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) });
      $('#save').click();
      if (flatten) $('#flatten').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      return new Uint8Array(saved);
    },
    quads: async () => (await annotsOf(await a.save(), 0)).map((annot) => {
      const values = [...annot.quadPoints];
      return Array.from({ length: values.length / 8 }, (_, i) => values.slice(i * 8, i * 8 + 8));
    }),
  };
  return a;
}

async function inApp(bytes, body, { width: w = 1000, height = 1700, ...options } = {}) {
  const app = await openInApp(bytes, { width: w, height });
  try {
    await body(driver(app, options));
  } finally {
    app.remove();
  }
}

// Das erste Quad umschliesst auf Zeile 1 (Grundlinie 770) den Bereich x0..x1.
function assertOnLine(quad, x0, x1, base = 770) {
  assertClose([quad[0], quad[2], quad[4], quad[6]], [x0, x1, x0, x1], 1.5);
  assert(quad[1] > base + 7 && quad[1] < base + 13, `oben ${quad[1]}`);
  assert(quad[5] > base - 5 && quad[5] < base, `unten ${quad[5]}`);
}

test('Über ein Wort ziehen markiert den Text: Vorschau, ein Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('highlight');
    a.hand.down(a.at(73, 774)).move(a.at(72 + width('Seite'), 774));
    await until(() => a.preview()?.querySelector('polygon'), 'Vorschau', 5000);
    assertEqual(a.elements().length, 0);
    a.hand.up(a.at(72 + width('Seite'), 774));
    await until(() => a.elements().length === 1, 'markiert', 5000);
    assertEqual([a.preview(), a.$('#undo').disabled], [null, false]);
    const polygon = a.elements()[0].querySelector('polygon');
    assertEqual(polygon.style.mixBlendMode, 'multiply');
    assert(Number(polygon.getAttribute('fill-opacity')) < 1, 'deckend');
    const [[quad]] = await a.quads();
    assertOnLine(quad, 72, 72 + width('Seite'));
    a.$('#undo').click();
    assertEqual([a.elements().length, a.$('#undo').disabled], [0, true]);
  });
});

test('Über mehrere Zeilen: ein Element, ein Quad je Zeile', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('highlight');
    await a.mark([72 + width('Seite '), 774], [72 + width('Seite'), 738]);
    const annots = await a.quads();
    assertEqual([annots.length, annots[0].length], [1, 3]);
    const [first, second, third] = annots[0];
    const full = 72 + width('Seite 1 Zeile 1');
    assertOnLine(first, 72 + width('Seite '), full);
    assertOnLine(second, 72, full, 752);
    assertOnLine(third, 72, 72 + width('Seite'), 734);
  });
});

test('Farben: vier für den Leuchtstift, Rot oder Schwarz für die Linien; je Werkzeug gemerkt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    const labels = () => a.all('.tool-options button').map((b) => b.getAttribute('aria-label'));
    a.tool('highlight');
    assertEqual(labels(), ['Gelb', 'Grün', 'Rosa', 'Blau']);
    a.option('Grün');
    await a.mark([73, 774], [150, 774]);
    a.tool('underline');
    assertEqual(labels(), ['Rot', 'Schwarz']);
    await a.mark([73, 756], [150, 756]);
    a.tool('strike');
    a.option('Schwarz');
    await a.mark([73, 738], [150, 738]);
    a.tool('highlight');
    assertEqual(a.$('.tool-options [aria-label="Grün"]').getAttribute('aria-pressed'), 'true');
    const annots = await annotsOf(await a.save(), 0);
    assertEqual(annots.map((x) => [x.subtype, ...x.color]), [
      ['Highlight', 140, 230, 115], ['Underline', 217, 0, 0], ['StrikeOut', 0, 0, 0],
    ]);
  });
});

test('Scan ohne Text: Balken vom Start zum Ende, 14 pt hoch; Linien an der Ziehstrecke', async () => {
  await inApp(await makeScanPdf(), async (a) => {
    a.tool('highlight');
    await a.mark([100, 600], [300, 590]);
    a.tool('underline');
    await a.mark([100, 500], [300, 500]);
    a.tool('strike');
    await a.mark([300, 400], [100, 400]); // rückwärts
    const [[band], [under], [strike]] = await a.quads();
    // pdf.js liefert je Quad nur den achsenparallelen Umriss.
    assertClose([band[0], band[2]], [100, 300], 1.5);
    assertClose([band[1], band[5]], [607, 583], 1.5);
    assertClose(under, [100, 514, 300, 514, 100, 500, 300, 500], 1);
    assertClose(strike, [100, 407, 300, 407, 100, 393, 300, 393], 1);
  });
});

test('Antippen markiert nichts; auf einer Markierung wählt es sie, Löschen entfernt sie', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('highlight');
    a.hand.tap(a.at(100, 774)).tap(a.at(300, 400));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEqual([a.elements().length, a.$('#undo').disabled], [0, true]);
    await a.mark([73, 774], [150, 774]);
    a.hand.tap(a.at(100, 774));
    assert(a.$('.overlay .selection'), 'nicht gewählt');
    assertEqual(a.all('.overlay [data-corner]').length, 0);
    a.$('.delete-element').click();
    assertEqual(a.elements().length, 0);
    a.$('#undo').click();
    a.tool('hand');
    a.hand.tap(a.at(100, 774));
    assert(a.$('.overlay .selection'), 'mit der Hand nicht gewählt');
  });
});

test('Markierungen lassen sich nicht verschieben: Ziehen im Auswahlrahmen markiert neu', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    const shape = () => a.elements()[0].querySelector('polygon').getAttribute('points');
    for (const [tool, y] of [['highlight', 774], ['underline', 756], ['strike', 738]]) {
      a.tool(tool);
      await a.mark([73, y], [110, y]);
    }
    a.tool('highlight');
    a.hand.tap(a.at(90, 774));
    assert(a.$('.overlay .selection'), 'nicht gewählt');
    const before = shape();
    await a.mark([90, 774], [150, 774]);
    assertEqual([shape(), a.$('.overlay .selection')], [before, null]);

    // Mit der Hand: weder am Element noch am Rahmen ziehbar, aber wählbar und löschbar.
    a.tool('hand');
    const lines = () => a.elements().map((el) => el.outerHTML).join();
    const drawn = lines();
    a.hand.drag(a.at(90, 756), a.at(200, 600));
    assert(a.$('.overlay .selection'), 'nicht gewählt');
    a.hand.drag(a.at(90, 756), a.at(200, 600));
    assertEqual([lines(), a.$('.overlay .selection').getAttribute('transform')], [drawn, null]);
    a.$('.delete-element').click();
    assertEqual(a.elements().length, 3);
  });
});

test('Zwei Spalten mit schmalem Steg: links ziehen markiert nur links', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  const line = 'nnnnnnnnnnnnnnnnnnnn'; // 111,2 pt bei 10 pt
  for (const x of [72, 72 + font.widthOfTextAtSize(line, 10) + 12]) {
    for (let i = 0; i < 4; i += 1) page.drawText(line, { x, y: 770 - i * 12, size: 10, font });
  }
  await inApp(await doc.save(), async (a) => {
    a.tool('highlight');
    await a.mark([100, 773], [150, 749]);
    const [[...quads]] = await a.quads();
    assertEqual(quads.length, 3);
    assert(quads.every((quad) => quad[2] < 185), JSON.stringify(quads.map((quad) => quad[2])));
  });
});

test('Finger: Ziehen markiert, die Seite scrollt nicht; zweiter Finger bricht ab und zoomt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    const { doc, win } = a;
    a.tool('highlight');
    const layer = a.$('svg.overlay');
    assertEqual(win.getComputedStyle(layer).touchAction, 'none');
    if (!win.Touch) skip('kein Touch-Ereignis in diesem Browser');
    const touch = (id, [x, y]) => new win.Touch({ identifier: id, target: layer, clientX: x, clientY: y });
    const touches = (type, list) => {
      const event = new win.TouchEvent(type, { bubbles: true, cancelable: true, touches: list, changedTouches: list });
      layer.dispatchEvent(event);
      return event;
    };
    a.hand.down(a.at(73, 774));
    assert(touches('touchstart', [touch(1, a.at(73, 774))]).defaultPrevented, 'touchstart nicht verhindert');
    a.hand.move(a.at(150, 774)).up(a.at(150, 774));
    touches('touchend', []);
    await until(() => a.elements().length === 1, 'markiert', 5000);

    const zoom = a.$('#zoom-level').textContent;
    const second = pointer(a, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    a.hand.down(a.at(73, 738)).move(a.at(150, 738));
    second.down(a.at(300, 600));
    assertEqual(a.preview(), null);
    touches('touchstart', [touch(1, a.at(150, 738)), touch(2, a.at(300, 600))]);
    touches('touchmove', [touch(1, a.at(100, 760)), touch(2, a.at(400, 500))]);
    touches('touchend', []);
    second.up(a.at(400, 500));
    a.hand.up(a.at(150, 738));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEqual(a.elements().length, 1);
    assert(doc.querySelector('#zoom-level').textContent !== zoom, 'nicht gezoomt');
  }, { width: 390, height: 844, pointerType: 'touch' });
});

test('Gedrehte Seite mit gedrehtem Text: die Quads folgen der Schrift', async () => {
  const page = { box: [10, 20, 605, 862], rotation: 90 };
  await inApp(await makeRotatedPdf(), async (a) => {
    a.tool('underline');
    // „Gedrehte Seite“ läuft ab (300, 340) im Benutzerraum nach oben.
    await a.mark([292, 342], [292, 420]);
    const [[quad]] = await a.quads();
    const [x0, y1, x1] = [quad[0], quad[1], quad[2]];
    const y0 = quad[5];
    assert(y1 - y0 > 60 && x1 - x0 < 30, `nicht senkrecht: ${quad}`);
    assertClose(y0, 340, 3);
    assert(x0 < 300 && x1 > 295, `${x0}..${x1}`);
    // Die Unterstreichung liegt rechts der Grundlinie (unter der Schrift) und
    // erscheint am Bildschirm waagrecht.
    const line = a.elements()[0].querySelector('line');
    assertClose(Number(line.getAttribute('y1')), Number(line.getAttribute('y2')), 0.5);
    assert(Math.abs(line.getAttribute('x2') - line.getAttribute('x1')) > 60, 'zu kurz');
  }, { page });
});

test('Finger mit der Hand: auf einer Markierung scrollt die Seite; Antippen wählt sie', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    const { win } = a;
    a.tool('highlight');
    await a.mark([73, 774], [150, 774]);
    a.tool('hand');
    const target = a.elements()[0];
    assertEqual(win.getComputedStyle(target).touchAction, 'pan-x pan-y');
    if (!win.Touch) skip('kein Touch-Ereignis in diesem Browser');
    const touch = (type, at) => {
      const list = [new win.Touch({ identifier: 1, target, clientX: at[0], clientY: at[1] })];
      const event = new win.TouchEvent(type, { bubbles: true, cancelable: true, touches: list, changedTouches: list });
      target.dispatchEvent(event);
      return event;
    };
    // Wischen: der Browser darf scrollen und bricht die Zeigerereignisse ab.
    a.hand.down(a.at(90, 774));
    assertEqual(touch('touchstart', a.at(90, 774)).defaultPrevented, false);
    assertEqual(a.$('.overlay .selection'), null);
    a.hand.move(a.at(90, 700)).cancel(a.at(90, 700));
    assertEqual(a.$('.overlay .selection'), null);
    a.hand.tap(a.at(90, 774));
    assert(a.$('.overlay .selection'), 'Antippen wählt nicht');
    assert(a.$('.delete-element'), 'kein Papierkorb');
  }, { width: 390, height: 844, pointerType: 'touch' });
});
