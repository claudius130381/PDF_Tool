// Zeichenwerkzeuge in der echten App (Rahmen).
import { test, skip, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFormPdf } from './fixtures.js';
import { driver, inApp, savedAnnots } from './shapes-driver.js';
import { renderPage } from './pdf-reader.js';

const PHONE = { width: 390, height: 844, pointerType: 'touch' };

test('Jedes Werkzeug zieht seine Form auf, ein Rückgängig-Schritt je Form', async () => {
  await inApp(async (a) => {
    const drawn = [['line', 750], ['arrow', 650], ['rect', 550], ['ellipse', 400]];
    for (const [tool, y] of drawn) {
      a.tool(tool);
      a.draw([100, y], [300, y - 60]);
    }
    a.tool('ink');
    a.hand.down(a.at(100, 200)).move(a.at(150, 240)).move(a.at(200, 200)).move(a.at(250, 240)).up(a.at(250, 240));
    assertEqual(a.elements().length, 5);
    assertEqual(a.$('[data-tool="ink"]').getAttribute('aria-pressed'), 'true');
    const [line, arrow, rect, ellipse, ink] = await a.annots();
    assertEqual([line, arrow, rect, ellipse, ink].map((x) => x.Subtype), ['Line', 'Line', 'Square', 'Circle', 'Ink']);
    assertClose(line.L, [100, 750, 300, 690], 1);
    assertEqual([line.LE, arrow.LE], [undefined, ['None', 'OpenArrow']]);
    assertClose(arrow.L, [100, 650, 300, 590], 1);
    assertClose(rect.Rect, [99, 489, 301, 551], 1);
    assertClose(ellipse.Rect, [99, 339, 301, 401], 1);
    const points = ink.InkList[0];
    assertClose([points[0], points[1], points.at(-2), points.at(-1)], [100, 200, 250, 240], 1);
    assertEqual([line.C, line.width], [[0, 0, 0], 2]);
    for (let left = 4; left >= 0; left -= 1) {
      a.undo();
      assertEqual(a.elements().length, left);
    }
    assertEqual(a.canUndo(), false);
  });
});

test('Freihand: nach dem Vereinfachen bleiben lange Geraden gerade und Ecken eckig', async () => {
  await inApp(async (a) => {
    a.tool('ink');
    a.hand.down(a.at(100, 600));
    for (let x = 110; x <= 300; x += 10) a.hand.move(a.at(x, 600));
    for (let y = 590; y >= 400; y -= 10) a.hand.move(a.at(300, y));
    a.hand.up(a.at(300, 400));
    const bytes = await a.save();
    const points = (await savedAnnots(bytes))[0].InkList[0];
    assert(points.length <= 14, `nicht vereinfacht: ${points.length / 2} Punkte`);
    const page = await renderPage(bytes, 0);
    const near = (x, y) => page.ink([x - 2, y - 2, x + 2, y + 2]) > 0;
    // Ohne Stützpunkte liefe der Bogen weit innen an der Ecke vorbei.
    assert(near(200, 600) && near(280, 600) && near(300, 580) && near(300, 500), 'Gerade verbogen');
  });
});

test('Vorschau beim Ziehen; Antippen ohne Ziehen erzeugt nichts', async () => {
  await inApp(async (a) => {
    for (const tool of ['line', 'arrow', 'rect', 'ellipse', 'ink']) {
      a.tool(tool);
      a.hand.tap(a.at(100, 700));
      a.hand.drag(a.at(100, 700), a.at(101, 700));
    }
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
    a.tool('rect');
    a.hand.down(a.at(100, 700)).move(a.at(300, 600));
    assert(a.$('.overlay .shape-preview rect'), 'keine Vorschau');
    assertEqual(a.elements().length, 0);
    a.hand.up(a.at(300, 600));
    assertEqual([a.$('.overlay .shape-preview'), a.elements().length], [null, 1]);
    // Zurück an den Anfang gezogen: auch nichts.
    a.hand.down(a.at(100, 300)).move(a.at(200, 200)).move(a.at(100, 300)).up(a.at(100, 300));
    assertEqual(a.elements().length, 1);
  });
});

test('Optionen: vier Farben, 1/2/4 pt, je Werkzeug gemerkt', async () => {
  await inApp(async (a) => {
    const labels = () => a.all('.tool-options button').map((b) => b.getAttribute('aria-label'));
    const pressed = () => a.all('.tool-options [aria-pressed="true"]').map((b) => b.getAttribute('aria-label'));
    a.tool('rect');
    assertEqual(labels(), ['Schwarz', 'Rot', 'Blau', 'Grün', 'Stärke 1 pt', 'Stärke 2 pt', 'Stärke 4 pt']);
    assertEqual(pressed(), ['Schwarz', 'Stärke 2 pt']);
    a.option('Rot');
    a.option('Stärke 4 pt');
    a.draw([100, 700], [200, 600]);
    a.tool('line');
    assertEqual(pressed(), ['Schwarz', 'Stärke 2 pt']);
    a.option('Grün');
    a.option('Stärke 1 pt');
    a.draw([100, 500], [200, 400]);
    a.tool('rect');
    assertEqual(pressed(), ['Rot', 'Stärke 4 pt']);
    const annots = await a.annots();
    assertEqual(annots.map((x) => [x.C, x.width]), [[[0.85, 0, 0], 4], [[0, 0.5, 0.2], 1]]);
  });
});

test('Umschalt: Linie in 45°-Schritten, Rechteck und Oval gleichseitig', async () => {
  await inApp(async (a) => {
    a.tool('line');
    a.draw([100, 700], [300, 690], { shiftKey: true });
    a.draw([100, 600], [200, 510], { shiftKey: true });
    a.tool('rect');
    a.draw([100, 400], [250, 340], { shiftKey: true });
    a.tool('ellipse');
    a.draw([300, 200], [260, 90], { shiftKey: true });
    const [flat, slanted, square, circle] = await a.annots();
    assertClose(flat.L, [100, 700, 300.2, 700], 1);
    const [x1, y1, x2, y2] = slanted.L;
    assertClose(x2 - x1, y1 - y2, 0.01);
    assertClose(square.Rect, [99, 249, 251, 401], 1);
    assertClose(circle.Rect, [189, 89, 301, 201], 1);
  });
});

test('Gedrehte Seite: die Formen landen, wo sie am Bildschirm liegen', async () => {
  await inApp(async (a) => {
    a.tool('arrow');
    a.draw([100, 300], [200, 500]);
    const [arrow] = await a.annots();
    assertClose(arrow.L, [100, 300, 200, 500], 1);
    const [x, y] = a.at(200, 500);
    const head = a.elements()[0].querySelector('.bounds').getBoundingClientRect();
    assert(Math.abs(head.right - x) < 1.5 || Math.abs(head.left - x) < 1.5, `${head.left}..${head.right}, ${x}`);
    assert(Math.abs(head.top - y) < 1.5 || Math.abs(head.bottom - y) < 1.5, `${head.top}..${head.bottom}, ${y}`);
  }, { rotation: 90 });
});

test('Finger: Zeichnen ohne Scrollen; ein zweiter Finger bricht ab und zoomt', async () => {
  await inApp(async (a) => {
    const { win } = a;
    a.tool('ink');
    const layer = a.$('svg.overlay');
    assertEqual(win.getComputedStyle(layer).touchAction, 'none');
    if (!win.Touch) skip('kein Touch-Ereignis in diesem Browser');
    const touch = (id, [x, y]) => new win.Touch({ identifier: id, target: layer, clientX: x, clientY: y });
    const touches = (type, list) => {
      const event = new win.TouchEvent(type, { bubbles: true, cancelable: true, touches: list, changedTouches: list });
      layer.dispatchEvent(event);
      return event;
    };
    a.hand.down(a.at(100, 700));
    assert(touches('touchstart', [touch(1, a.at(100, 700))]).defaultPrevented, 'touchstart nicht verhindert');
    a.hand.move(a.at(200, 600)).up(a.at(200, 600));
    touches('touchend', []);
    assertEqual(a.elements().length, 1);

    const zoom = a.$('#zoom-level').textContent;
    const second = pointer(a, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    a.hand.down(a.at(100, 400)).move(a.at(200, 300));
    assert(a.$('.overlay .shape-preview'), 'keine Vorschau');
    second.down(a.at(300, 200));
    assertEqual(a.$('.overlay .shape-preview'), null);
    touches('touchstart', [touch(1, a.at(200, 300)), touch(2, a.at(300, 200))]);
    touches('touchmove', [touch(1, a.at(150, 350)), touch(2, a.at(400, 100))]);
    touches('touchend', []);
    second.up(a.at(400, 100));
    a.hand.up(a.at(200, 300));
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEqual(a.elements().length, 1);
    assert(a.$('#zoom-level').textContent !== zoom, 'nicht gezoomt');
  }, PHONE);
});

// Schräg: der Rahmen ist gross, getroffen wird nur entlang der Form.
test('Finger: Linie, Pfeil, Freihand und Umrisse sind 18 px daneben zu treffen, bei jedem Zoom', async () => {
  await inApp(async (a) => {
    a.tool('line');
    a.draw([60, 780], [260, 580]);
    a.tool('arrow');
    a.draw([300, 780], [500, 580]);
    a.tool('ink');
    a.draw([60, 520], [260, 320]);
    a.tool('rect');
    a.draw([300, 520], [540, 320]);
    a.tool('ellipse');
    a.draw([60, 260], [300, 60]);
    a.tool('hand');
    const beside = (x, y, dx, dy) => { const [sx, sy] = a.at(x, y); return [sx + dx, sy + dy]; };
    const off = 18 * Math.SQRT1_2;
    const targets = [
      beside(160, 680, off, off), beside(400, 680, -off, -off), beside(160, 420, off, off),
      beside(420, 520, 0, -18), beside(180, 260, 0, -18),
    ];
    const check = () => targets.forEach((at, i) => {
      a.hand.tap(beside(450, 150, 0, 0));
      assertEqual(a.selected(), false, 'Auswahl nicht aufgehoben');
      a.hand.tap(at);
      assert(a.selected(), `Form ${i} verfehlt`);
    });
    check();
    for (const halo of a.all('.overlay .halo')) assert(Number(halo.getAttribute('stroke-width')) >= 44, 'zu schmal');
    // Weit daneben nichts.
    a.hand.tap(beside(160, 680, 40, -40));
    assertEqual(a.selected(), false);
  }, PHONE);
});

test('Innen ist ein Umriss kein Ziel: Darunterliegendes bleibt erreichbar, auch bei Auswahl', async () => {
  await inApp(async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(200, 450));
    a.tool('rect');
    a.draw([80, 650], [400, 250]);
    a.tool('ellipse');
    a.draw([100, 620], [380, 280]);
    a.tool('hand');
    const mark = () => a.elements()[0].querySelector('.bounds').getBoundingClientRect();
    const frame = () => a.$('.overlay .selection .frame').getBoundingClientRect();
    const onMark = () => Math.abs(frame().left - mark().left) < 30 && frame().width < 60;
    a.hand.tap(a.at(200, 450));
    assert(onMark(), 'Häkchen unter den Formen nicht gewählt');
    // Rechteck wählen, dann nochmals ins Innere: wieder das Häkchen.
    a.hand.tap(a.at(80, 450));
    assert(frame().width > 100, 'Rechteck nicht gewählt');
    a.hand.tap(a.at(200, 450));
    assert(onMark(), 'der Auswahlrahmen verdeckt das Innere');
    // Leeres Inneres: hebt die Auswahl auf.
    a.hand.tap(a.at(80, 450)).tap(a.at(300, 450));
    assertEqual(a.selected(), false);
  });
});

test('Eng umrahmtes Häkchen bleibt mit der Hand wählbar; kleine Formen ohne Füllung sind treffbar', async () => {
  await inApp(async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(200, 450));
    a.tool('rect');
    a.draw([185, 465], [215, 435]);
    a.tool('hand');
    const mark = a.elements()[0].querySelector('.bounds').getBoundingClientRect();
    a.hand.tap(a.at(200, 450));
    assertClose(a.$('.overlay .selection .frame').getBoundingClientRect().width, Math.max(44, mark.width + 8), 2);
    a.hand.drag(a.at(200, 450), a.at(300, 450));
    assert(a.elements()[0].querySelector('.bounds').getBoundingClientRect().left > mark.left + 50, 'Häkchen nicht gezogen');
  });
});

test('Verschieben und Vergrössern: ein Schritt je Geste, auch mit gewähltem Werkzeug', async () => {
  await inApp(async (a) => {
    a.tool('rect');
    a.draw([100, 700], [200, 600]);
    a.tool('hand');
    a.hand.drag(a.at(100, 650), a.at(150, 650));
    assertClose((await a.annots())[0].Rect, [149, 599, 251, 701], 1);
    const knob = a.$('.overlay [data-corner="right bottom"] .knob').getBoundingClientRect();
    const from = [knob.left + knob.width / 2, knob.top + knob.height / 2];
    a.hand.drag(from, [from[0] + 50 * a.scale(), from[1] + 100 * a.scale()]);
    assertClose((await a.annots())[0].Rect, [149, 499, 301, 701], 1);
    // Im Rechteckwerkzeug: ein gewähltes Rechteck wird am Rand gezogen, nicht neu gezeichnet.
    a.tool('rect');
    a.hand.tap(a.at(150, 600));
    assert(a.selected(), 'nicht gewählt');
    a.hand.drag(a.at(150, 600), a.at(200, 600));
    assertEqual(a.elements().length, 1);
    assertClose((await a.annots())[0].Rect, [199, 499, 351, 701], 1);
    // Innen aufziehen zeichnet ein neues.
    a.draw([240, 600], [300, 540]);
    assertEqual(a.elements().length, 2);
    a.undo();
    a.undo();
    assertClose((await a.annots())[0].Rect, [149, 499, 301, 701], 1);
  });
});

test('Endgültig einbetten aus der App: keine Anmerkung für Formen', async () => {
  await inApp(async (a) => {
    a.tool('arrow');
    a.draw([100, 700], [300, 600]);
    assertEqual(await savedAnnots(await a.save({ flatten: true })), []);
  });
});

// --- Treffer nach Nähe ---

// Bildschirmpunkt neben dem PDF-Punkt, Abstand in Pixeln.
const beside = (a, x, y, dx = 0, dy = 0) => { const [sx, sy] = a.at(x, y); return [sx + dx, sy + dy]; };
const coreOf = (element) => (element.querySelector('.bounds') ?? element.querySelector('.hit')).getBoundingClientRect();
const frameOf = (a) => a.$('.overlay .selection .frame').getBoundingClientRect();
// Liegt der Auswahlrahmen um dieses Element?
const chosen = (a, index) => {
  assert(a.selected(), `nichts gewählt (${index}), ${a.elements().map((el) => el.innerHTML.slice(0, 30))}`);
  const core = coreOf(a.elements()[index]);
  const frame = frameOf(a);
  return Math.abs((frame.left + frame.width / 2) - (core.left + core.width / 2)) < 2
    && Math.abs((frame.top + frame.height / 2) - (core.top + core.height / 2)) < 2;
};
const clear = (a) => {
  a.hand.tap(a.at(520, 60));
  assertEqual(a.selected(), false, 'Auswahl nicht aufgehoben');
};

test('Häkchen und Bemerkung neben einer Linie behalten ihre Trefferfläche', async () => {
  await inApp(async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(200, 600));
    a.tool('note');
    a.hand.tap(a.at(200, 300));
    a.$('.note-bubble textarea').value = 'x';
    a.tool('line');
    a.draw([243, 700], [243, 200]); // 27 px rechts der Mitten
    a.tool('hand');
    for (const [index, y] of [[0, 600], [1, 300]]) {
      const core = coreOf(a.elements()[index]);
      clear(a);
      a.hand.tap([core.right + 10, a.at(200, y)[1]]);
      // Die Bemerkung öffnet sich beim Antippen, statt gewählt zu bleiben.
      if (index === 1) {
        assert(a.$('.note-bubble'), 'Bemerkung an die Linie verloren');
        a.$('.note-bubble .primary').click();
      } else assert(chosen(a, index), 'Häkchen an die Linie verloren');
    }
    // Näher an der Linie als am Häkchen: die Linie.
    clear(a);
    a.hand.tap(beside(a, 243, 600, -4));
    assert(chosen(a, 2), 'Linie nicht gewählt');
  }, PHONE);
});

test('Pfeil über einem Leuchtstift: 15 px daneben der Pfeil, weiter weg der Leuchtstift', async () => {
  await inApp(async (a) => {
    a.tool('highlight');
    a.draw([60, 450], [500, 450]);
    await until(() => a.elements().length === 1, 'markiert');
    a.tool('arrow');
    a.draw([200, 700], [200, 250]);
    a.tool('hand');
    clear(a);
    a.hand.tap(beside(a, 200, 450, 15));
    assert(chosen(a, 1), 'nicht der Pfeil');
    clear(a);
    a.hand.tap(beside(a, 200, 450, 60));
    assert(chosen(a, 0), 'nicht der Leuchtstift');
  }, PHONE);
});

test('Pfeil über einer Unterschrift: 15 px daneben der Pfeil', async () => {
  const DB = 'pdfwerkzeug-test-shapes';
  const drop = () => new Promise((resolve) => { indexedDB.deleteDatabase(DB).onsuccess = resolve; });
  await drop();
  try {
    await inApp(async (a) => {
      const storage = new URL('../js/storage.js', import.meta.url).href;
      (await a.win.eval(`import(${JSON.stringify(storage)})`)).useDatabase(DB);
      a.tool('signature');
      await until(() => a.$('#signature-sheet').open, 'Blatt offen');
      const pad = a.$('#sig-pad').getBoundingClientRect();
      const on = (u, v) => [pad.left + u * pad.width, pad.top + v * pad.height];
      const finger = pointer(a, { pointerType: 'touch' });
      finger.down(on(0.1, 0.8)).move(on(0.5, 0.2)).move(on(0.9, 0.8)).up(on(0.9, 0.8));
      a.$('#sig-accept').click();
      await until(() => !a.$('#signature-sheet').open, 'Blatt zu');
      a.hand.tap(a.at(300, 450));
      await until(() => a.elements().length === 1, 'platziert');
      a.tool('arrow');
      a.draw([280, 700], [280, 200]);
      a.tool('hand');
      clear(a);
      a.hand.tap(beside(a, 280, 450, 15));
      assert(chosen(a, 1), 'nicht der Pfeil');
      clear(a);
      a.hand.tap(beside(a, 280, 450, 30));
      assert(chosen(a, 0), 'nicht die Unterschrift');
    }, PHONE);
  } finally {
    await drop();
  }
});

test('Eng umrahmter Leuchtstift bleibt wählbar, der Rahmen am Strich auch', async () => {
  await inApp(async (a) => {
    a.tool('highlight');
    a.draw([150, 450], [350, 450]);
    await until(() => a.elements().length === 1, 'markiert');
    a.tool('rect');
    a.draw([135, 475], [385, 425]);
    a.tool('hand');
    clear(a);
    a.hand.tap(a.at(250, 450));
    assert(chosen(a, 0), 'der Rahmen verdeckt das Umrahmte');
    clear(a);
    a.hand.tap(a.at(135, 450));
    assert(chosen(a, 1), 'Rahmen nicht gewählt');
  }, PHONE);
});

// --- Formularfelder ---

async function inForm(body) {
  const app = await openInApp(await makeFormPdf(), { width: 1000, height: 1700 });
  try {
    await body(driver(app));
  } finally {
    app.remove();
  }
}

test('Rechteck um ein Formularfeld: Tippen füllt aus, auf dem Strich wählt es das Rechteck', async () => {
  await inForm(async (a) => {
    const name = a.$('.formLayer [data-field="Name"]');
    const box = a.$('.formLayer [data-field="Einverstanden"]');
    a.tool('rect');
    a.draw([175, 756], [426, 726]);
    a.draw([175, 513], [204, 485]);
    a.tool('hand');
    // Am Feldrand, nahe am Strich (innerhalb des breiten Rands).
    a.hand.tap(a.at(185, 741));
    assertEqual([a.doc.activeElement === name, a.selected()], [true, false]);
    a.hand.tap(a.at(183, 499));
    assertEqual([box.checked, a.selected()], [true, false]);
    // Auf dem sichtbaren Strich: das Rechteck.
    a.hand.tap(a.at(175, 741));
    assertEqual(a.selected(), true);
    // Auch bei gewähltem Rechteck bleibt das Feld darin erreichbar.
    name.blur();
    a.hand.tap(a.at(185, 741));
    assertEqual([a.doc.activeElement === name, a.selected()], [true, false]);
    assertEqual(a.elements().length, 2);
  });
});

// --- Endpunktgriffe ---

test('Linien haben zwei Griffe an den Enden: nur das gezogene Ende bewegt sich', async () => {
  await inApp(async (a) => {
    const knob = (name) => {
      const box = a.$(`.overlay [data-corner="${name}"] .knob`).getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    };
    const dragBy = (name, dx, dy) => {
      const from = knob(name);
      const to = [from[0] + dx * a.scale(), from[1] - dy * a.scale()];
      // Wie der Finger: was dort obenauf liegt, muss der Griff sein.
      assertEqual(a.doc.elementFromPoint(...from).closest('[data-corner]')?.dataset.corner, name);
      a.hand.drag(from, to);
    };
    const L = async () => (await a.annots()).map((x) => x.L);
    a.tool('line');
    a.draw([100, 600], [300, 600]); // genau waagrecht
    a.tool('arrow');
    a.draw([400, 500], [400, 200]); // genau senkrecht
    a.tool('hand');
    a.hand.tap(a.at(200, 600));
    assertEqual(a.all('.overlay [data-corner]').map((g) => g.dataset.corner), ['end0', 'end1']);
    assertClose([knob('end0'), knob('end1')].flat(), [a.at(100, 600), a.at(300, 600)].flat(), 1);
    dragBy('end1', 0, 80);
    assertClose((await L())[0], [100, 600, 300, 680], 1);
    dragBy('end0', -40, 0);
    assertClose((await L())[0], [60, 600, 300, 680], 1);
    a.undo();
    assertClose((await L())[0], [100, 600, 300, 680], 1);
    a.undo();
    assertClose((await L())[0], [100, 600, 300, 600], 1);
    a.hand.tap(a.at(400, 350));
    dragBy('end0', 60, 0);
    assertClose((await L())[1], [460, 500, 400, 200], 1);
    dragBy('end1', 0, -100);
    assertClose((await L())[1], [460, 500, 400, 100], 1);
  });
});
