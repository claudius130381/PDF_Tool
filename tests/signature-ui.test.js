// Unterschrift in der echten App (Rahmen), mit eigener Datenbank.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFormPdf, makeTextPdf } from './fixtures.js';
import { annotsOf, renderPage } from './pdf-reader.js';
import { makeTransform } from '../js/coords.js';
import { MSG } from '../js/messages.js';

const DB = 'pdfwerkzeug-test-ui';
const STORAGE = new URL('../js/storage.js', import.meta.url).href;
const SIZE = { width: 390, height: 844, name: 'a.pdf' };

const dropDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.deleteDatabase(DB);
  request.onsuccess = resolve;
  request.onerror = () => reject(request.error);
});

function driver(app) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const center = (el) => {
    const box = el.getBoundingClientRect();
    return [box.left + box.width / 2, box.top + box.height / 2];
  };
  const a = {
    ...app, $, all, center,
    finger: pointer(app, { pointerType: 'touch' }),
    sheet: () => $('#signature-sheet'),
    elements: () => all('.overlay .element'),
    page: () => $('.page'),
    // Bildschirmbreite eines PDF-Punkts (A4).
    scale: () => $('.page').getBoundingClientRect().width / 595,
    frameOf(element) {
      return element.querySelector('.bounds').getBoundingClientRect();
    },
    async openSheet() {
      $('[data-tool="signature"]').click();
      await until(() => a.sheet().open, 'Blatt offen');
    },
    // Zieht Striche auf der Zeichenfläche; Punkte als Anteile der Fläche.
    draw(strokes = [[[0.1, 0.7], [0.3, 0.2], [0.5, 0.8], [0.9, 0.3]]]) {
      const box = $('#sig-pad').getBoundingClientRect();
      const at = ([u, v]) => [box.left + u * box.width, box.top + v * box.height];
      for (const [first, ...rest] of strokes) {
        a.finger.down(at(first));
        for (const point of rest) a.finger.move(at(point));
        a.finger.up(at(rest.at(-1) ?? first));
      }
    },
    async accept() {
      $('#sig-accept').click();
      await until(() => !a.sheet().open, 'Blatt zu');
    },
    // Neue Unterschrift zeichnen und übernehmen.
    async create({ name, strokes } = {}) {
      await a.openSheet();
      if (!$('#sig-choose').hidden) $('#sig-new').click();
      a.draw(strokes);
      if (name) $('#sig-name').value = name;
      await a.accept();
    },
    async place([u, v] = [0.5, 0.5]) {
      const count = a.elements().length;
      const box = a.page().getBoundingClientRect();
      a.finger.tap([box.left + u * box.width, box.top + v * box.height]);
      await until(() => a.elements().length === count + 1, 'platziert');
      return a.elements().at(-1);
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
    async stored() {
      return (await win.eval(`import(${JSON.stringify(STORAGE)})`)).listSignatures();
    },
  };
  return a;
}

// Öffnet die App auf der Testdatenbank.
async function start(bytes, size = SIZE) {
  const app = await openInApp(bytes, size);
  (await app.win.eval(`import(${JSON.stringify(STORAGE)})`)).useDatabase(DB);
  return driver(app);
}

// Jeder Test beginnt und endet ohne gemerkte Unterschriften.
async function inApp(bytes, body, size) {
  await dropDatabase();
  let a = null;
  try {
    a = await start(bytes, size);
    await body(a);
  } finally {
    a?.remove();
    await dropDatabase();
  }
}

test('Zeichenfläche: leer nicht annehmbar, Löschen, Masse für den Finger', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    assertEqual([a.$('#sig-choose').hidden, a.$('#sig-draw').hidden, a.$('#sig-accept').disabled], [true, false, true]);
    assertEqual(a.$('#sig-name').value, 'Unterschrift');
    a.draw([[[0.5, 0.5]]]);
    assertEqual(a.$('#sig-accept').disabled, true);
    a.draw();
    assertEqual([a.$('#sig-accept').disabled, a.all('#sig-pad path').length > 0], [false, true]);
    a.$('#sig-clear').click();
    assertEqual([a.$('#sig-accept').disabled, a.all('#sig-pad path').length], [true, 0]);

    assertEqual(a.win.getComputedStyle(a.$('#sig-pad')).touchAction, 'none');
    for (const button of a.sheet().querySelectorAll('button')) {
      if (button.offsetParent === null) continue;
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${button.id || button.ariaLabel}: ${box.width}×${box.height}`);
      assert(box.left >= 0 && box.right <= 390.5 && box.bottom <= 844.5, `${button.id} ausserhalb`);
    }
    assert(a.sheet().scrollWidth <= a.sheet().clientWidth, 'Blatt scrollt quer');
    assert(a.$('#sig-pad').getBoundingClientRect().width >= 340, 'Fläche schmal');
    assert(parseFloat(a.win.getComputedStyle(a.$('#sig-name')).fontSize) >= 16, 'Safari zoomt ins Namensfeld');
    const move = new a.win.Event('touchmove', { bubbles: true, cancelable: true });
    a.$('#sig-pad').dispatchEvent(move);
    assert(move.defaultPrevented, 'touchmove nicht verhindert');
  });
});

test('Zeichnen: Zeiger wird gefangen, zweiter Finger zeichnet nicht, Stift verdrängt Handballen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    const pad = a.$('#sig-pad');
    const captured = [];
    pad.setPointerCapture = (id) => captured.push(id);
    const box = pad.getBoundingClientRect();
    const first = pointer(a, { pointerType: 'touch', pointerId: 5 });
    const second = pointer(a, { pointerType: 'touch', pointerId: 6, isPrimary: false });
    first.down([box.left + 20, box.top + 20]);
    second.down([box.left + 200, box.top + 100]).move([box.left + 220, box.top + 120]).up([box.left + 220, box.top + 120]);
    assertEqual([a.all('#sig-pad path').length, captured], [1, [5]]);
    const pen = pointer(a, { pointerType: 'pen', pointerId: 7 });
    pen.down([box.left + 40, box.top + 80]).move([box.left + 140, box.top + 60]).up([box.left + 140, box.top + 60]);
    first.move([box.left + 60, box.top + 60]).up([box.left + 60, box.top + 60]);
    assertEqual([a.all('#sig-pad path').length, captured], [1, [5, 7]]);
  });
});

test('Merken: mit Namen und Farbe, nach dem Neuladen noch da, Vorgabe „Kürzel“', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    a.$('[data-ink="blue"]').click();
    a.draw();
    await a.accept();
    const [record] = await a.stored();
    assertEqual([record.name, record.color], ['Unterschrift', [0, 0.2, 0.7]]);
    assert(record.strokes[0].flat().every((value) => value >= 0 && value <= 1), 'nicht normiert');
    assert(record.png === undefined && record.width > 100, JSON.stringify([record.width, record.height]));
    a.remove();

    const again = await start(await makeTextPdf(1));
    try {
      await again.openSheet();
      assertEqual([again.$('#sig-choose').hidden, again.all('.sig-pick').map((b) => b.textContent)], [false, ['Unterschrift']]);
      again.$('#sig-new').click();
      assertEqual([again.$('#sig-name').value, again.$('#sig-accept').disabled], ['Kürzel', true]);
    } finally {
      again.remove();
    }
  });
});

test('Gemerkte Unterschrift löschen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create();
    await a.create({ name: 'Kürzel' });
    await a.openSheet();
    assertEqual(a.all('.sig-pick').length, 2);
    a.all('.sig-delete')[0].click();
    await until(() => a.all('.sig-pick').length === 1, 'gelöscht');
    assertEqual((await a.stored()).map((item) => item.name), ['Kürzel']);
    a.$('.sig-delete').click();
    await until(() => !a.$('#sig-draw').hidden, 'leer: zeichnen');
    assertEqual(await a.stored(), []);
  });
});

test('Abbrechen führt zurück zur Hand und merkt nichts', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    a.draw();
    a.$('#sig-cancel').click();
    await until(() => !a.sheet().open, 'Blatt zu');
    assertEqual(a.$('[data-tool="hand"]').getAttribute('aria-pressed'), 'true');
    assertEqual([await a.stored(), a.elements().length], [[], 0]);
  });
});

test('Platzieren mit 160 pt Breite, ausgewählt, ein Rückgängig-Schritt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create();
    assertEqual(a.$('[data-tool="signature"]').getAttribute('aria-pressed'), 'true');
    assertEqual(a.$('#message').hidden, false);
    const element = await a.place([0.5, 0.5]);
    const frame = a.frameOf(element);
    assertClose(frame.width, 160 * a.scale(), 1);
    const [record] = await a.stored();
    assertClose(frame.width / frame.height, record.width / record.height, 0.05);
    const page = a.page().getBoundingClientRect();
    assertClose(a.center(element.querySelector('.bounds')), [page.left + page.width / 2, page.top + page.height / 2], 1);
    assertEqual([a.$('[data-tool="hand"]').getAttribute('aria-pressed'), a.$('#message').hidden], ['true', true]);
    assert(a.$('.overlay .selection'), 'nicht ausgewählt');
    a.$('#undo').click();
    assertEqual([a.elements().length, a.$('#undo').disabled], [0, true]);
    a.$('#redo').click();
    assertEqual(a.elements().length, 1);
  });
});

test('Am Rand getippt bleibt sie auf der Seite', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create();
    const frame = a.frameOf(await a.place([0.99, 0.01]));
    const page = a.page().getBoundingClientRect();
    assert(frame.right <= page.right + 0.5 && frame.top >= page.top - 0.5, JSON.stringify([frame, page]));
  });
});

test('Verschieben, Grösse mit festem Verhältnis, Löschen; Striche folgen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create();
    const element = await a.place();
    const before = a.frameOf(element);
    a.finger.drag(a.center(element.querySelector('.bounds')), a.center(element.querySelector('.bounds')).map((v) => v + 40));
    const moved = a.frameOf(a.elements()[0]);
    assertClose([moved.left - before.left, moved.top - before.top], [40, 40], 1);
    const grip = a.center(a.$('[data-corner="right bottom"] .knob'));
    a.finger.drag(grip, [grip[0] + 60, grip[1] + 5]);
    const sized = a.frameOf(a.elements()[0]);
    assertClose(sized.width, moved.width + 60, 1);
    assertClose(sized.width / sized.height, moved.width / moved.height, 0.02);
    const ink = a.elements()[0].querySelector('path').getBoundingClientRect();
    assert(ink.width > moved.width * 0.9 && ink.right <= sized.right + 1, JSON.stringify(ink));
    a.$('.delete-element').click();
    assertEqual(a.elements().length, 0);
  });
});

test('Speichern: Pfade am gewählten Ort, keine Anmerkung', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create({ strokes: [[[0.1, 0.2], [0.9, 0.8]]] });
    const frame = a.frameOf(await a.place([0.5, 0.5]));
    const page = a.page().getBoundingClientRect();
    const transform = makeTransform({ box: [0, 0, 595, 842], rotation: 0, scale: page.width / 595 });
    const [x0, y1] = transform.toPdf([frame.left - page.left, frame.top - page.top]);
    const [x1, y0] = transform.toPdf([frame.right - page.left, frame.bottom - page.top]);
    for (const flatten of [false, true]) {
      const bytes = await a.save({ flatten });
      assertEqual((await annotsOf(bytes, 0)).length, 0);
      const view = await renderPage(bytes, 0);
      assert(view.ink([x0, y0, x1, y1]) > 50, 'fehlt');
      assertEqual(view.ink([x0, y0 - 100, x1, y0 - 10]), 0);
    }
  });
});

const fieldCenter = (a) => a.center(a.$('.form-signature'));
const FIELD = [180, 330, 420, 390]; // Unterschriftsfeld in makeFormPdf

// Der Rahmen liegt zentriert im Feld und berührt zwei Seiten.
function assertFitted(a, element, record) {
  const frame = a.frameOf(element);
  const page = a.page().getBoundingClientRect();
  const s = page.width / 595;
  const field = { left: page.left + FIELD[0] * s, top: page.top + (842 - FIELD[3]) * s, width: 240 * s, height: 60 * s };
  assertClose(
    [frame.left + frame.width / 2, frame.top + frame.height / 2],
    [field.left + field.width / 2, field.top + field.height / 2], 1,
  );
  assertClose(frame.width / frame.height, record.width / record.height, 0.05);
  assert(Math.abs(frame.width - field.width) < 1 || Math.abs(frame.height - field.height) < 1, 'nicht eingepasst');
  assert(frame.width <= field.width + 1 && frame.height <= field.height + 1, 'zu gross');
}

test('Unterschriftsfeld ohne gemerkte: zeichnen, dann ins Feld', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    a.finger.tap(fieldCenter(a));
    await until(() => a.sheet().open, 'Blatt offen');
    a.draw();
    await a.accept();
    await until(() => a.elements().length === 1, 'im Feld');
    assertFitted(a, a.elements()[0], (await a.stored())[0]);
  });
});

test('Unterschriftsfeld mit einer gemerkten: direkt; mit zweien: zuerst wählen', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    await a.create();
    a.$('[data-tool="hand"]').click();
    a.finger.tap(fieldCenter(a));
    await until(() => a.elements().length === 1, 'direkt im Feld');
    assertEqual(a.sheet().open, false);
    a.$('#undo').click();

    await a.create({ name: 'Kürzel', strokes: [[[0.4, 0.1], [0.45, 0.9]], [[0.55, 0.1], [0.6, 0.9]]] });
    a.$('[data-tool="hand"]').click();
    a.finger.tap(fieldCenter(a));
    await until(() => a.sheet().open, 'Auswahl');
    assertEqual([a.all('.sig-pick').length, a.elements().length], [2, 0]);
    a.all('.sig-pick')[1].click();
    await until(() => a.elements().length === 1, 'im Feld');
    assertFitted(a, a.elements()[0], (await a.stored())[1]);
  });
});

test('Mit gewähltem Werkzeug auf das Feld getippt: ins Feld eingepasst', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    await a.create();
    const at = fieldCenter(a);
    a.finger.tap([at[0] + 30, at[1] + 5]);
    await until(() => a.elements().length === 1, 'im Feld');
    assertFitted(a, a.elements()[0], (await a.stored())[0]);
  });
});

test('Merken nicht möglich: Meldung, platzieren geht trotzdem', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    a.win.IDBFactory.prototype.open = () => { throw new a.win.DOMException('gesperrt', 'SecurityError'); };
    a.draw();
    await a.accept();
    await until(() => a.$('#message-text').textContent === MSG.SIGNATURE_NOT_KEPT, 'Meldung');
    await a.place();
  });
});

const proto = (a) => a.win.IDBFactory.prototype;
const status = (a) => a.$('#sig-status').textContent;
const breakOpen = (a) => {
  proto(a).open = () => { throw new a.win.DOMException('gesperrt', 'SecurityError'); };
};

test('Merken nicht möglich: für die Sitzung behalten, auch für die nächste Stelle', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    breakOpen(a);
    await a.create();
    await a.place([0.3, 0.3]);
    await a.openSheet();
    assertEqual([a.$('#sig-choose').hidden, a.all('.sig-pick').map((b) => b.textContent)], [false, ['Unterschrift']]);
    a.$('.sig-pick').click();
    await a.place([0.6, 0.6]);
    await a.openSheet();
    a.$('.sig-delete').click();
    await until(() => !a.$('#sig-draw').hidden, 'leer: zeichnen');
    a.$('#sig-cancel').click();
    await a.openSheet();
    assertEqual([a.$('#sig-draw').hidden, a.all('.sig-pick').length], [false, 0]);
  });
});

test('Lesen scheitert: Meldung im Blatt, zeichnen geht, auch beim Unterschriftsfeld', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    breakOpen(a);
    await a.openSheet();
    assertEqual([status(a), a.$('#sig-status').hidden, a.$('#sig-draw').hidden], [MSG.SIGNATURE_NOT_READ, false, false]);
    a.$('#sig-cancel').click();
    a.finger.tap(fieldCenter(a));
    await until(() => a.sheet().open, 'Blatt am Feld');
    assertEqual(status(a), MSG.SIGNATURE_NOT_READ);
    a.draw();
    await a.accept();
    await until(() => a.elements().length === 1, 'im Feld');
  });
});

test('Löschen scheitert: Meldung im Blatt, die Unterschrift bleibt', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.create();
    await a.openSheet();
    assertEqual(a.$('#sig-status').hidden, true);
    a.win.IDBObjectStore.prototype.delete = () => { throw new a.win.DOMException('voll', 'UnknownError'); };
    a.$('.sig-delete').click();
    await until(() => status(a) === MSG.SIGNATURE_NOT_DELETED, 'Meldung');
    assertEqual([a.all('.sig-pick').length, a.$('#sig-status').hidden], [1, false]);
  });
});

test('Speicher antwortet nie: die Fläche öffnet trotzdem, mit Meldung', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    proto(a).open = () => ({});
    await a.openSheet();
    assertEqual([status(a), a.$('#sig-draw').hidden], [MSG.SIGNATURE_NOT_READ, false]);
  });
});

test('Abbrechen während des Merkens: nichts wird gespeichert', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    a.draw();
    // Das Öffnen der Datenbank wird angehalten, bis release() gerufen ist.
    const real = proto(a).open;
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    proto(a).open = function open(...args) {
      const request = real.apply(this, args);
      let handler;
      Object.defineProperty(request, 'onsuccess', { set: (fn) => { handler = fn; } });
      request.addEventListener('success', () => held.then(() => handler()));
      return request;
    };
    a.$('#sig-accept').click();
    a.$('#sig-cancel').click();
    assertEqual(a.sheet().open, false);
    release();
    await new Promise((resolve) => setTimeout(resolve, 200));
    proto(a).open = real;
    assertEqual([await a.stored(), a.elements().length], [[], 0]);
    await a.openSheet();
    assertEqual([a.$('#sig-draw').hidden, a.all('.sig-pick').length], [false, 0]);
  });
});

test('Verlorener Zeiger: der nächste Strich wird gezeichnet', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    const pad = a.$('#sig-pad');
    const box = pad.getBoundingClientRect();
    pointer(a, { pointerType: 'touch', pointerId: 8 }).down([box.left + 20, box.top + 20]);
    pad.dispatchEvent(new a.win.PointerEvent('lostpointercapture', { bubbles: true, pointerId: 8 }));
    const next = pointer(a, { pointerType: 'touch', pointerId: 9 });
    next.down([box.left + 60, box.top + 60]).move([box.left + 160, box.top + 60]).up([box.left + 160, box.top + 60]);
    assertEqual(a.all('#sig-pad path').length, 2);
  });
});

// --- Unterschrift aus einem Foto ---

// Foto eines Blatts: Papier mit Schatten von links (hell 215, dunkel 150) und
// darauf ein dunkler Schriftzug. ink: false lässt den Schriftzug weg.
async function paperPhoto({ ink = true } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 500;
  const ctx = canvas.getContext('2d');
  const shade = ctx.createLinearGradient(0, 0, 800, 0);
  shade.addColorStop(0, 'rgb(150 150 150)');
  shade.addColorStop(1, 'rgb(215 215 215)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 800, 500);
  if (ink) {
    ctx.strokeStyle = 'rgb(25 25 60)';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(200, 300);
    ctx.bezierCurveTo(260, 150, 320, 380, 400, 250);
    ctx.bezierCurveTo(450, 180, 520, 330, 600, 220);
    ctx.stroke();
  }
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  return new File([blob], 'unterschrift.jpg', { type: 'image/jpeg' });
}

async function choosePhoto(a, file) {
  const transfer = new a.win.DataTransfer();
  transfer.items.add(new a.win.File([await file.arrayBuffer()], file.name, { type: file.type }));
  a.$('#sig-photo-file').files = transfer.files;
  a.$('#sig-photo-file').dispatchEvent(new a.win.Event('change'));
}

test('Aus Foto: Papier samt Schatten wird durchsichtig, zugeschnitten auf den Schriftzug; Regler und Farbe wirken', async () => {
  const { inkAlpha, inkBox } = await import('../js/sigphoto.js');
  const { grayImage } = await import('../js/images.js');
  const { gray, width, height } = await grayImage(await paperPhoto(), 1400);
  assertEqual([width, height], [800, 500]);
  const alpha = inkAlpha(gray, width, height);
  const at = (x, y) => alpha[y * width + x];
  // Im dunklen wie im hellen Teil des Papiers durchsichtig, auf dem Strich deckend.
  assertEqual([at(20, 20), at(780, 480), at(100, 250), at(700, 100), at(200, 300) > 200], [0, 0, 0, 0, true]);
  const box = inkBox(alpha, width, height);
  assert(box.x > 150 && box.x < 200 && box.x + box.w > 600 && box.x + box.w < 650, `Ausschnitt ${JSON.stringify(box)}`);
  assert(box.y > 150 && box.y + box.h < 360, `Ausschnitt ${JSON.stringify(box)}`);
  const blank = await grayImage(await paperPhoto({ ink: false }), 1400);
  assertEqual(inkBox(inkAlpha(blank.gray, blank.width, blank.height), blank.width, blank.height), null);
});

test('Aus Foto: wählen, übernehmen, gemerkt, platziert; in der Datei mit durchsichtigem Grund', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    await choosePhoto(a, await paperPhoto());
    await until(() => !a.$('#sig-photo-view').hidden, 'Foto gelesen');
    assertEqual([a.$('#sig-pad').hidden, a.$('#sig-accept').disabled, a.$('#sig-status').hidden], [true, false, true]);
    const canvas = a.$('#sig-photo-canvas');
    assert(canvas.width > 380 && canvas.width < 480 && canvas.height < 220, `Vorschau ${canvas.width}×${canvas.height}`);
    // Ganz links am Regler gilt fast nichts mehr als Tinte, rechts wieder.
    const slide = (value) => {
      a.$('#sig-strength').value = value;
      a.$('#sig-strength').dispatchEvent(new a.win.Event('input', { bubbles: true }));
    };
    slide(100);
    assertEqual(a.$('#sig-accept').disabled, false);
    slide(50);
    a.$('[data-ink="blue"]').click();
    const pixel = canvas.getContext('2d').getImageData(Math.round(canvas.width / 2), 0, 1, canvas.height).data;
    const solid = [...Array(canvas.height).keys()].find((y) => pixel[4 * y + 3] > 200);
    assert(solid !== undefined && pixel[4 * solid + 2] > 150 && pixel[4 * solid] < 30, 'nicht blau');
    await a.accept();
    const [stored] = await a.stored();
    // Die App läuft in einem eigenen Fenster: ihr Uint8Array ist nicht das des Tests.
    assertEqual([stored.name, stored.png?.constructor.name, stored.png.length > 500, stored.strokes], ['Unterschrift', 'Uint8Array', true, undefined]);
    const element = await a.place([0.5, 0.5]);
    assert(element.querySelector('image')?.getAttribute('href').startsWith('blob:'), 'kein Bild');
    assertClose(a.frameOf(element).width / a.scale(), 160, 1);
    // Gespeichert: Teil der Seite; um den Schriftzug bleibt das Papier des PDFs weiss.
    const bytes = await a.save();
    assertEqual((await annotsOf(bytes, 0)).length, 0);
    const box = a.frameOf(element);
    const page = a.page().getBoundingClientRect();
    const scale = a.scale();
    const rect = [(box.left - page.left) / scale, (page.bottom - box.bottom) / scale, (box.right - page.left) / scale, (page.bottom - box.top) / scale];
    const drawn = await renderPage(bytes, 0);
    const inked = drawn.ink(rect);
    const whole = (rect[2] - rect[0]) * (rect[3] - rect[1]) * 4; // Bildpunkte bei Massstab 2
    assert(inked > 200 && inked < whole * 0.25, `${inked} von ${whole} Bildpunkten gefärbt`);
    // Im Blatt steht sie zur Auswahl, als Bild.
    await a.openSheet();
    assertEqual([a.$('#sig-choose').hidden, a.all('#sig-list img').length], [false, 1]);
  });
});

test('Aus Foto ohne Schriftzug: Meldung, nicht annehmbar; «Löschen» führt zurück zum Zeichnen', async () => {
  await inApp(await makeTextPdf(1), async (a) => {
    await a.openSheet();
    await choosePhoto(a, await paperPhoto({ ink: false }));
    await until(() => !a.$('#sig-status').hidden, 'Meldung');
    assertEqual([a.$('#sig-status').textContent, a.$('#sig-accept').disabled], [MSG.SIGNATURE_NO_INK, true]);
    a.$('#sig-clear').click();
    assertEqual([a.$('#sig-pad').hidden, a.$('#sig-photo-view').hidden, a.$('#sig-status').hidden], [false, true, true]);
    await choosePhoto(a, new File(['kein Bild'], 'notiz.txt', { type: 'text/plain' }));
    await until(() => !a.$('#sig-status').hidden, 'Meldung');
    assertEqual(a.$('#sig-status').textContent, MSG.SIGNATURE_NO_PHOTO);
  });
});
