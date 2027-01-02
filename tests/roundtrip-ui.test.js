// Gespeicherte Markierungen sind nach dem Wiederöffnen wieder änderbar (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { driver, inApp, savedAnnots } from './shapes-driver.js';
import { makePlanPdf } from './fixtures.js';
import { textItemsOf } from './pdf-reader.js';
import { PDFDocument, PDFName } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const typeText = (a, selector, value) => {
  const field = a.$(selector);
  field.value = value;
  field.dispatchEvent(new a.win.Event('input', { bubbles: true }));
};

// Text, Häkchen, Rechteck und beschriftete Wolke; liefert die gespeicherte Datei.
async function marked(options) {
  let bytes = null;
  await inApp(async (a) => {
    a.tool('text');
    a.hand.tap(a.at(100, 750));
    typeText(a, 'textarea.text-editor', 'Grüsse aus Zürich');
    a.tool('mark');
    a.hand.tap(a.at(400, 750));
    a.tool('rect');
    a.hand.drag(a.at(100, 600), a.at(250, 500));
    a.tool('cloud');
    a.hand.drag(a.at(300, 600), a.at(500, 450));
    typeText(a, '.cloud-editor', 'Rev. B');
    a.tool('hand');
    assertEqual(a.elements().length, 4);
    bytes = await a.save(options);
  });
  return bytes;
}

async function reopened(bytes, body) {
  const app = await openInApp(bytes);
  try {
    await body(driver(app));
  } finally {
    app.remove();
  }
}

test('Wiederöffnen: Text, Häkchen, Form und Wolke sind wieder Elemente, verschiebbar, und stehen nicht doppelt', async () => {
  const bytes = await marked();
  const first = await savedAnnots(bytes);
  assert(first.length >= 4, `${first.length} Anmerkungen`);
  await reopened(bytes, async (a) => {
    assertEqual([a.elements().length, a.canUndo()], [4, false]);
    // Das Rechteck lässt sich mit der Hand verschieben.
    a.hand.tap(a.at(100, 550));
    assertEqual(a.selected(), true);
    a.hand.drag(a.at(100, 550), a.at(140, 550));
    const again = await a.annots();
    assertEqual(again.length, first.length);
    const square = (list) => list.find((annot) => annot.Subtype === 'Square').Rect;
    assertClose(square(again)[0] - square(first)[0], 40, 2);
    // Der Text lässt sich wieder öffnen.
    a.tool('text');
    a.hand.tap(a.at(110, 745));
    assertEqual(a.$('textarea.text-editor')?.value, 'Grüsse aus Zürich');
  });
});

test('Wiederöffnen nach «Endgültig einbetten»: nichts wird wieder Element', async () => {
  const bytes = await marked({ flatten: true });
  await reopened(bytes, async (a) => {
    assertEqual(a.elements().length, 0);
  });
});

// --- Masse ---

const CROP = [30, 40];
const measureTexts = (a) => a.all('.overlay .element .measure text').map((text) => text.textContent);

// Der Plan (A3 quer, UserUnit 2, versetztes Blatt) in der App, der ganze Plan im Fenster.
async function onPlan(bytes, body) {
  const app = await openInApp(bytes, { width: 1280, height: 800, name: 'plan.pdf' });
  app.win.confirm = () => true;
  const a = driver(app);
  a.hand = pointer(app);
  // Fensterkoordinaten eines PDF-Punkts, um (dx, dy) Pixel daneben.
  a.client = ([x, y], dx = 0, dy = 0) => {
    const box = a.pageBox();
    const scale = box.width / 1191;
    return [box.left + (x - CROP[0]) * scale + dx, box.top + (842 - (y - CROP[1])) * scale + dy];
  };
  a.scaleText = () => a.$('.tool-options [data-option="scale"]').textContent;
  a.choose = (label) => a.all('.tool-options button').find((button) => button.getAttribute('aria-label') === label).click();
  a.measureTool = async () => {
    a.tool('measure');
    await until(() => a.$('.tool-options [data-option="snap"]').getAttribute('aria-busy') === 'false', 'Linien gelesen');
  };
  try {
    for (let i = 0; i < 3; i += 1) a.$('#zoom-out').click();
    await body(a);
  } finally {
    app.remove();
  }
}

// Die 200-pt-Kante bei 1:100 gemessen (UserUnit 2: 14.11 m); liefert die gespeicherte Datei.
async function measured(plan, options) {
  let bytes = null;
  await onPlan(plan.bytes, async (a) => {
    const [p, q] = plan.ends;
    await a.measureTool();
    a.hand.tap(a.client(p, 3, 3));
    assertEqual(a.$('#scale-sheet').open, true);
    const input = a.$('#scale-input');
    input.value = '1:100';
    input.dispatchEvent(new a.win.Event('input', { bubbles: true }));
    a.$('#scale-accept').click();
    await until(() => a.$('.overlay .measure-preview'), 'erster Punkt gesetzt');
    a.hand.tap(a.client(q, -3, 2));
    assertEqual(measureTexts(a), ['14.11 m']);
    a.tool('hand');
    bytes = await a.save(options);
  });
  return bytes;
}

// Die Mass-Anmerkungen der ersten Seite: [{ Rect, Contents, L }], und die Fassung der eigenen Daten.
async function measuresIn(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const raw = doc.getInfoDict().lookup(PDFName.of('PDFWerk'));
  const lines = (await savedAnnots(bytes)).filter((annot) => annot.Subtype === 'Line');
  return { lines, version: raw ? JSON.parse(raw.decodeText()).v : null };
}

test('Wiederöffnen: Mass und Massstab sind wieder da, gleicher Wert, weiter änderbar und nicht doppelt', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: CROP });
  const [p, q, r] = plan.ends;
  const bytes = await measured(plan);
  const first = await measuresIn(bytes);
  assertEqual([first.lines.length, first.lines[0].Contents, first.lines[0].L, first.version], [1, '14.11 m', [...p, ...q], 2]);
  await onPlan(bytes, async (a) => {
    assertEqual([a.elements().length, measureTexts(a), a.canUndo()], [1, ['14.11 m'], false]);
    // Der Massstab der Seite ist wieder da: Ein neues Mass fragt nicht danach.
    await a.measureTool();
    assertEqual(a.scaleText(), '1:100');
    a.hand.tap(a.client(q, 2, 2));
    a.hand.tap(a.client(r, 2, 2));
    assertEqual([a.$('#scale-sheet').open, measureTexts(a)], [false, ['14.11 m', '7.06 m']]);
    // Das alte Mass lässt sich wählen und ändern.
    a.tool('hand');
    a.hand.tap(a.client([(p[0] + q[0]) / 2, p[1]]));
    assertEqual(a.selected(), true);
    a.choose('Zentimeter');
    assertEqual(measureTexts(a), ['1411.1 cm', '7.06 m']);
    const again = await measuresIn(await a.save());
    assertEqual([again.lines.map((line) => line.Contents).sort(), again.version], [['1411.1 cm', '7.06 m'], 2]);
  });
});

test('Wiederöffnen nach «Endgültig einbetten»: das Mass ist fest, der Massstab der Seite bleibt', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: CROP });
  const [, q, r] = plan.ends;
  const bytes = await measured(plan, { flatten: true });
  assertEqual((await measuresIn(bytes)).lines.length, 0);
  assert((await textItemsOf(bytes, 0)).some((item) => item.str === '14.11 m'), 'Zahl fehlt im Seiteninhalt');
  await onPlan(bytes, async (a) => {
    assertEqual(a.elements().length, 0);
    await a.measureTool();
    assertEqual(a.scaleText(), '1:100');
    a.hand.tap(a.client(q, 2, 2));
    a.hand.tap(a.client(r, 2, 2));
    assertEqual([a.$('#scale-sheet').open, measureTexts(a)], [false, ['7.06 m']]);
  });
});

test('Wiederöffnen: ein in einem anderen Programm verschobenes Mass bleibt fremde Anmerkung', async () => {
  const plan = await makePlanPdf({ userUnit: 2, cropOffset: CROP });
  const doc = await PDFDocument.load(await measured(plan), { updateMetadata: false });
  const annots = doc.getPage(0).node.Annots();
  const line = annots.lookup(0);
  const rect = line.lookup(PDFName.of('Rect')).asArray().map((value) => value.asNumber());
  const moved = rect.map((value, i) => value + (i % 2 ? 0 : 5));
  line.set(PDFName.of('Rect'), doc.context.obj(moved));
  await onPlan(await doc.save({ updateFieldAppearances: false }), async (a) => {
    assertEqual(a.elements().length, 0);
    await a.measureTool();
    assertEqual(a.scaleText(), '1:100'); // der Massstab der Seite kommt trotzdem
    a.tool('hand');
    const { lines, version } = await measuresIn(await a.save());
    assertEqual([lines.length, lines[0].Contents, version], [1, '14.11 m', 2]);
    assertClose(lines[0].Rect, moved, 0.001);
  });
});
