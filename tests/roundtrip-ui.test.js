// Gespeicherte Markierungen sind nach dem Wiederöffnen wieder änderbar (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp } from './app-driver.js';
import { driver, inApp, savedAnnots } from './shapes-driver.js';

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
