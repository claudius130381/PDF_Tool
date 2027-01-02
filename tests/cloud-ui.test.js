// Änderungswolke in der echten App (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFormPdf, makeLargePlanPdf } from './fixtures.js';
import { driver, inApp, savedAnnots } from './shapes-driver.js';
import { renderPage } from './pdf-reader.js';
import { cloudArcs, cloudSizes } from '../js/cloudpath.js';
import { PDFDocument, PDFName } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const PHONE = { width: 390, height: 844, pointerType: 'touch' };
const pause = () => new Promise((resolve) => setTimeout(resolve, 450)); // kein Doppeltipp

const editor = (a) => a.$('.cloud-editor');
// Schreibt ins Feld und verlässt es.
const type = (a, text) => {
  const field = editor(a);
  assert(field, 'kein Eingabefeld');
  field.value = text;
  field.dispatchEvent(new a.win.Event('input', { bubbles: true }));
  field.blur();
};
const cloud = (a, from, to, text) => {
  a.tool('cloud');
  a.draw(from, to);
  type(a, text);
};
// Ausgeblendet: ohne Fläche. Safari misst auch dann noch die Masse aus den Attributen.
function labelBox(a, i = 0) {
  const hit = a.elements()[i].querySelector('.cloud-label .hit');
  if (!hit) return null;
  const hidden = hit.ownerDocument.defaultView.getComputedStyle(hit.closest('.cloud-label')).display === 'none';
  return hidden ? new DOMRect() : hit.getBoundingClientRect();
}
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const rectOf = (annot) => annot.Rect.map((value) => Math.round(value));
async function vertices(bytes) {
  const doc = await PDFDocument.load(bytes);
  const polygon = doc.getPage(0).node.Annots().lookup(0);
  return polygon.lookup(PDFName.of('Vertices')).asArray().map((value) => value.asNumber());
}

// Abstand der Beschriftung vom Rechteck bei den Werten des Briefs: Bogen 7.14 + 12/4.
const OFF = 10.14;
// Liegt das /Rect ganz auf der A4-Seite?
const onPage = ([x0, y0, x1, y1]) => x0 >= -0.5 && y0 >= -0.5 && x1 <= 595.5 && y1 <= 842.5;
const doubleTap = (a, at) => a.hand.tap(at).tap(at);

test('Aufziehen, beschriften, ein Schritt: Polygon rot 1 pt, Beschriftung rechts oben daneben', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.draw([100, 700], [300, 600]);
    const field = editor(a);
    assert(field && a.doc.activeElement === field, 'Feld nicht im Fokus');
    assertEqual(field.getAttribute('aria-label'), 'Beschriftung');
    assert(parseFloat(a.win.getComputedStyle(field).fontSize) >= 16, 'zu klein');
    assertEqual(a.elements().length, 1);
    type(a, 'Rev. B');
    assertEqual([editor(a), a.elements()[0].querySelector('.cloud-label text').textContent], [null, 'Rev. B']);
    const [polygon, label] = await a.annots();
    assertEqual([polygon.Subtype, label.Subtype, label.Contents], ['Polygon', 'FreeText', 'Rev. B']);
    assertEqual([polygon.C, polygon.width], [[0.85, 0, 0], 1]);
    assertClose(polygon.Rect, [92, 592, 308, 708], 1);
    assertClose([label.Rect[0], label.Rect[3]], [300 + OFF, 700], 0.5);
    // Am Bildschirm ebenso, frei von den Bögen (sie reichen 7.14 pt hinaus).
    const text = labelBox(a);
    const [right, top] = a.at(300, 700);
    assertClose([text.left - right, text.top - top], [OFF * a.scale(), 0], 1);
    assert(text.left > right + 8 * a.scale(), 'berührt die Bögen');
    a.undo();
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
  });
});

test('Leere Beschriftung ist erlaubt; Escape übernimmt; ein Schritt', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.draw([100, 700], [300, 600]);
    editor(a).dispatchEvent(new a.win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assertEqual([editor(a), a.elements().length, labelBox(a)], [null, 1, null]);
    assertEqual((await a.annots()).map((x) => x.Subtype), ['Polygon']);
    a.undo();
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
  });
});

test('Antippen und Kleineres als 20×20 pt erzeugen nichts', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.hand.tap(a.at(100, 700));
    a.draw([100, 700], [119, 600]);
    a.draw([100, 500], [300, 481]);
    assertEqual([a.elements().length, a.canUndo(), editor(a)], [0, false, null]);
    a.draw([100, 400], [121, 379]);
    assertEqual(a.elements().length, 1);
  });
});

const SIX = 'eins\nzwei\ndrei\nvier\nfünf\nsechs'; // 86.4 pt hoch

// Wohin die Beschriftung einer Wolke kommt: [Wolke von, Wolke bis, Text, erwartetes /Rect].
for (const [name, from, to, text, check] of [
  ['am rechten oberen Seitenrand links oben', [480, 830], [575, 780], 'Fundament',
    (r) => assertClose([r[2], r[3]], [480 - OFF, 830], 0.5)],
  ['unten ohne Platz rechts unten', [200, 60], [260, 30], SIX,
    (r) => assertClose([r[0], r[1]], [260 + OFF, 30], 0.5)],
  ['in der Ecke unten rechts links unten', [480, 60], [575, 30], SIX,
    (r) => assertClose([r[2], r[1]], [480 - OFF, 30], 0.5)],
  ['bei seitenbreiter Wolke darüber', [15, 600], [580, 500], 'Fundament',
    (r) => assertClose([r[0], r[1]], [15, 600 + OFF], 0.5)],
]) {
  test(`Beschriftung ${name}, ganz auf der Seite`, async () => {
    await inApp(async (a) => {
      cloud(a, from, to, text);
      const [, label] = await a.annots();
      assert(onPage(label.Rect), `${label.Rect}`);
      check(label.Rect);
    });
  });
}

test('Längerer Text passt rechts nicht mehr: die Beschriftung wechselt die Seite', async () => {
  await inApp(async (a) => {
    cloud(a, [400, 700], [500, 600], 'A');
    assertClose((await a.annots())[1].Rect[0], 500 + OFF, 0.5);
    a.tool('hand');
    doubleTap(a, middle(labelBox(a)));
    type(a, 'Bewehrung gemäss Plan ergänzen');
    const [, label] = await a.annots();
    assert(onPage(label.Rect), `${label.Rect}`);
    assertClose([label.Rect[2], label.Rect[3]], [400 - OFF, 700], 0.5);
  });
});

test('Langer Text bricht um: höchstens Wolkenbreite oder 20 Schriftgrössen', async () => {
  await inApp(async (a) => {
    const long = 'Bewehrung gemäss Plan 17 ergänzen und Aussparung für die Lüftung prüfen';
    cloud(a, [50, 700], [250, 500], long); // 20 × 12 = 240 pt
    cloud(a, [50, 400], [350, 300], long); // Wolke: 300 pt
    const [, first, , second] = await a.annots();
    for (const [label, most] of [[first, 240], [second, 300]]) {
      const width = label.Rect[2] - label.Rect[0];
      assert(width <= most + 0.5 && width > most - 80, `${width}`);
      assert(label.Rect[3] - label.Rect[1] > 20, 'nicht umbrochen');
    }
    const lines = a.elements()[0].querySelectorAll('.cloud-label text').length;
    assertClose(first.Rect[3] - first.Rect[1], lines * 14.4, 0.5);
  });
});

test('Beschriftung allein ziehen; Wolke ziehen nimmt sie mit; Löschen entfernt beides', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    a.tool('hand');
    const from = middle(labelBox(a));
    a.hand.drag(from, [from[0], from[1] + 100 * a.scale()]);
    let [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [92, 592, 308, 708], 1);
    assertClose([label.Rect[0], label.Rect[3]], [310, 600], 1);
    await pause();
    a.hand.drag(a.at(100, 650), a.at(150, 650));
    [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [142, 592, 358, 708], 1);
    assertClose([label.Rect[0], label.Rect[3]], [360, 600], 1);
    a.undo();
    a.undo();
    [polygon, label] = await a.annots();
    assertClose([label.Rect[0], label.Rect[3]], [310, 700], 1);
    // Auch die gewählte Wolke: an der Beschriftung zieht nur diese.
    await pause();
    a.hand.tap(a.at(100, 650));
    assert(a.selected(), 'nicht gewählt');
    const again = middle(labelBox(a));
    a.hand.drag(again, [again[0] + 40 * a.scale(), again[1]]);
    [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [92, 592, 308, 708], 1);
    assertClose(label.Rect[0], 350, 1);
    a.$('.delete-element').click();
    assertEqual([a.elements().length, (await a.annots()).length], [0, 0]);
    a.undo();
    assertEqual((await a.annots()).length, 2);
  });
});

// Liegt die Beschriftung ganz auf der Seite, am Bildschirm und in der Datei?
async function labelOnPage(a) {
  const text = labelBox(a);
  const sheet = a.pageBox();
  assert(text.left >= sheet.left - 1 && text.right <= sheet.right + 1
    && text.top >= sheet.top - 1 && text.bottom <= sheet.bottom + 1, `am Bildschirm ${text.left},${text.top}`);
  const [, label] = await a.annots();
  assert(onPage(label.Rect), `in der Datei ${label.Rect}`);
  return label.Rect;
}

for (const [name, to] of [['den rechten', [590, 650]], ['den oberen', [100, 838]]]) {
  test(`An ${name} Rand gezogen: die Beschriftung bleibt auf der Seite`, async () => {
    await inApp(async (a) => {
      cloud(a, [100, 700], [300, 600], 'Rev. B');
      a.tool('hand');
      a.hand.drag(a.at(100, 650), a.at(...to));
      await labelOnPage(a);
      a.undo();
      assertClose((await a.annots())[1].Rect[0], 300 + OFF, 0.5);
    });
  });
}

test('Beschriftung allein über den Rand gezogen: sie wird auf der Seite gehalten', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    a.tool('hand');
    const from = middle(labelBox(a));
    a.hand.drag(from, [a.pageBox().right + 40, from[1]]);
    const rect = await labelOnPage(a);
    assertClose(rect[2], 595, 1);
  });
});

test('Farbe und Strich gelten für die Wolke, die gerade beschriftet wird', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.draw([100, 700], [300, 600]);
    a.option('Blau');
    a.option('dick');
    assert(editor(a), 'Feld geschlossen');
    assertEqual(a.elements()[0].querySelector('path').getAttribute('stroke'), 'rgb(0 51 179)');
    assertEqual(a.win.getComputedStyle(editor(a)).color, 'rgb(0, 51, 179)');
    type(a, 'x');
    const [polygon] = await a.annots();
    assertEqual([polygon.C, polygon.width], [[0, 0.2, 0.7], 2]);
    a.undo();
    assertEqual([a.elements().length, a.canUndo()], [0, false]);
  });
});

test('Beim Bearbeiten: Farbe, Strich und Text sind ein Schritt', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    await pause();
    doubleTap(a, a.at(100, 650));
    a.option('Grün');
    a.option('dick');
    a.option('dünn');
    a.option('dick');
    type(a, 'Rev. C');
    let [polygon, label] = await a.annots();
    assertEqual([polygon.C, polygon.width, label.Contents], [[0, 0.5, 0.2], 2, 'Rev. C']);
    a.undo();
    [polygon, label] = await a.annots();
    assertEqual([polygon.C, polygon.width, label.Contents], [[0.85, 0, 0], 1, 'Rev. B']);
  });
});

test('Griffe: die Ecke vergrössert die Wolke, die Beschriftung wandert mit', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    a.tool('hand');
    a.hand.tap(a.at(100, 650));
    const knob = middle(a.$('.overlay [data-corner="end1"] .knob').getBoundingClientRect());
    a.hand.drag(knob, [knob[0] + 50 * a.scale(), knob[1] + 40 * a.scale()]);
    const [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [92, 552, 358, 708], 1.5);
    assertClose([label.Rect[0], label.Rect[3]], [350 + OFF, 700], 1.5);
  });
});

test('Doppeltipp ändert den Text, ein Schritt; leeren behält die Wolke', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    a.tool('hand');
    doubleTap(a, middle(labelBox(a)));
    assertEqual(editor(a)?.value, 'Rev. B');
    assertEqual(labelBox(a).width, 0); // nicht doppelt sichtbar
    type(a, 'Rev. C');
    assertEqual((await a.annots())[1].Contents, 'Rev. C');
    a.undo();
    assertEqual((await a.annots())[1].Contents, 'Rev. B');
    await pause();
    doubleTap(a, middle(labelBox(a)));
    type(a, '');
    assertEqual((await a.annots()).map((x) => x.Subtype), ['Polygon']);
    // Ohne Beschriftung: Doppeltipp auf den Rand.
    await pause();
    doubleTap(a, a.at(100, 650));
    assertEqual(editor(a)?.value, '');
    type(a, 'neu');
    assertClose(rectOf((await a.annots())[1]).slice(0, 1), [310], 1);
    // Öffnen und ohne Änderung verlassen: kein Schritt.
    await pause();
    doubleTap(a, middle(labelBox(a)));
    type(a, 'neu');
    assert(labelBox(a).width > 0, 'Beschriftung bleibt ausgeblendet');
    a.undo();
    assertEqual((await a.annots()).length, 1);
  });
});

test('Im Wolkenwerkzeug: ein Tipp wählt, ein Doppeltipp bearbeitet', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    await pause();
    a.hand.tap(middle(labelBox(a)));
    assertEqual([a.selected(), editor(a)], [true, null]);
    await pause();
    a.hand.tap(middle(labelBox(a)));
    assertEqual(editor(a), null);
    await pause();
    a.hand.tap(a.at(300, 300));
    await pause();
    doubleTap(a, a.at(100, 650));
    assertEqual(editor(a)?.value, 'Rev. B');
    type(a, 'Rev. B');
    assertEqual(a.elements().length, 1);
  });
});

test('Innen ist die Wolke kein Ziel, auch gewählt nicht', async () => {
  await inApp(async (a) => {
    a.tool('mark');
    a.hand.tap(a.at(200, 450));
    cloud(a, [80, 650], [400, 250], '');
    a.tool('hand');
    const frameWidth = () => a.$('.overlay .selection .frame')?.getBoundingClientRect().width ?? 0;
    a.hand.tap(a.at(200, 450));
    assert(a.selected() && frameWidth() < 60, 'Häkchen nicht gewählt');
    a.hand.tap(a.at(80, 450));
    assert(frameWidth() > 100, 'Wolke nicht gewählt');
    a.hand.tap(a.at(200, 450));
    assert(frameWidth() < 60, 'der Auswahlrahmen verdeckt das Innere');
    a.hand.tap(a.at(80, 450)).tap(a.at(300, 450));
    assertEqual(a.selected(), false);
  });
});

test('Eng umrahmter Leuchtstift bleibt wählbar, die Wolke am Rand auch', async () => {
  await inApp(async (a) => {
    a.tool('highlight');
    a.draw([150, 450], [350, 450]);
    await until(() => a.elements().length === 1, 'markiert');
    cloud(a, [135, 475], [385, 425], '');
    a.tool('hand');
    const width = () => a.$('.overlay .selection .frame').getBoundingClientRect().width;
    const marked = a.elements()[0].querySelector('.bounds, .hit').getBoundingClientRect().width;
    a.hand.tap(a.at(250, 450));
    assert(Math.abs(width() - marked - 8) < 3, 'die Wolke verdeckt das Umrahmte');
    await pause();
    a.hand.tap(a.at(135, 450));
    assert(width() > marked + 20, 'Wolke nicht gewählt');
  }, PHONE);
});

// Über 800 Bögen: die Trefferprüfung darf die App nicht anhalten.
test('Sehr grosse Wolke: ein Druck auf den Rand wählt sofort', async () => {
  const app = await openInApp(await makeLargePlanPdf(), { width: 1000, height: 900 });
  try {
    const a = driver(app);
    const page = a.pageBox();
    a.tool('cloud');
    a.hand.drag([page.left + 40, page.top + 80], [page.right - 40, page.bottom - 80]);
    type(a, '');
    await pause();
    a.tool('hand');
    const edge = [page.left + 40, page.top + 300];
    const started = performance.now();
    a.hand.tap(edge);
    const took = performance.now() - started;
    assert(a.selected(), 'Rand nicht getroffen');
    assert(took < 500, `${Math.round(took)} ms`);
  } finally {
    app.remove();
  }
});

test('Formularfeld in der Wolke bleibt ausfüllbar', async () => {
  const app = await openInApp(await makeFormPdf(), { width: 1000, height: 1700 });
  try {
    const a = driver(app);
    cloud(a, [175, 756], [426, 726], '');
    a.tool('hand');
    const name = a.$('.formLayer [data-field="Name"]');
    // Innen, fern vom Rand: das Feld liegt obenauf.
    assertEqual(a.doc.elementFromPoint(...a.at(300, 741)), name);
    // Am Feldrand unter dem breiten Rand der Wolke: gilt dem Feld.
    a.hand.tap(a.at(185, 741));
    assertEqual([a.doc.activeElement === name, a.selected()], [true, false]);
    a.hand.tap(a.at(175, 741)); // auf dem Strich: die Wolke
    assertEqual(a.selected(), true);
  } finally {
    app.remove();
  }
});

test('Optionen: Rot, Blau, Grün, Schwarz und dünn/dick, gemerkt für die nächste Wolke', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    const labels = a.all('.tool-options button').map((b) => b.getAttribute('aria-label'));
    assertEqual(labels, ['Rot', 'Blau', 'Grün', 'Schwarz', 'dünn', 'dick', 'Wolke mit Beschriftung', 'Wolke mit Pfeil und Textfeld', 'Wolke ohne Beschriftung']);
    const pressed = a.all('.tool-options [aria-pressed="true"]').map((b) => b.getAttribute('aria-label'));
    assertEqual(pressed, ['Rot', 'dünn', 'Wolke mit Beschriftung']);
    a.option('Blau');
    a.option('dick');
    a.draw([100, 700], [300, 600]);
    type(a, 'x');
    const [polygon] = await a.annots();
    assertEqual([polygon.C, polygon.width], [[0, 0.2, 0.7], 2]);
  });
});

test('Speichern und Werkzeugwechsel übernehmen die offene Beschriftung', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.draw([100, 700], [300, 600]);
    editor(a).value = 'offen';
    assertEqual((await a.annots())[1].Contents, 'offen');
    assertEqual(editor(a), null);
    a.draw([100, 400], [300, 300]);
    editor(a).value = 'zwei';
    a.tool('hand');
    assertEqual([editor(a), a.elements()[1].querySelector('text').textContent], [null, 'zwei']);
  });
});

test('Gedrehte Seite: Beschriftung am Bildschirm rechts oben daneben und aufrecht', async () => {
  await inApp(async (a) => {
    // /Rotate 90: am Bildschirm oben links ist (200, 300), rechts unten (300, 500).
    cloud(a, [200, 300], [300, 500], 'Messingzug');
    const box = labelBox(a);
    const [right, top] = a.at(200, 500);
    assertClose([box.left, box.top], [right + OFF * a.scale(), top], 2);
    assert(box.width > 2 * box.height, 'nicht waagrecht');
    const [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [192, 292, 308, 508], 1);
    assertClose([label.Rect[0], label.Rect[1], label.Rect[2]], [200, 500 + OFF, 214.4], 1);
  }, { rotation: 90 });
});

test('Handy: ohne Scrollen ziehen, Feld ab 16 px auf der Seite; zweiter Finger bricht ab', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    assertEqual(a.win.getComputedStyle(a.$('svg.overlay')).touchAction, 'none');
    const second = pointer(a, { pointerType: 'touch', pointerId: 2, isPrimary: false });
    a.hand.down(a.at(100, 600)).move(a.at(300, 400));
    assert(a.$('.overlay .shape-preview path'), 'keine Vorschau');
    second.down(a.at(300, 200));
    assertEqual(a.$('.overlay .shape-preview'), null);
    second.up(a.at(300, 200));
    a.hand.up(a.at(300, 400));
    assertEqual([a.elements().length, editor(a)], [0, null]);
    a.draw([100, 600], [560, 400]);
    const field = editor(a).getBoundingClientRect();
    const page = a.pageBox();
    assert(parseFloat(a.win.getComputedStyle(editor(a)).fontSize) >= 16, 'zu klein');
    assert(field.left >= page.left && field.right <= page.right, `${field.left}..${field.right}`);
    assert(field.height >= 16 && field.width >= 120, `${field.width}×${field.height}`);
  }, PHONE);
});

test('Grosser Plan am Handy: Bogen, Strich und Schrift folgen dem Massstab', async () => {
  const app = await openInApp(await makeLargePlanPdf(), { width: 390, height: 844 });
  try {
    const a = driver(app, { pointerType: 'touch' });
    const page = a.pageBox();
    const scale = page.width / 2384;
    assert(scale < 0.18, `${scale}`);
    const { bump, width, size } = cloudSizes(scale);
    assertEqual([bump, width, size], [72, 8, Math.round(14 / scale)]);
    a.tool('cloud');
    a.hand.drag([page.left + 60, page.top + 40], [page.left + 200, page.top + 120]);
    type(a, 'Rev. B');
    // Am Bildschirm lesbar.
    assert(Number(a.$('.overlay .cloud-label text').getAttribute('font-size')) > 13, 'Schrift zu klein');
    // Später gezoomt: die Grössen bleiben.
    a.$('#zoom-in').click();
    a.$('#zoom-in').click();
    const bytes = await a.save();
    const [polygon, label] = await savedAnnots(bytes);
    assertEqual([polygon.Subtype, polygon.width, label.Contents], ['Polygon', 8, 'Rev. B']);
    assertClose(label.Rect[3] - label.Rect[1], 1.2 * size, 0.5);
    const [x0, y1, x1, , , y0] = (await vertices(bytes));
    assertClose(x1 - x0, 140 / scale, 1);
    const view = await renderPage(bytes, 0, { scale: 0.5 });
    const first = cloudArcs([x0, y0, x1, y1], bump)[0];
    assert(first.r > 30, `${first.r}`);
    const [x, y] = [first.center[0], first.center[1] + first.r];
    assert(view.red([x - 3, y - 3, x + 3, y + 3]) > 0, 'kein Bogen');
    const box = view.redBox([label.Rect[0], label.Rect[1] + 0.25 * size, label.Rect[0] + 2 * size, label.Rect[3]]);
    assert(box.height > 0.6 * size && box.height < size, JSON.stringify(box));
  } finally {
    app.remove();
  }
});

test('Ohne Beschriftung: die Wolke steht sofort, gewählt, ohne Eingabefeld', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.option('Wolke ohne Beschriftung');
    a.hand.drag(a.at(100, 700), a.at(300, 600));
    assertEqual([a.elements().length, a.$('.cloud-editor'), a.selected()], [1, null, true]);
  });
});

test('Gewähltes ändern: mit der Hand antippen zeigt Farbe und Stärke, ein Klick ändert das Element', async () => {
  await inApp(async (a) => {
    a.tool('rect');
    a.hand.drag(a.at(100, 700), a.at(300, 600));
    a.tool('hand');
    assertEqual(a.$('.tool-options').hidden, true);
    a.hand.tap(a.at(100, 650)); // auf dem Strich
    assertEqual([a.selected(), a.$('.tool-options').hidden], [true, false]);
    const stroke = () => a.elements()[0].querySelector('rect:not(.bounds):not(.halo), path:not(.halo)');
    const before = [stroke().getAttribute('stroke'), Number(stroke().getAttribute('stroke-width'))];
    a.option('Rot');
    a.option('Stärke 4 pt');
    const after = [stroke().getAttribute('stroke'), Number(stroke().getAttribute('stroke-width'))];
    assert(after[0] !== before[0] && after[1] > before[1] * 1.5, `${before} -> ${after}`);
    assertEqual(a.selected(), true);
    a.undo();
    a.undo();
    assertEqual([stroke().getAttribute('stroke'), Number(stroke().getAttribute('stroke-width'))], before);
    // Abwählen: die Optionen verschwinden wieder.
    a.hand.tap(a.at(450, 200));
    assertEqual([a.selected(), a.$('.tool-options').hidden], [false, true]);
  });
});

test('Mit Pfeil: Textfeld mit Rahmen, abgesetzt; der Pfeil zeigt auf die Wolke und folgt dem Verschieben', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.option('Wolke mit Pfeil und Textfeld');
    a.draw([100, 700], [300, 600]);
    type(a, 'Rev. B');
    const leader = () => [...a.elements()[0].querySelectorAll('.cloud-leader')];
    assertEqual(leader().map((node) => node.localName), ['rect', 'path']);
    // Gespeichert: Wolke, Textfeld, Pfeil; die Spitze (zweites Ende) liegt an der Wolke.
    const [polygon, label, arrow] = await a.annots();
    assertEqual([polygon.Subtype, label.Subtype, label.Contents, arrow.Subtype], ['Polygon', 'FreeText', 'Rev. B', 'Line']);
    assertEqual(arrow.LE, ['None', 'OpenArrow']);
    const [x1, y1, x2, y2] = arrow.L;
    assert(x2 >= 300 && x2 <= 300 + 9 && y2 <= 700 && y2 >= 600, `Spitze nicht an der Wolke: ${arrow.L}`);
    assert(x1 > x2 + 20 && Math.abs(x1 - label.Rect[0]) < 1.5, `Anfang nicht am Textfeld: ${arrow.L} ${label.Rect}`);
    assertClose(y1, y2, 0.01);
    // Das Textfeld für sich unter die Wolke ziehen: der Pfeil zeigt nun nach oben.
    a.tool('hand');
    const from = middle(labelBox(a));
    const to = a.at(200, 480);
    a.hand.drag(from, to);
    const again = await a.annots();
    assertEqual([again.length, a.canUndo()], [3, true]);
    const [, moved, up] = again;
    assertClose(polygon.Rect, again[0].Rect, 0.01);
    assert(moved.Rect[3] < 600, `Textfeld nicht unter der Wolke: ${moved.Rect}`);
    const [ux1, uy1, ux2, uy2] = up.L;
    assertClose(ux1, ux2, 0.01);
    assert(uy2 > uy1 && uy2 <= 600 && uy2 >= 600 - 9 && ux2 > 100 && ux2 < 300, `Pfeil zeigt nicht auf die Wolke: ${up.L}`);
  });
});

test('Mit Pfeil, Textfeld auf der Wolke: nur der Rahmen, kein Pfeil; mit Einbetten nichts als Anmerkung', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    a.option('Wolke mit Pfeil und Textfeld');
    a.draw([100, 700], [300, 600]);
    type(a, 'Rev. B');
    a.tool('hand');
    a.hand.drag(middle(labelBox(a)), a.at(200, 650));
    assertEqual((await a.annots()).map((x) => x.Subtype), ['Polygon', 'FreeText']);
    assertEqual([...a.elements()[0].querySelectorAll('.cloud-leader')].map((node) => node.localName), ['rect']);
    assertEqual((await savedAnnots(await a.save({ flatten: true }))).length, 0);
  });
});
