// Oberfläche: Module einzeln und die echte App in einem Rahmen (iframe).
import { test, assert, assertEqual } from './runner.js';
import { createState, createStore } from '../js/model.js';
import { performSave, createSaveSheet } from '../js/savesheet.js';
import { bindHistory, historyShortcut, warnWhenDirty } from '../js/history.js';
import { createToolbar, TOOLS } from '../js/toolbar.js';
import { MSG } from '../js/messages.js';
import { makeTextPdf, makeOwnerProtectedPdf, makeHeaderlessPdf, makeMiscountedPdf } from './fixtures.js';
import { openPdf } from '../js/viewer.js';
import { loadApp, chooseFile, until } from './app-driver.js';

function dirtyStore() {
  const store = createStore(createState(new Uint8Array(1), 'a.pdf', 2));
  store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  return store;
}

const ready = (store, flatten = false) => ({
  state: store.get(), flatten, bytes: new Uint8Array(1), warnings: ['Hinweis'],
});

for (const result of ['saved', 'shared', 'downloaded', 'cancelled']) {
  test(`Speichern mit Ergebnis ${result}`, async () => {
    const store = dirtyStore();
    const calls = [];
    const pending = performSave(store, ready(store), {
      saveBytes: async (bytes, name) => { calls.push(name); return result; },
    });
    // Noch im Klick: kein await vor saveBytes.
    assertEqual(calls, ['a-bearbeitet.pdf']);
    const outcome = await pending;
    assertEqual(store.get().dirty, result === 'cancelled');
    // Warnungen gibt es nur, wenn wirklich gespeichert wurde.
    assertEqual(outcome, { result, warnings: result === 'cancelled' ? [] : ['Hinweis'] });
  });
}

test('Veralteter Export wird nie gespeichert', async () => {
  const store = dirtyStore();
  const prepared = ready(store);
  store.dispatch({ type: 'rotatePage', pageId: 'p2', by: 90 });
  const outcome = await performSave(store, prepared, { saveBytes: async () => { throw new Error('gespeichert'); } });
  assertEqual([outcome.result, store.get().dirty], ['stale', true]);
});

test('Änderung während des Speicherns bleibt ungespeichert', async () => {
  const store = dirtyStore();
  await performSave(store, ready(store), {
    saveBytes: async () => { store.dispatch({ type: 'rotatePage', pageId: 'p2', by: 90 }); return 'saved'; },
  });
  assertEqual(store.get().dirty, true);
});

// --- Das Blatt mit nachgebautem Export ---

// exports: je Aufruf { options, finish(), fail() }; saves: die gespeicherten Bytes.
async function testSheet(save = async () => 'saved', { sharing = false } = {}) {
  const html = await (await fetch(new URL('../index.html', import.meta.url))).text();
  const dialog = document.importNode(new DOMParser().parseFromString(html, 'text/html').querySelector('#save-sheet'), true);
  document.body.append(dialog);
  const exports = [];
  const saves = [];
  const downloads = [];
  const done = [];
  const errors = [];
  const sheet = createSaveSheet(dialog, { onDone: (texts) => done.push(texts), onError: (e) => errors.push(e.message) }, {
    exportPdf: (state, options) => new Promise((resolve, reject) => {
      const number = exports.length + 1;
      exports.push({
        options,
        finish: async () => { resolve({ bytes: Uint8Array.of(number), warnings: [] }); await tick(); },
        fail: async () => { reject(new Error('kaputt')); await tick(); },
      });
    }),
    saveBytes: (bytes, name) => { saves.push(bytes[0]); return save(bytes, name); },
    savesBySharing: () => sharing,
    downloadBytes: async (bytes, name) => { downloads.push([bytes[0], name]); return 'downloaded'; },
  });
  const part = (selector) => dialog.querySelector(selector);
  const flip = () => { part('#flatten').click(); };
  const shown = () => [part('#save-confirm').disabled, part('#save-status').textContent];
  return { sheet, dialog, part, exports, saves, downloads, done, errors, flip, shown, remove: () => dialog.remove() };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('Blatt: exportiert beim Öffnen, Tippen speichert sofort', async () => {
  const t = await testSheet();
  t.sheet.open(dirtyStore());
  assertEqual([t.exports.length, ...t.shown()], [1, true, MSG.PREPARING]);
  assert(document.activeElement === t.dialog, 'Fokus nicht auf dem Blatt');
  await t.exports[0].finish();
  assertEqual(t.shown(), [false, '']);
  assert(document.activeElement === t.part('#save-confirm'), 'Fokus nicht auf Speichern');
  t.part('#save-confirm').click();
  assertEqual(t.saves, [1]); // ohne await: innerhalb des Tippens
  await tick();
  assertEqual([t.dialog.open, t.done], [false, [[]]]);
  t.remove();
});

test('Blatt: Schalter umlegen exportiert neu, der alte Stand zählt nicht', async () => {
  const t = await testSheet();
  t.sheet.open(dirtyStore());
  t.flip();
  assertEqual(t.exports.map((e) => e.options), [{ flatten: false }, { flatten: true }]);
  await t.exports[0].finish(); // überholt
  assertEqual(t.shown(), [true, MSG.PREPARING]);
  await t.exports[1].finish();
  t.part('#save-confirm').click();
  assertEqual(t.saves, [2]);
  t.remove();
});

test('Blatt: Änderung am Dokument exportiert neu', async () => {
  const t = await testSheet();
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].finish();
  store.dispatch({ type: 'rotatePage', pageId: 'p2', by: 90 });
  assertEqual([t.exports.length, ...t.shown()], [2, true, MSG.PREPARING]);
  await t.exports[1].finish();
  t.part('#save-confirm').click();
  assertEqual(t.saves, [2]);
  t.remove();
});

test('Blatt: verweigert bleibt offen, nächstes Tippen speichert dieselben Bytes', async () => {
  let refuse = true;
  const t = await testSheet(async () => {
    if (refuse) throw Object.assign(new Error('nein'), { code: 'REFUSED' });
    return 'shared';
  });
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].finish();
  t.part('#save-confirm').click();
  await tick();
  assertEqual([t.dialog.open, store.get().dirty, t.done, t.errors, ...t.shown()],
    [true, true, [], [], false, MSG.TAP_AGAIN]);
  refuse = false;
  t.part('#save-confirm').click();
  await tick();
  assertEqual([t.saves, t.exports.length, t.dialog.open, store.get().dirty], [[1, 1], 1, false, false]);
  t.remove();
});

test('Blatt: Download wird angesagt und gilt als gespeichert', async () => {
  const t = await testSheet(async () => 'downloaded');
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].finish();
  t.part('#save-confirm').click();
  await tick();
  assertEqual([t.done, store.get().dirty], [[[`${MSG.DOWNLOADED}a-bearbeitet.pdf`]], false]);
  t.remove();
});

test('Blatt: Fehler beim Export schliesst und meldet, Dokument bleibt ungespeichert', async () => {
  const t = await testSheet();
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].fail();
  assertEqual([t.dialog.open, t.errors, store.get().dirty], [false, ['kaputt'], true]);
  t.remove();
});

test('Blatt: nach Abbrechen passiert nichts mehr', async () => {
  const t = await testSheet();
  const store = dirtyStore();
  t.sheet.open(store);
  t.part('#save-cancel').click();
  await t.exports[0].fail();
  store.dispatch({ type: 'rotatePage', pageId: 'p2', by: 90 });
  assertEqual([t.exports.length, t.saves, t.errors, t.dialog.open], [1, [], [], false]);
  t.remove();
});

test('Rückgängig und Wiederholen folgen dem Speicher', () => {
  const undo = document.createElement('button');
  const redo = document.createElement('button');
  const attach = bindHistory({ undo, redo });
  const store = createStore(createState(new Uint8Array(1), 'a.pdf', 1));
  attach(store);
  const state = () => [undo.disabled, redo.disabled];
  assertEqual(state(), [true, true]);
  store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  assertEqual(state(), [false, true]);
  undo.click();
  assertEqual([...state(), store.get().pages[0].addRotation], [true, false, 0]);
  redo.click();
  assertEqual([...state(), store.get().pages[0].addRotation], [false, true, 90]);

  const next = createStore(createState(new Uint8Array(1), 'b.pdf', 1));
  attach(next);
  assertEqual(state(), [true, true]);
  store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  assertEqual(state(), [true, true]); // der alte Speicher zählt nicht mehr
});

test('Tastenkürzel Cmd+Z und Umschalt+Cmd+Z', () => {
  const store = createStore(createState(new Uint8Array(1), 'a.pdf', 1));
  store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  const press = (init, target = document.body) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.addEventListener('keydown', (e) => historyShortcut(e, store), { once: true });
    target.dispatchEvent(event);
    return [event.defaultPrevented, store.get().pages[0].addRotation];
  };
  assertEqual(press({ key: 'z', metaKey: true }), [true, 0]);
  assertEqual(press({ key: 'Z', metaKey: true, shiftKey: true }), [true, 90]);
  assertEqual(press({ key: 'z' }), [false, 90]);
  // In einem Eingabefeld gehört Cmd+Z dem Feld.
  const input = document.body.appendChild(document.createElement('input'));
  assertEqual(press({ key: 'z', metaKey: true }, input), [false, 90]);
  input.remove();
});

test('Warnung beim Schliessen nur bei ungespeicherten Änderungen', () => {
  const ask = (store) => {
    const event = new Event('beforeunload', { cancelable: true });
    warnWhenDirty(event, store);
    return event.defaultPrevented;
  };
  assertEqual([ask(undefined), ask(createStore(createState(new Uint8Array(1), 'a.pdf', 1))), ask(dirtyStore())],
    [false, false, true]);
});

test('Werkzeugleiste: Standard Hand, Klick wählt, setOptions vorhanden', () => {
  const root = document.createElement('nav');
  const chosen = [];
  const toolbar = createToolbar(root, { onTool: (name) => chosen.push(name), onOption: () => {} });
  const active = () => [...root.querySelectorAll('[aria-pressed="true"]')].map((b) => b.dataset.tool);
  assertEqual(TOOLS.map((tool) => tool.name).join(), 'hand,text,mark,signature,photo,highlight,note,cloud,line,arrow,rect,ellipse,ink,underline,strike,measure');
  assertEqual(active(), ['hand']);
  root.querySelector('[data-tool="cloud"]').click();
  assertEqual([active(), chosen], [['cloud'], ['cloud']]);
  toolbar.setActive('text');
  toolbar.setOptions('text');
  assertEqual([active(), chosen], [['text'], ['cloud']]);
  for (const button of root.querySelectorAll('[data-tool]')) {
    assert(button.getAttribute('aria-label') && button.title && button.querySelector('svg'), button.dataset.tool);
  }
});

// --- Die echte App ---

const visible = (doc, selector) => [...doc.querySelectorAll(selector)]
  .filter((el) => el.getClientRects().length > 0);

async function tapSave(doc) {
  const confirm = doc.querySelector('#save-confirm');
  await until(() => !confirm.disabled, 'vorbereitet');
  confirm.click();
}

async function openedApp(width, height, pages = 2) {
  const app = await loadApp({ width, height });
  await chooseFile(app, new File([await makeTextPdf(pages)], 'Plan.pdf', { type: 'application/pdf' }));
  await until(() => !app.doc.querySelector('#topbar').hidden, 'geöffnet');
  return app;
}

test('390 px: alle Knöpfe mindestens 44×44, Werkzeugleiste unten', async () => {
  const app = await openedApp(390, 844);
  const { doc, win } = app;
  const buttons = visible(doc, '#topbar button, #tools button');
  assert(buttons.length >= 20, `nur ${buttons.length} Knöpfe`);
  for (const button of buttons) {
    const { width, height } = button.getBoundingClientRect();
    assert(width >= 44 && height >= 44, `${button.getAttribute('aria-label')}: ${width}×${height}`);
    assert(button.getAttribute('aria-label') && button.title, `ohne Beschriftung: ${button.outerHTML}`);
  }
  const topbar = doc.querySelector('#topbar');
  assert(topbar.scrollWidth <= 390 && doc.documentElement.scrollWidth <= 390, 'obere Leiste zu breit');
  for (const button of visible(doc, '#topbar button')) {
    assert(button.getBoundingClientRect().right <= 390, `ausserhalb: ${button.id}`);
  }
  const tools = doc.querySelector('#tools').getBoundingClientRect();
  assertEqual(Math.round(tools.bottom), win.innerHeight);
  const row = doc.querySelector('#tools .tool-row');
  assert(row.scrollWidth > row.clientWidth, 'Werkzeuge nicht scrollbar');

  doc.querySelector('#save').click();
  for (const el of visible(doc, '#save-sheet button, #save-sheet label')) {
    const { width, height } = el.getBoundingClientRect();
    assert(width >= 44 && height >= 44, `Blatt: ${el.textContent.trim()} ${width}×${height}`);
  }
  app.remove();
});

test('1280 px: Werkzeugleiste oben unter der Titelleiste', async () => {
  const app = await openedApp(1280, 800);
  const box = (selector) => app.doc.querySelector(selector).getBoundingClientRect();
  assertEqual(Math.round(box('#tools').top), Math.round(box('#topbar').bottom));
  assert(box('#viewer').top >= box('#tools').bottom - 0.5, 'Anzeige unter der Leiste');
  app.remove();
});

test('Öffnen, speichern, Ergebnis wieder öffnen', async () => {
  const app = await openedApp(390, 844, 3);
  const { doc, win } = app;
  let saved = null;
  let suggested = null;
  win.showSaveFilePicker = async ({ suggestedName }) => {
    suggested = suggestedName;
    return { createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) };
  };
  doc.querySelector('#save').click();
  const sheet = doc.querySelector('#save-sheet');
  assertEqual([sheet.open, sheet.querySelector('#save-name').textContent, sheet.querySelector('#flatten').checked],
    [true, 'Plan-bearbeitet.pdf', false]);
  await tapSave(doc);
  await until(() => !sheet.open, 'Blatt zu');
  assertEqual(suggested, 'Plan-bearbeitet.pdf');
  assertEqual((await openPdf(new Uint8Array(saved))).pageCount, 3);

  await chooseFile(app, new File([saved], suggested, { type: 'application/pdf' }));
  await until(() => doc.querySelector('#filename').textContent === suggested, 'wieder geöffnet');
  assertEqual(doc.querySelectorAll('.page').length, 3);
  app.remove();
});

test('Speichern-Dialog abgebrochen: Blatt zu, keine Meldung', async () => {
  const app = await openedApp(1280, 800);
  const { doc, win } = app;
  win.showSaveFilePicker = async () => { throw new win.DOMException('x', 'AbortError'); };
  doc.querySelector('#save').click();
  await tapSave(doc);
  await until(() => !doc.querySelector('#save-sheet').open, 'Blatt zu');
  assertEqual(doc.querySelector('#message').hidden, true);
  app.remove();
});

test('Fehler beim Speichern: Meldung, Dokument bleibt offen', async () => {
  const app = await openedApp(1280, 800);
  const { doc, win } = app;
  win.showSaveFilePicker = async () => { throw new win.Error('kaputt'); };
  doc.querySelector('#save').click();
  await tapSave(doc);
  await until(() => !doc.querySelector('#message').hidden, 'Meldung');
  assertEqual(doc.querySelector('#message-text').textContent, MSG.SAVE_FAILED);
  assertEqual([doc.querySelector('#save-sheet').open, doc.querySelector('#viewer').hidden], [false, false]);
  doc.querySelector('#message button').click();
  assertEqual(doc.querySelector('#message').hidden, true);
  app.remove();
});

test('Geschütztes PDF: Meldung, Startseite bleibt', async () => {
  const app = await loadApp({ width: 390, height: 844 });
  await chooseFile(app, new File([await makeOwnerProtectedPdf()], 'g.pdf'));
  await until(() => !app.doc.querySelector('#message').hidden, 'Meldung');
  assertEqual(app.doc.querySelector('#message-text').textContent, MSG.PROTECTED);
  assertEqual([app.doc.querySelector('#start').hidden, app.doc.querySelector('#topbar').hidden], [false, true]);
  app.remove();
});

test('Nicht speicherbares PDF: Meldung beim Öffnen, das offene Dokument bleibt', async () => {
  const app = await openedApp(390, 844);
  const { doc } = app;
  for (const make of [makeHeaderlessPdf, makeMiscountedPdf]) {
    await chooseFile(app, new File([await make()], 'x.pdf'));
    await until(() => !doc.querySelector('#message').hidden, 'Meldung');
    assertEqual(doc.querySelector('#message-text').textContent, MSG.UNSAVABLE);
    assertEqual([doc.querySelector('#filename').textContent, doc.querySelectorAll('.page').length], ['Plan.pdf', 2]);
    doc.querySelector('#message-close').click();
  }
  app.remove();
});

test('Kein Speicher zum Zeichnen: die Seite sagt es lesbar, auch im Dunkelmodus, und erholt sich', async () => {
  const app = await loadApp({ width: 390, height: 844 });
  const { doc, win } = app;
  const { prototype } = win.HTMLCanvasElement;
  const { getContext } = prototype;
  prototype.getContext = () => null; // so antwortet Safari, wenn nichts mehr frei ist
  await chooseFile(app, new File([await makeTextPdf(1)], 'a.pdf'));
  const note = () => doc.querySelector('.page > .page-error');
  await until(note, 'Meldung auf der Seite');
  const [box, page] = [note(), note().parentElement].map((el) => el.getBoundingClientRect());
  assertEqual([note().textContent, box.width, box.height], [MSG.PAGE_FAILED, page.width, page.height]);
  const style = win.getComputedStyle(note());
  assertEqual([style.pointerEvents, style.color], ['none', 'rgb(58, 70, 82)']);
  prototype.getContext = getContext;
  doc.querySelector('#viewer').dispatchEvent(new win.Event('scroll'));
  await until(() => !note() && doc.querySelector('canvas.base').width > 0, 'gezeichnet');
  app.remove();
});

test('Ohne Dialog und Teilen: Download wird in der App angesagt', async () => {
  const app = await openedApp(390, 844);
  const { doc, win } = app;
  win.showSaveFilePicker = undefined;
  Object.defineProperty(win.navigator, 'canShare', { value: undefined, configurable: true });
  const names = [];
  win.HTMLAnchorElement.prototype.click = function click() { names.push(this.download); };
  doc.querySelector('#save').click();
  await tapSave(doc);
  await until(() => !doc.querySelector('#message').hidden, 'Meldung');
  assertEqual([names, doc.querySelector('#message-text').textContent],
    [['Plan-bearbeitet.pdf'], 'Als Download gespeichert: Plan-bearbeitet.pdf']);
  assertEqual(doc.querySelector('#message').getAttribute('role'), 'status');
  app.remove();
});

// Nachgebaute Verweigerung in diesem Fenster bzw. in dem der App.
function refuse(win, how) {
  const denied = async () => { throw new win.DOMException('x', 'NotAllowedError'); };
  win.showSaveFilePicker = how === 'picker' ? denied : undefined;
  Object.defineProperty(win.navigator, 'maxTouchPoints', { value: 5, configurable: true });
  Object.defineProperty(win.navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(win.navigator, 'share', { value: denied, configurable: true });
  const names = [];
  win.HTMLAnchorElement.prototype.click = function click() { names.push(this.download); };
  return names;
}

for (const how of ['picker', 'share']) {
  test(`${how} verweigert: „Stattdessen herunterladen“ führt hinaus`, async () => {
    const app = await openedApp(390, 844);
    const { doc, win } = app;
    const names = refuse(win, how);
    doc.querySelector('#save').click();
    const button = doc.querySelector('#save-download');
    // Beim Dialog erst nach einer Verweigerung, beim Teilen von Anfang an.
    assertEqual(button.getClientRects().length > 0, how === 'share');
    await tapSave(doc);
    await until(() => doc.querySelector('#save-status').textContent === MSG.TAP_AGAIN, 'verweigert');
    const { width, height } = button.getBoundingClientRect();
    assert(width >= 44 && height >= 44, `${width}×${height}`);
    assertEqual([button.textContent.trim(), names, doc.querySelector('#save-status').textContent],
      ['Stattdessen herunterladen', [], MSG.TAP_AGAIN]);
    button.click();
    await until(() => !doc.querySelector('#save-sheet').open, 'Blatt zu');
    assertEqual([names, doc.querySelector('#message-text').textContent],
      [['Plan-bearbeitet.pdf'], 'Als Download gespeichert: Plan-bearbeitet.pdf']);
    app.remove();
  });
}

test('Blatt: wird geteilt, steht „Stattdessen herunterladen“ von Anfang an da und geht ohne zu teilen', async () => {
  const t = await testSheet(async () => 'cancelled', { sharing: true });
  const button = t.part('#save-download');
  const store = dirtyStore();
  t.sheet.open(store);
  assertEqual([button.hidden, button.disabled], [false, true]); // noch nicht fertig
  await t.exports[0].finish();
  assertEqual([button.hidden, button.disabled], [false, false]);
  t.flip();
  assertEqual([button.hidden, button.disabled], [false, true]);
  await t.exports[1].finish();
  button.click();
  await tick();
  assertEqual([t.saves, t.downloads, store.get().dirty, t.dialog.open], [[], [[2, 'a-bearbeitet.pdf']], false, false]);
  t.sheet.open(dirtyStore());
  await t.exports[2].finish();
  t.part('#save-confirm').click(); // Teilen abgebrochen
  assertEqual(button.disabled, true); // nicht beides zugleich
  await tick();
  assertEqual([t.saves, t.downloads.length, t.dialog.open], [[3], 1, false]);
  t.remove();
});

const refused = async () => { throw Object.assign(new Error('nein'), { code: 'REFUSED' }); };

test('Blatt: Download nach Verweigerung gilt als gespeichert', async () => {
  const t = await testSheet(refused);
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].finish();
  t.part('#save-confirm').click();
  await tick();
  t.part('#save-download').click();
  await tick();
  assertEqual([t.downloads, t.done, store.get().dirty, t.dialog.open],
    [[[1, 'a-bearbeitet.pdf']], [[`${MSG.DOWNLOADED}a-bearbeitet.pdf`]], false, false]);
  t.remove();
});

test('Blatt: nach Änderung oder Schalter kein Download des alten Stands', async () => {
  const t = await testSheet(refused);
  const store = dirtyStore();
  t.sheet.open(store);
  await t.exports[0].finish();
  t.part('#save-confirm').click();
  await tick();
  const button = t.part('#save-download');
  assertEqual(button.hidden, false);
  t.flip();
  assertEqual(button.hidden, true);
  button.click(); // auch ein durchgerutschter Klick speichert nichts Altes
  assertEqual([t.downloads, store.get().dirty], [[], true]);
  t.remove();
});
