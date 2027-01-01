// Änderungswolke in der echten App (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFormPdf, makePlanPdf } from './fixtures.js';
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
const labelBox = (a, i = 0) => a.elements()[i].querySelector('.cloud-label .hit')?.getBoundingClientRect() ?? null;
const middle = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const rectOf = (annot) => annot.Rect.map((value) => Math.round(value));
async function vertices(bytes) {
  const doc = await PDFDocument.load(bytes);
  const polygon = doc.getPage(0).node.Annots().lookup(0);
  return polygon.lookup(PDFName.of('Vertices')).asArray().map((value) => value.asNumber());
}

// Abstand der Beschriftung zum Rechteck bei den Werten des Briefs: Bogen 7.14 + 12/4.
const INSET = 10.14;
const doubleTap = (a, at) => a.hand.tap(at).tap(at);

test('Aufziehen, beschriften, ein Schritt: Polygon rot 1 pt, Beschriftung innen oben links', async () => {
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
    assertClose([label.Rect[0], label.Rect[3]], [100 + INSET, 700 - INSET], 0.5);
    assertClose(label.Rect[2], 300 - INSET, 0.5);
    // Am Bildschirm ebenso, ohne die Bögen zu berühren.
    const text = labelBox(a);
    const [left, top] = a.at(100, 700);
    assertClose([text.left - left, text.top - top], [INSET * a.scale(), INSET * a.scale()], 1);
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

test('Langer Text bricht in der Wolke um', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 500], 'Bewehrung gemäss Plan 17 ergänzen und Aussparung prüfen');
    const lines = a.all('.overlay .cloud-label text').map((node) => node.textContent);
    assert(lines.length > 1, `${lines}`);
    const [, label] = await a.annots();
    assertClose([label.Rect[0], label.Rect[2]], [100 + INSET, 300 - INSET], 0.5);
    assertClose(label.Rect[3] - label.Rect[1], lines.length * 14.4, 0.5);
    const text = labelBox(a);
    assert(text.right <= a.at(300 - INSET, 0)[0] + 1, `${text.right}`);
  });
});

test('Zu kleine Wolke: die Beschriftung läuft unten hinaus und bleibt ganz', async () => {
  await inApp(async (a) => {
    cloud(a, [200, 600], [260, 570], 'Türöffnung 10 cm nach links verschoben');
    const bytes = await a.save();
    const [, label] = await savedAnnots(bytes);
    const lines = a.all('.overlay .cloud-label text').length;
    assert(label.Rect[1] < 550, `${label.Rect}`);
    assertClose(label.Rect[3] - label.Rect[1], lines * 14.4, 0.5);
    const view = await renderPage(bytes, 0);
    assert(view.red([label.Rect[0], label.Rect[1], label.Rect[2], label.Rect[1] + 12]) > 0, 'letzte Zeile fehlt');
  });
});

test('Am unteren Seitenrand bleibt die Beschriftung auf der Seite', async () => {
  await inApp(async (a) => {
    cloud(a, [200, 60], [260, 30], 'Türöffnung 10 cm nach links verschoben');
    const [, label] = await a.annots();
    assert(label.Rect[1] >= -0.5 && label.Rect[3] > 60, `${label.Rect}`);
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
    assertClose([label.Rect[0], label.Rect[3]], [110, 590], 1);
    await pause();
    a.hand.drag(a.at(100, 650), a.at(150, 650));
    [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [142, 592, 358, 708], 1);
    assertClose([label.Rect[0], label.Rect[3]], [160, 590], 1);
    a.undo();
    a.undo();
    [polygon, label] = await a.annots();
    assertClose([label.Rect[0], label.Rect[3]], [110, 690], 1);
    // Auch die gewählte Wolke: an der Beschriftung zieht nur diese.
    await pause();
    a.hand.tap(a.at(100, 650));
    assert(a.selected(), 'nicht gewählt');
    const again = middle(labelBox(a));
    a.hand.drag(again, [again[0] + 40 * a.scale(), again[1]]);
    [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [92, 592, 308, 708], 1);
    assertClose(label.Rect[0], 150, 1);
    a.$('.delete-element').click();
    assertEqual([a.elements().length, (await a.annots()).length], [0, 0]);
    a.undo();
    assertEqual((await a.annots()).length, 2);
  });
});

test('Griffe: die Ecke vergrössert die Wolke, die Beschriftung bleibt innen und bricht neu um', async () => {
  await inApp(async (a) => {
    cloud(a, [100, 700], [300, 600], 'Rev. B');
    a.tool('hand');
    a.hand.tap(a.at(100, 650));
    const knob = middle(a.$('.overlay [data-corner="end1"] .knob').getBoundingClientRect());
    a.hand.drag(knob, [knob[0] + 50 * a.scale(), knob[1] + 40 * a.scale()]);
    const [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [92, 552, 358, 708], 1.5);
    assertClose([label.Rect[0], label.Rect[3]], [110, 690], 1);
    assertClose(label.Rect[2], 350 - INSET, 1.5);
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
    assertClose(rectOf((await a.annots())[1]).slice(0, 1), [110], 1);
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
  const app = await openInApp(await makePlanPdf(), { width: 1000, height: 900 });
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

test('Optionen: Rot, Blau, Grün, Schwarz und 1/2 pt, gemerkt für die nächste Wolke', async () => {
  await inApp(async (a) => {
    a.tool('cloud');
    const labels = a.all('.tool-options button').map((b) => b.getAttribute('aria-label'));
    assertEqual(labels, ['Rot', 'Blau', 'Grün', 'Schwarz', 'Stärke 1 pt', 'Stärke 2 pt']);
    const pressed = a.all('.tool-options [aria-pressed="true"]').map((b) => b.getAttribute('aria-label'));
    assertEqual(pressed, ['Rot', 'Stärke 1 pt']);
    a.option('Blau');
    a.option('Stärke 2 pt');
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

test('Gedrehte Seite: Beschriftung am Bildschirm innen oben links und aufrecht', async () => {
  await inApp(async (a) => {
    // /Rotate 90: am Bildschirm oben links ist (200, 300), rechts unten (300, 500).
    cloud(a, [200, 300], [300, 500], 'Messingzug');
    const box = labelBox(a);
    const [left, top] = a.at(200, 300);
    assertClose([box.left, box.top], [left + INSET * a.scale(), top + INSET * a.scale()], 2);
    assert(box.width > 2 * box.height, 'nicht waagrecht');
    const [polygon, label] = await a.annots();
    assertClose(polygon.Rect, [192, 292, 308, 508], 1);
    assertClose(label.Rect, [200 + INSET, 300 + INSET, 200 + INSET + 14.4, 500 - INSET], 1);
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
  const app = await openInApp(await makePlanPdf(), { width: 390, height: 844 });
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
