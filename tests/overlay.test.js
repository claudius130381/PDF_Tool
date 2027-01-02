// Die Ebene für Elemente: in der echten App (Rahmen) und einzeln.
import { test, skip, assert, assertEqual, assertClose } from './runner.js';
import { openPdf, createViewer } from '../js/viewer.js';
import { createOverlay } from '../js/overlay.js';
import { createState, createStore } from '../js/model.js';
import { makeTransform } from '../js/coords.js';
import { svg } from '../js/svg.js';
import { todayString } from '../js/tools/text.js';
import { MSG } from '../js/messages.js';
import { makeTextPdf, makeRotatedPdf, makeScanPdf } from './fixtures.js';
import { annotsOf, renderPage } from './pdf-reader.js';
import { openInApp, pointer, until } from './app-driver.js';

// --- Bedienung der App ---

function driver(app, touch) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const hand = pointer(app, touch);
  const pageBox = (index = 0) => all('.page')[index].getBoundingClientRect();
  return {
    ...app, $, all, hand, pageBox,
    tool: (name) => $(`[data-tool="${name}"]`).click(),
    option: (key, label) => $(`.tool-options [data-option="${key}"][aria-label="${label}"]`).click(),
    // Punkt als Anteil der ersten Seite -> Fensterkoordinaten.
    at(fx, fy) { const box = pageBox(); return [box.left + fx * box.width, box.top + fy * box.height]; },
    elements: () => all('.overlay .element'),
    frame: () => $('.overlay .selection .frame')?.getBoundingClientRect() ?? null,
    knob(corner) {
      const box = $(`.overlay [data-corner="${corner}"] .knob`).getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    },
    key: (key, init = {}) => doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })),
    editor: () => $('textarea.text-editor'),
    type(value) { const field = $('textarea.text-editor'); field.value = value; field.dispatchEvent(new win.Event('input', { bubbles: true })); },
    undo: () => $('#undo').click(),
    redo: () => $('#redo').click(),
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
  };
}

const inApp = async (bytes, run, { touch, ...size } = {}) => {
  const app = await openInApp(bytes, size);
  try {
    await run(driver(app, touch));
  } finally {
    app.remove();
  }
};

const place = (a, fx, fy, value) => {
  a.tool('text');
  a.hand.tap(a.at(fx, fy));
  a.type(value);
  a.tool('hand');
};
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const boxOf = (el) => el.querySelector('.bounds').getBoundingClientRect();

test('Text setzen: Eingabefeld an der Stelle, Verlassen übernimmt, ein Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    const tap = a.at(0.3, 0.4);
    a.hand.tap(tap);
    const field = a.editor();
    assert(a.doc.activeElement === field, 'kein Fokus');
    assert(parseFloat(a.win.getComputedStyle(field).fontSize) >= 16, 'Schrift zu klein für Safari');
    const box = field.getBoundingClientRect();
    assertClose(box.left, tap[0], 2);
    assert(box.top < tap[1] && box.bottom > tap[1], 'nicht auf der Zeile');
    assertEqual(a.$('#undo').disabled, true); // noch kein Schritt
    a.type('Hallo\nWelt');
    field.blur();
    assertEqual([a.editor(), a.elements().length], [null, 1]);
    assertEqual([...a.elements()[0].querySelectorAll('text')].map((t) => t.textContent), ['Hallo', 'Welt']);
    a.undo();
    assertEqual([a.elements().length, a.$('#undo').disabled], [0, true]);
    a.redo();
    assertEqual(a.elements().length, 1);
  });
});

test('Leerer Text und Escape hinterlassen nichts, auch keinen Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.4));
    a.editor().blur();
    a.hand.tap(a.at(0.3, 0.4));
    a.type('  \n ');
    a.hand.tap(a.at(0.3, 0.6)); // beendet und beginnt neu
    a.editor().dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assertEqual([a.editor(), a.elements().length, a.$('#undo').disabled], [null, 0, true]);
  });
});

test('Doppeltipp bearbeitet; geleerter Text verschwindet', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'Hallo');
    const spot = () => middle(a.elements()[0].querySelector('text').getBoundingClientRect());
    a.hand.tap(spot()).tap(spot());
    assertEqual(a.editor().value, 'Hallo');
    assertEqual(a.elements()[0]?.getBoundingClientRect().width ?? 0, 0); // darunter nicht doppelt sichtbar
    a.type('Hallo Welt');
    a.hand.tap(a.at(0.8, 0.8));
    assertEqual(a.elements()[0].textContent, 'Hallo Welt');
    a.undo(); // die ganze Bearbeitung ist ein Schritt
    assertEqual(a.elements()[0].textContent, 'Hallo');
    a.hand.tap(spot()).tap(spot());
    a.type('');
    a.editor().blur();
    assertEqual(a.elements().length, 0);
    a.undo();
    assertEqual(a.elements()[0].textContent, 'Hallo');
  });
});

test('Im Textwerkzeug bearbeitet ein Tipp auf vorhandenen Text diesen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'Hallo');
    a.tool('text');
    a.hand.tap(middle(a.elements()[0].querySelector('text').getBoundingClientRect()));
    assertEqual(a.editor().value, 'Hallo');
  });
});

test('Optionen: Grösse, Farbe und Heute an der Schreibmarke', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    assertEqual(a.all('.tool-options [data-option="size"]').map((b) => b.textContent), ['8', '10', '12', '14', '18', '24']);
    assertEqual(a.all('.tool-options [data-option="color"]').map((b) => b.getAttribute('aria-label')), ['Schwarz', 'Blau', 'Rot']);
    const today = () => a.$('.tool-options [data-option="today"]');
    assertEqual(today().disabled, true);
    a.option('size', 'Grösse 24');
    a.hand.tap(a.at(0.3, 0.4));
    a.type('am  in Bern');
    a.editor().setSelectionRange(3, 3);
    // Ein Klick auf eine Option darf dem Feld den Fokus nicht nehmen.
    const press = new a.win.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    today().dispatchEvent(press);
    assertEqual(press.defaultPrevented, true);
    today().click();
    assertEqual(a.editor().value, `am ${todayString()} in Bern`);
    a.option('color', 'Rot');
    a.editor().blur();
    const text = a.elements()[0].querySelector('text');
    assertEqual(text.getAttribute('fill'), 'rgb(217 0 0)');
    assertClose(parseFloat(text.getAttribute('font-size')), 24 * a.pageBox().width / 595, 0.1);
  });
});

test('Auswählen, verschieben, rückgängig: ein Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'Hallo');
    assertEqual(a.frame(), null);
    const start = boxOf(a.elements()[0]);
    const grip = [start.left + 10, start.top + 8];
    a.hand.tap(grip);
    assert(a.frame().width >= start.width, 'kein Rahmen');
    a.hand.drag(grip, [grip[0] + 60, grip[1] + 90]);
    const moved = boxOf(a.elements()[0]);
    assertClose([moved.left - start.left, moved.top - start.top], [60, 90], 0.5);
    assert(a.frame() !== null, 'Auswahl verloren');
    a.undo();
    assertClose(boxOf(a.elements()[0]).left, start.left, 0.5);
    a.undo();
    assertEqual([a.elements().length, a.frame(), a.$('#undo').disabled], [0, null, true]);
  });
});

test('Ohne vorherige Auswahl ziehen geht auch; Zittern ist kein Ziehen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'Hallo');
    const start = boxOf(a.elements()[0]);
    const grip = [start.left + 10, start.top + 8];
    a.hand.drag(grip, [grip[0] + 2, grip[1]]);
    assertClose(boxOf(a.elements()[0]).left, start.left, 0.01);
    a.key('Escape');
    assertEqual(a.frame(), null);
    a.hand.drag(grip, [grip[0] + 50, grip[1]]);
    assertClose(boxOf(a.elements()[0]).left, start.left + 50, 0.5);
  });
});

test('Nicht ganz von der Seite zu schieben', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'Hallo');
    const start = boxOf(a.elements()[0]);
    a.hand.drag([start.left + 10, start.top + 8], [start.left - 5000, start.top + 8]);
    assertClose(middle(boxOf(a.elements()[0]))[0], a.pageBox().left, 1);
  });
});

test('Anfasser ändern die Textbreite, der Text bricht neu um', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'eins zwei drei vier');
    const start = boxOf(a.elements()[0]);
    a.hand.tap([start.left + 10, start.top + 8]);
    const from = a.knob('right bottom');
    a.hand.drag(from, [from[0] - (start.width - 80), from[1]]);
    const now = boxOf(a.elements()[0]);
    assertClose([now.left, now.width], [start.left, 80], 0.5);
    assert(a.elements()[0].querySelectorAll('text').length > 1, 'nicht umgebrochen');
    a.undo();
    assertClose(boxOf(a.elements()[0]).width, start.width, 0.5);
    assertEqual(a.elements()[0].querySelectorAll('text').length, 1);
  });
});

test('Häkchen und Kreuz: Tipp setzt, Ecke ändert die Grösse', async () => {
  await inApp(await makeScanPdf(), async (a) => {
    a.tool('mark');
    const spot = a.at(0.5, 0.3);
    a.hand.tap(spot);
    a.option('kind', 'Kreuz');
    a.hand.tap(a.at(0.7, 0.3));
    assertEqual(a.elements().map((el) => el.querySelectorAll('polyline').length), [1, 2]);
    assertClose(middle(boxOf(a.elements()[0])), spot, 1);
    a.tool('hand');
    a.hand.tap(middle(boxOf(a.elements()[0])));
    const start = boxOf(a.elements()[0]);
    const from = a.knob('right bottom');
    a.hand.drag(from, [from[0] + start.width, from[1] + start.width]);
    const now = boxOf(a.elements()[0]);
    assertClose([now.left, now.top, now.width, now.height], [start.left, start.top, start.width * 2, start.width * 2], 0.5);
  });
});

test('Löschen mit Taste und mit Knopf, je ein Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(0.5, 0.3));
    a.tool('hand');
    for (const remove of [() => a.key('Delete'), () => a.key('Backspace'), () => a.$('.delete-element').click()]) {
      a.hand.tap(a.at(0.5, 0.3));
      remove();
      assertEqual([a.elements().length, a.frame(), a.$('.delete-element')], [0, null, null]);
      a.undo();
      assertEqual(a.elements().length, 1);
    }
    a.hand.tap(a.at(0.5, 0.3));
    a.hand.tap(a.at(0.1, 0.9)); // neben das Element
    assertEqual(a.frame(), null);
    a.key('Delete');
    assertEqual(a.elements().length, 1);
  });
});

test('Zoom: Elemente, Rahmen und Eingabefeld wachsen mit', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.1, 'Hallo');
    const share = () => {
      const [page, box] = [a.pageBox(), boxOf(a.elements()[0])];
      return [(box.left - page.left) / page.width, (box.top - page.top) / page.height, box.width / page.width];
    };
    const before = share();
    const width = a.pageBox().width;
    a.hand.tap(middle(a.elements()[0].querySelector('text').getBoundingClientRect()));
    a.$('#zoom-in').click();
    assertClose(a.pageBox().width, width * 1.25, 1);
    assertClose(share(), before, 0.002);
    assertClose(a.frame().width, boxOf(a.elements()[0]).width + 8, 1);
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.2));
    const left = () => (a.editor().getBoundingClientRect().left - a.pageBox().left) / a.pageBox().width;
    const was = left();
    a.$('#zoom-out').dispatchEvent(new a.win.MouseEvent('click'));
    assertClose(left(), was, 0.002);
  });
});

test('Gedrehte Seite: am Bildschirm aufrecht und im PDF am selben Ort', async () => {
  await inApp(await makeRotatedPdf(), async (a) => {
    a.tool('text');
    a.option('size', 'Grösse 24');
    a.hand.tap(a.at(0.4, 0.2));
    a.type('Messingzug');
    a.tool('mark');
    a.hand.tap(a.at(0.2, 0.75));
    const page = a.pageBox();
    const shown = a.elements().map(boxOf).map((box) => [box.left - page.left, box.top - page.top, box.width, box.height]);
    const scale = page.width / 842;
    assert(shown[0][2] > shown[0][3], 'Text nicht waagrecht');

    for (const flatten of [false, true]) {
      const bytes = await a.save({ flatten });
      if (!flatten) assertEqual((await annotsOf(bytes, 0)).map((x) => x.subtype), ['FreeText', 'Ink']);
      const view = await renderPage(bytes, 0);
      const transform = makeTransform({ box: [10, 20, 605, 862], rotation: 90, scale });
      for (const [left, top, width, height] of shown) {
        const [p, q] = [transform.toPdf([left, top]), transform.toPdf([left + width, top + height])];
        const rect = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
        const ink = view.box(rect);
        assert(ink.width > 5 && ink.height > 5, JSON.stringify(ink));
        assert(ink.left * scale >= left - 1 && ink.top * scale >= top - 1, 'versetzt');
      }
    }
  });
});

test('Warnung zu Sonderzeichen erscheint nach dem Speichern', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.4, 'ok ✓');
    await a.save();
    assertEqual(a.$('#message-text').textContent, MSG.CHAR_REPLACED);
  });
});

test('Offene Eingabe wird beim Speichern und beim Werkzeugwechsel übernommen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.4));
    a.type('offen');
    const bytes = await a.save();
    assertEqual((await annotsOf(bytes, 0)).map((x) => x.contentsObj.str), ['offen']);
    a.hand.tap(a.at(0.3, 0.6));
    a.type('zwei');
    a.tool('mark');
    assertEqual([a.editor(), a.elements().length], [null, 2]);
  });
});

test('Schliessen mit offener Eingabe warnt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.4));
    a.type('offen');
    const event = new a.win.Event('beforeunload', { cancelable: true });
    a.win.dispatchEvent(event);
    assertEqual([event.defaultPrevented, a.elements().length], [true, 1]);
    a.undo();
  });
});

// --- Touch ---

const touchEvent = (a, type, target, count) => {
  if (!a.win.Touch) skip('kein Touch-Ereignis in diesem Browser');
  const touches = Array.from({ length: count }, (_, i) => new a.win.Touch({ identifier: i, target, clientX: i * 50, clientY: 100 }));
  const event = new a.win.TouchEvent(type, { bubbles: true, cancelable: true, touches, changedTouches: touches });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};

test('Touch: Scrollen bleibt möglich, ausser auf einem Element', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(0.5, 0.3));
    a.tool('hand');
    const css = (el) => a.win.getComputedStyle(el).touchAction;
    const empty = a.doc.elementFromPoint(...a.at(0.5, 0.6));
    assert(!empty.closest('.overlay'), 'die Ebene fängt die Seite ab');
    a.hand.down(a.at(0.5, 0.6));
    assertEqual(touchEvent(a, 'touchstart', empty, 1), false);
    a.hand.up(a.at(0.5, 0.6));

    const mark = a.doc.elementFromPoint(...a.at(0.5, 0.3));
    assertEqual(css(mark.closest('.element')), 'none');
    a.hand.down(a.at(0.5, 0.3));
    assertEqual(touchEvent(a, 'touchstart', mark, 1), true);
    a.hand.up(a.at(0.5, 0.3));

    // Nur beim Zeichnen ist die ganze Seite gesperrt.
    const layer = a.$('.overlay');
    for (const [mode, action] of [['', 'auto'], ['tap', 'auto'], ['draw', 'none']]) {
      layer.dataset.mode = mode;
      assertEqual(css(layer), action, mode);
    }
  }, { width: 390, height: 844, touch: { pointerType: 'touch' } });
});

test('Touch: zweiter Finger bricht das Ziehen ab, der Zoom übernimmt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(0.5, 0.3));
    a.tool('hand');
    const start = boxOf(a.elements()[0]);
    const from = a.at(0.5, 0.3);
    a.hand.down(from).move([from[0] + 50, from[1]]);
    assert(a.elements()[0].querySelector('polyline').getBoundingClientRect().left - start.left > 40, 'folgt dem Finger nicht');
    pointer(a, { pointerType: 'touch', pointerId: 2, isPrimary: false }).down([from[0] + 90, from[1] + 90]);
    a.hand.move([from[0] + 80, from[1]]).up([from[0] + 80, from[1]]);
    assertClose(boxOf(a.elements()[0]).left, start.left, 0.01);
    a.undo();
    assertEqual(a.elements().length, 0); // es gab keinen weiteren Schritt
  }, { width: 390, height: 844, touch: { pointerType: 'touch' } });
});

test('390 px: Anfasser, Papierkorb und Optionen mindestens 44 px', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(0.5, 0.3));
    a.tool('hand');
    a.hand.tap(a.at(0.5, 0.3));
    const targets = [...a.all('.overlay [data-corner] .grip'), a.$('.overlay .selection .frame'), a.$('.delete-element')];
    assertEqual(targets.length, 6);
    for (const el of targets) {
      const { width, height } = el.getBoundingClientRect();
      assert(width >= 43.9 && height >= 43.9, `${el.getAttribute('class')}: ${width}×${height}`);
    }
    a.tool('text');
    for (const el of a.all('.tool-options button')) {
      const { width, height } = el.getBoundingClientRect();
      assert(width >= 44 && height >= 44, `${el.textContent}: ${width}×${height}`);
    }
    assert(a.doc.documentElement.scrollWidth <= 390, 'zu breit');
  }, { width: 390, height: 844, touch: { pointerType: 'touch' } });
});

const phone = { width: 390, height: 844, touch: { pointerType: 'touch' } };
const textBox = (a, i) => a.elements()[i].querySelector('text').getBoundingClientRect();
const below = ([x, y], dy) => [x, y + dy];

test('390 px: nicht ausgewählter Text und Häkchen sind auch 18 px daneben zu treffen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.3, 'Hallo');
    a.tool('mark');
    a.hand.tap(a.at(0.5, 0.6));
    a.tool('hand');
    // Abwechselnd, sonst wäre der zweite Tipp ein Doppeltipp.
    for (const dy of [-18, 18]) {
      for (const [i, box] of [[0, textBox(a, 0)], [1, boxOf(a.elements()[1])]]) {
        a.hand.tap(below(middle(box), dy));
        assert(a.frame(), `Element ${i} bei ${dy} px verfehlt`);
        a.key('Escape');
      }
    }
    // Die Fläche folgt dem Geschriebenen, nicht der leeren Breite des Rahmens.
    const frame = boxOf(a.elements()[0]);
    a.hand.tap([frame.right - 5, frame.top + 5]);
    assertEqual(a.frame(), null);
    // Doppeltipp knapp daneben bearbeitet.
    const near = below(middle(textBox(a, 0)), 18);
    a.hand.tap(near).tap(near);
    assertEqual(a.editor()?.value, 'Hallo');
  }, phone);
});

test('390 px: überlappen sich die Trefferflächen, gewinnt das nähere Element', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('mark');
    const upper = a.at(0.5, 0.3);
    a.hand.tap(upper).tap(below(upper, 24)); // das untere liegt zuoberst
    a.tool('hand');
    for (const [dy, index] of [[9, 0], [15, 1], [-15, 0]]) {
      a.hand.tap(below(upper, dy));
      const centre = middle(a.frame());
      assertClose(centre[1], upper[1] + 24 * index, 1);
      a.key('Escape');
    }
  }, phone);
});

test('390 px: das Textwerkzeug setzt auch knapp unter vorhandenem Text neuen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    place(a, 0.3, 0.3, 'Hallo');
    a.tool('text');
    a.hand.tap(below(middle(textBox(a, 0)), 18));
    assertEqual(a.editor()?.value, '');
  }, phone);
});

for (const touch of [undefined, { pointerType: 'touch' }]) {
  const kind = touch?.pointerType ?? 'mouse';
  test(`Tipp auf ein anderes Element während der Bearbeitung zählt (${kind})`, async () => {
    await inApp(await makeTextPdf(1), async (a) => {
      place(a, 0.3, 0.1, 'Hallo');
      a.tool('text');
      a.hand.tap(a.at(0.3, 0.3));
      a.type('zwei');
      a.hand.tap(middle(textBox(a, 0)));
      assertEqual([a.editor()?.value, a.elements().length], ['Hallo', 1]);
      a.editor().blur();
      assertEqual(a.elements().map((el) => el.textContent), ['Hallo', 'zwei']); // Reihenfolge bleibt

      // Werkzeug Hand: nach dem Doppeltipp auf den einen gleich den anderen ziehen.
      a.tool('hand');
      const second = middle(textBox(a, 1));
      a.hand.tap(second).tap(second);
      assertEqual(a.editor().value, 'zwei');
      a.type('drei');
      const target = a.elements()[0];
      const from = middle(textBox(a, 0));
      const before = boxOf(target);
      a.hand.down(from);
      assert(target.isConnected, 'berührtes Element wurde ersetzt');
      a.hand.move([from[0] + 30, from[1]]).move([from[0] + 60, from[1]]).up([from[0] + 60, from[1]]);
      assertEqual(a.elements().map((el) => el.textContent), ['Hallo', 'drei']);
      assertClose(boxOf(a.elements()[0]).left - before.left, 60, 0.5);
      assert(a.frame(), 'nicht ausgewählt');
    }, { touch });
  });
}

test('390 px: die Leiste bleibt über der Bildschirmtastatur', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    a.tool('text');
    a.hand.tap(a.at(0.3, 0.3));
    Object.defineProperty(a.win.visualViewport, 'height', { value: 500, configurable: true });
    a.win.visualViewport.dispatchEvent(new a.win.Event('resize'));
    assertClose(a.$('#tools').getBoundingClientRect().bottom, 500, 1);
    delete a.win.visualViewport.height;
    a.win.visualViewport.dispatchEvent(new a.win.Event('resize'));
    assertClose(a.$('#tools').getBoundingClientRect().bottom, 844, 1);
  }, { width: 390, height: 844, touch: { pointerType: 'touch' } });
});

// --- Schnittstelle für spätere Werkzeuge ---

async function withOverlay(run) {
  const bytes = await makeTextPdf(2);
  const opened = await openPdf(bytes);
  const store = createStore(createState(bytes, 'a.pdf', 2));
  const container = document.createElement('div');
  container.style.cssText = 'width:616px;height:500px;overflow:auto;position:fixed;left:0;top:0;z-index:1';
  document.body.append(container);
  const viewer = createViewer(container, store, () => opened);
  let tool = 'hand';
  const overlay = createOverlay(viewer, store, { getTool: () => tool });
  const use = (name) => { tool = name; overlay.toolChanged(); };
  const drawBox = (el, transform) => {
    const { left, top, width, height } = transform.rectToScreen(el.rect);
    return svg('rect', { x: left, y: top, width, height, fill: 'red' });
  };
  try {
    await run({ store, viewer, overlay, use, drawBox, container, hand: pointer({ win: window, doc: document }) });
  } finally {
    overlay.destroy();
    viewer.destroy();
    container.remove();
    await opened.pdf.destroy();
  }
}

test('registerTool: onDown/onMove/onUp mit PDF-Koordinaten, Abbruch bei pointercancel', async () => {
  await withOverlay(async ({ viewer, overlay, use, hand }) => {
    const calls = [];
    const log = (name) => (pt, pageId) => calls.push([name, ...(pt ?? []).map(Math.round), ...(typeof pageId === 'string' ? [pageId] : [])]);
    overlay.registerTool('test', { onDown: log('down'), onMove: log('move'), onUp: log('up'), onCancel: log('cancel'), cursor: 'crosshair' });
    use('test');
    const page = viewer.pageElement('p1').getBoundingClientRect();
    const layer = viewer.pageElement('p1').querySelector('svg.overlay');
    assertEqual([layer.dataset.mode, layer.style.cursor], ['draw', 'crosshair']);
    const at = (pt) => { const [x, y] = viewer.transformFor('p1').toScreen(pt); return [page.left + x, page.top + y]; };
    hand.down(at([100, 700])).move(at([150, 650])).up(at([200, 600]));
    assertEqual(calls, [['down', 100, 700, 'p1'], ['move', 150, 650], ['up', 200, 600]]);
    hand.down(at([100, 700])).cancel(at([100, 700]));
    assertEqual(calls.at(-1), ['cancel']);
    use('hand');
    hand.tap(at([100, 700]));
    assertEqual(calls.length, 5);
  });
});

test('registerDrawer, select und Seitenwechsel im Modell', async () => {
  await withOverlay(async ({ store, viewer, overlay, drawBox }) => {
    overlay.registerDrawer('box', drawBox);
    store.dispatch({ type: 'addElement', element: { id: 'b', pageId: 'p1', type: 'box', rect: [100, 700, 200, 750] } });
    store.dispatch({ type: 'addElement', element: { id: 'u', pageId: 'p1', type: 'unbekannt' } });
    const shown = (pageId) => viewer.pageElement(pageId).querySelectorAll('.overlay .element').length;
    assertEqual([shown('p1'), shown('p2')], [1, 0]);
    overlay.select('b');
    assertEqual(overlay.selectedId(), 'b');
    store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
    const box = viewer.pageElement('p1').querySelector('.overlay rect').getBBox();
    assert(box.height > box.width, 'nach dem Drehen nicht neu gezeichnet');
    store.dispatch({ type: 'removePage', pageId: 'p1' });
    assertEqual(overlay.selectedId(), null);
    store.undo();
    assertEqual(shown('p1'), 1);
    overlay.select('gibt-es-nicht');
    assertEqual(overlay.selectedId(), null);
  });
});

test('registerDrawer: ohne Grössenänderung keine Anfasser; Später-Anmelden zeichnet nach', async () => {
  await withOverlay(async ({ store, viewer, overlay, drawBox }) => {
    store.dispatch({ type: 'addElement', element: { id: 'b', pageId: 'p1', type: 'box', rect: [100, 700, 120, 720] } });
    overlay.registerDrawer('box', drawBox, { resizable: false });
    overlay.select('b');
    const layer = viewer.pageElement('p1').querySelector('.overlay');
    assertEqual([layer.querySelectorAll('.element').length, layer.querySelectorAll('.frame').length, layer.querySelectorAll('[data-corner]').length], [1, 1, 0]);
  });
});
