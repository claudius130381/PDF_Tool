// Fotos in der echten App (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, loadApp, chooseFile, pointer, until } from './app-driver.js';
import { makeTextPdf, makeRotatedPdf, makePhoto, withExif, withPngExif } from './fixtures.js';
import { annotsOf, textItemsOf } from './pdf-reader.js';
import { imagesIn, colorsOn } from './photo-reader.js';
import { openPdf } from '../js/viewer.js';
import { MSG } from '../js/messages.js';

const PHONE = { width: 390, height: 844 };
const MAC = { width: 1000, height: 900 };
const TURNED = ['blau', 'rot', 'gelb', 'grün'];
const UPRIGHT = ['rot', 'grün', 'blau', 'gelb'];

const jpeg = (bytes, name = 'foto.jpg') => new File([bytes], name, { type: 'image/jpeg' });
const note = (name = 'notiz.txt') => new File(['kein Bild'], name, { type: 'text/plain' });

function driver(app) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const a = {
    ...app, $, all,
    finger: pointer(app, { pointerType: 'touch' }),
    mouse: pointer(app),
    sheet: () => $('#photo-sheet'),
    rows: () => all('#photo-list li'),
    names: () => all('#photo-list li').map((row) => row.querySelector('.photo-name').textContent),
    elements: () => all('.overlay .element'),
    pages: () => all('.page'),
    // Wählt Dateien wie im Datei-Dialog.
    async pick(files, input = '#photo-files') {
      const transfer = new win.DataTransfer();
      for (const file of files) transfer.items.add(new win.File([await file.arrayBuffer()], file.name, { type: file.type }));
      $(input).files = transfer.files;
      $(input).dispatchEvent(new win.Event('change'));
    },
    // Dasselbe, und wartet, bis alle gelesen sind.
    async choose(files) {
      await a.pick(files);
      await until(() => !$('#photo-insert').disabled, 'Fotos gelesen');
    },
    async insert() {
      $('#photo-insert').click();
      await until(() => !a.sheet().open, 'eingefügt');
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
  };
  return a;
}

async function inApp(body, { bytes, size = MAC } = {}) {
  const app = await openInApp(bytes ?? await makeTextPdf(2), size);
  try {
    await body(driver(app));
  } finally {
    app.remove();
  }
}

// Farben der Ecken eines Rechtecks auf einem gezeichneten Canvas oder Bild.
function cornersOf(source, width, height) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);
  return [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].map(([u, v]) => {
    const [r, g, b] = ctx.getImageData(Math.floor(u * width), Math.floor(v * height), 1, 1).data;
    if (r > 200 && g > 150) return b > 200 ? 'weiss' : 'gelb';
    return { [r]: 'rot', [g]: 'grün', [b]: 'blau' }[Math.max(r, g, b)];
  });
}

async function previewCorners(win, node) {
  const image = new win.Image();
  image.src = node.getAttribute('href');
  await image.decode();
  return [image.naturalWidth, image.naturalHeight, ...cornersOf(image, 100, 100)];
}

test('Der Foto-Knopf öffnet die Auswahl; „Aufnehmen“ nur bei Touch', async () => {
  await inApp(async (a) => {
    const opened = [];
    for (const id of ['photo-files', 'photo-camera']) a.$(`#${id}`).click = () => opened.push(id);
    assertEqual([a.$('#photo-files').multiple, a.$('#photo-files').accept, a.$('#photo-camera').getAttribute('capture')],
      [true, 'image/*', 'environment']);
    const options = () => a.all('.tool-options button').map((button) => button.textContent);
    a.$('[data-tool="photo"]').click();
    assertEqual([opened, options()], [['photo-files'], ['Fotos wählen']]);
    const real = a.win.matchMedia.bind(a.win);
    a.win.matchMedia = (query) => (query.includes('coarse') ? { matches: true } : real(query));
    a.$('[data-tool="photo"]').click();
    assertEqual(options(), ['Fotos wählen', 'Aufnehmen']);
    a.all('.tool-options button')[1].click();
    assertEqual(opened, ['photo-files', 'photo-files', 'photo-camera']);
    await a.pick([jpeg(await makePhoto(400, 300))], '#photo-camera');
    await until(() => !a.$('#photo-insert').disabled, 'gelesen');
    assertEqual(a.$('#photo-capture').hidden, false);
  });
});

test('Ein Foto auf die Seite: 240 pt in der Mitte, ausgewählt, ein Rückgängig-Schritt', async () => {
  await inApp(async (a) => {
    a.$('[data-tool="photo"]').click();
    await a.choose([jpeg(await makePhoto(1200, 900))]);
    assertEqual(a.all('#photo-target button').map((b) => [b.textContent, b.getAttribute('aria-pressed')]),
      [['Auf diese Seite', 'true'], ['Als Fotoseite', 'false']]);
    assertEqual([a.$('#photo-target').hidden, a.$('#photo-grid').hidden, a.$('.photo-caption').hidden], [false, true, true]);
    // Vorher gemessen: mit dem Werkzeug Hand verschwindet danach der Optionsstreifen.
    const was = a.pages()[0].getBoundingClientRect();
    const view = a.$('#viewer').getBoundingClientRect();
    const middle = (Math.max(was.top, view.top) + Math.min(was.bottom, view.bottom)) / 2 - was.top;
    await a.insert();
    assertEqual(a.elements().length, 1);
    const page = a.pages()[0].getBoundingClientRect();
    const box = a.$('.element .bounds').getBoundingClientRect();
    assertClose([box.width, box.width / box.height], [240 * (page.width / 595), 4 / 3], 1);
    assertClose(box.left + box.width / 2, page.left + page.width / 2, 1);
    assertClose(box.top + box.height / 2 - page.top, middle, 1);
    assert(a.$('.overlay .selection'), 'nicht ausgewählt');
    assertEqual(a.$('[data-tool="hand"]').getAttribute('aria-pressed'), 'true');
    await until(() => a.$('.element image').hasAttribute('href'), 'Vorschau');
    a.$('#undo').click();
    assertEqual([a.elements().length, a.$('#undo').disabled], [0, true]);
    a.$('#redo').click();
    assertEqual(a.elements().length, 1);
  });
});

test('Foto verschieben, vergrössern mit festem Verhältnis, löschen, speichern am selben Ort', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(1200, 900))]);
    await a.insert();
    const bounds = () => a.$('.element .bounds').getBoundingClientRect();
    const before = bounds();
    const center = [before.left + before.width / 2, before.top + before.height / 2];
    a.finger.drag(center, [center[0] + 40, center[1] + 60]);
    assertClose([bounds().left - before.left, bounds().top - before.top], [40, 60], 1);
    const knob = a.$('[data-corner="right bottom"] .knob').getBoundingClientRect();
    a.finger.drag([knob.left + 5, knob.top + 5], [knob.left + 65, knob.top + 10]);
    assertClose(bounds().width, before.width + 60, 1);
    assertClose(bounds().width / bounds().height, 4 / 3, 0.01);
    const page = a.pages()[0].getBoundingClientRect();
    const scale = page.width / 595;
    const now = bounds();
    const rect = [(now.left - page.left) / scale, (page.bottom - now.bottom) / scale,
      (now.right - page.left) / scale, (page.bottom - now.top) / scale];
    for (const flatten of [false, true]) {
      const saved = await a.save({ flatten });
      // Mit offenem Schloss eine Anmerkung, eingebettet Teil der Seite.
      assertEqual([(await colorsOn(saved, 0)).corners(rect), (await annotsOf(saved, 0)).length], [UPRIGHT, flatten ? 0 : 1]);
    }
    a.$('.delete-element').click();
    assertEqual(a.elements().length, 0);
  });
});

test('Original mit EXIF-Drehung: Vorschau und Datei aufrecht, auch auf gedrehter Seite', async () => {
  for (const bytes of [await makeTextPdf(1), await makeRotatedPdf()]) {
    await inApp(async (a) => {
      await a.choose([jpeg(withExif(await makePhoto(1600, 1200), 6))]);
      a.$('[data-quality="original"]').click();
      await a.insert();
      await until(() => a.$('.element image').hasAttribute('href'), 'Vorschau');
      assertEqual(await previewCorners(a.win, a.$('.element image')), [1200, 1600, ...TURNED]);
      const box = a.$('.element .bounds').getBoundingClientRect();
      assertClose(box.width / box.height, 3 / 4, 0.01);
      const saved = await a.save();
      const [stored] = await imagesIn(saved);
      assertEqual([stored.width, stored.height], [1600, 1200]);
      const opened = await openPdf(saved);
      const page = await opened.pdf.getPage(1);
      const shown = a.pages()[0].getBoundingClientRect();
      const viewport = page.getViewport({ scale: 1 });
      const canvas = document.createElement('canvas');
      Object.assign(canvas, { width: viewport.width, height: viewport.height });
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      const k = viewport.width / shown.width;
      const crop = document.createElement('canvas');
      Object.assign(crop, { width: 100, height: 100 });
      crop.getContext('2d').drawImage(canvas, (box.left - shown.left) * k, (box.top - shown.top) * k, box.width * k, box.height * k, 0, 0, 100, 100);
      assertEqual(cornersOf(crop, 100, 100), TURNED);
      await opened.pdf.destroy();
    }, { bytes });
  }
});

test('12 Fotos im Raster 4: drei Seiten hinter der aktuellen, in der gewählten Reihenfolge', async () => {
  await inApp(async (a) => {
    const files = await Promise.all(Array.from({ length: 12 }, async (_, i) => jpeg(await makePhoto(300 + i, 200), `f${i + 1}.jpg`)));
    await a.choose(files);
    assertEqual(a.names(), files.map((file) => file.name));
    assertEqual([a.$('#photo-target').hidden, a.$('#photo-grid').hidden], [true, false]);
    assertEqual(a.$('#photo-grid [aria-pressed="true"]').textContent, '2');
    a.$('[data-grid="4"]').click();
    a.all('.photo-caption').forEach((field, i) => { if (i < 2) field.value = i ? 'Ост' : 'Mast ✓ Süd'; });
    await a.insert();
    assertEqual(a.pages().length, 5);
    await until(() => a.pages()[1].querySelector('canvas.base').width > 0, 'Fotoseite gezeichnet');
    const top = a.pages()[1].getBoundingClientRect().top - a.$('#viewer').getBoundingClientRect().top;
    assert(Math.abs(top) < 20, `nicht zur ersten Fotoseite gerollt: ${top}`);
    const saved = await a.save();
    assertEqual(a.$('#message-text').textContent, MSG.CHAR_REPLACED);
    assertEqual(await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await textItemsOf(saved, i))[0]?.str ?? '')),
      ['Seite 1 Zeile 1', '', '', '', 'Seite 2 Zeile 1']);
    assertEqual((await annotsOf(saved, 1)).map((annot) => annot.contentsObj.str), ['Mast ✓ Süd', 'Ост']);
    assertEqual((await imagesIn(saved)).map(({ width }) => width), files.map((_, i) => 300 + i));
    const flat = await a.save({ flatten: true });
    assertEqual((await textItemsOf(flat, 1)).map((item) => item.str), ['Mast ? Süd', '???']);

    a.$('#undo').click();
    assertEqual([a.pages().length, a.elements().length, a.$('#undo').disabled], [2, 0, true]);
    a.$('#redo').click();
    assertEqual([a.pages().length, a.elements().length], [5, 2]);
    // Die Ansicht blieb bei der Seite dahinter: zu den Fotos zurückrollen.
    a.pages()[1].scrollIntoView();
    await until(() => a.pages()[1].querySelector('canvas.base').width > 0, 'nach Wiederholen gezeichnet');
  });
});

test('Bildunterschrift lässt sich nach dem Einfügen ändern', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(400, 300)), jpeg(await makePhoto(400, 300))]);
    a.$('.photo-caption').value = 'Mast 3';
    await a.insert();
    const box = a.$('.element .hit').getBoundingClientRect();
    const at = [box.left + 5, box.top + box.height / 2];
    a.mouse.tap(at).tap(at);
    await until(() => a.$('.text-editor'), 'Eingabefeld');
    a.$('.text-editor').value = 'Mast 4';
    a.$('[data-tool="hand"]').click();
    assertEqual(a.$('.element').textContent, 'Mast 4');
  });
});

test('Ein Foto als Fotoseite; die Anzeige nutzt eine verkleinerte Fassung, die Datei das Original', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(withExif(await makePhoto(6000, 4000), 6))]);
    a.$('[data-target="pages"]').click();
    assertEqual([a.$('#photo-grid').hidden, a.$('.photo-caption').hidden], [true, false]);
    a.$('[data-quality="original"]').click();
    await a.insert();
    await until(() => a.pages()[1].querySelector('canvas.base').width > 0, 'gezeichnet');
    const saved = await a.save();
    assertEqual((await imagesIn(saved)).map(({ width, height }) => [width, height]), [[6000, 4000]]);
    assertEqual((await colorsOn(saved, 1)).at([60, 800]), 'blau');
    const canvas = a.pages()[1].querySelector('canvas.base');
    const k = canvas.width / 595.28;
    assertEqual([...canvas.getContext('2d').getImageData(60 * k, 42 * k, 1, 1).data].indexOf(255) >= 0, true);
  });
});

test('Qualität: Vorgabe Mittel, Grösse je Stufe und insgesamt, Datei wird entsprechend kleiner', async () => {
  const file = jpeg(await makePhoto(6000, 4000));
  const sizes = [];
  for (const quality of ['klein', 'mittel', 'original']) {
    await inApp(async (a) => {
      await a.choose([file, file]);
      assertEqual(a.$('#photo-quality [aria-pressed="true"]').dataset.quality, 'mittel');
      assertEqual(a.$('#photo-total').textContent, 'ca. 1.1 MB insgesamt'); // 2 × 2000 × 1333 × 0.2
      assertEqual(a.$('[data-quality="klein"] small').textContent, 'ca. 0.2 MB');
      a.$(`[data-quality="${quality}"]`).click();
      const expected = quality === 'original' ? `ca. ${((2 * file.size) / 1e6).toFixed(1)} MB insgesamt` : null;
      if (expected) assertEqual(a.$('#photo-total').textContent, expected);
      await a.insert();
      sizes.push((await a.save()).length);
    });
  }
  assert(sizes[0] * 2 < sizes[1] && sizes[1] * 2 < sizes[2], `Grössen ${sizes}`);
});

test('Viele grosse Fotos in „Original“: ein Hinweis rät zu „Mittel“', async () => {
  const small = await makePhoto(400, 300);
  // Hinter dem Ende des Bilds steht Füllmaterial: 41 MB je Datei.
  const big = (name) => new File([small, new Uint8Array(41e6)], name, { type: 'image/jpeg' });
  await inApp(async (a) => {
    const hint = () => (a.$('#photo-hint').getClientRects().length > 0 ? a.$('#photo-hint').textContent : '');
    await a.choose([big('a.jpg')]);
    a.$('[data-quality="original"]').click();
    assertEqual(hint(), ''); // 41 MB
    await a.choose([big('b.jpg')]);
    assertEqual(hint(), MSG.PHOTO_HEAVY);
    a.$('[data-quality="mittel"]').click();
    assertEqual(hint(), '');
    a.$('[data-quality="original"]').click();
    a.$('#photo-list .photo-remove').click();
    assertEqual(hint(), '');
  }, { size: PHONE });
});

test('Unlesbare Dateien werden genannt und ausgelassen, der Rest kommt hinein', async () => {
  await inApp(async (a) => {
    const good = await makePhoto(400, 300);
    await a.choose([jpeg(good, 'a.jpg'), note(), jpeg(good.slice(0, 2000), 'kaputt.jpg'), jpeg(good, 'b.jpg')]);
    const expected = MSG.PHOTO_FAILED(2, ['notiz.txt', 'kaputt.jpg']);
    assertEqual([a.names(), a.$('#photo-status').textContent], [['a.jpg', 'b.jpg'], expected]);
    assert(expected.startsWith('2 Datei(en) liessen sich nicht als Bild lesen und wurden ausgelassen') && expected.includes('kaputt.jpg'));
    await a.insert();
    assertEqual([a.pages().length, a.$('#message').hidden, a.$('#message-text').textContent], [3, false, expected]);
  });
});

test('Nur Unlesbares: Meldung, Blatt zu, App bedienbar', async () => {
  await inApp(async (a) => {
    await a.pick([note()]);
    await until(() => !a.$('#message').hidden, 'Meldung');
    assertEqual([a.sheet().open, a.$('#message-text').textContent], [false, MSG.PHOTO_FAILED(1, ['notiz.txt'])]);
    await a.choose([jpeg(await makePhoto(400, 300))]);
    await a.insert();
    assertEqual(a.elements().length, 1);
  });
});

test('Liste: weitere Fotos, entfernen, per Ziehen und Tastatur umordnen', async () => {
  await inApp(async (a) => {
    const bytes = await makePhoto(400, 300);
    await a.choose(['a', 'b', 'c'].map((name) => jpeg(bytes, name)));
    await a.choose([jpeg(bytes, 'd')]);
    assertEqual(a.names(), ['a', 'b', 'c', 'd']);
    a.rows()[1].querySelector('.photo-remove').click();
    assertEqual(a.names(), ['a', 'c', 'd']);
    a.all('.photo-caption')[0].value = 'erstes';
    const middle = (el) => {
      const box = el.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2];
    };
    const handle = a.rows()[0].querySelector('.photo-handle');
    assertEqual(a.win.getComputedStyle(handle).touchAction, 'none');
    handle.scrollIntoView();
    const from = middle(handle);
    const step = a.rows()[1].getBoundingClientRect().top - a.rows()[0].getBoundingClientRect().top;
    a.finger.down(from).move([from[0], from[1] + step]);
    assertEqual([a.names(), handle.isConnected], [['c', 'a', 'd'], true]);
    a.finger.move([from[0], from[1] + 2 * step]).up([from[0], from[1] + 2 * step]);
    assertEqual(a.names(), ['c', 'd', 'a']);
    const key = (name) => handle.dispatchEvent(new a.win.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    handle.focus();
    key('ArrowUp');
    assertEqual([a.names(), a.doc.activeElement === handle], [['c', 'a', 'd'], true]);
    await a.insert();
    assertEqual(a.$('.element').textContent, 'erstes');
    const [first] = a.all('.element .hit').map((el) => el.getBoundingClientRect());
    const page = a.pages()[1].getBoundingClientRect();
    assert(first.top > page.top + page.height / 2, 'Unterschrift nicht beim zweiten Foto');
  });
});

test('Alle entfernt: Einfügen gesperrt', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(400, 300))]);
    a.$('.photo-remove').click();
    assertEqual([a.rows().length, a.$('#photo-insert').disabled, a.sheet().open], [0, true, true]);
  });
});

test('Fortschritt und Abbrechen: nichts eingefügt, die Auswahl bleibt', async () => {
  await inApp(async (a) => {
    const bytes = await makePhoto(3000, 2000);
    await a.choose(Array.from({ length: 6 }, (_, i) => jpeg(bytes, `f${i}`)));
    a.$('.photo-caption').value = 'bleibt';
    const steps = new Set();
    const watch = new a.win.MutationObserver(() => {
      steps.add(a.$('#photo-step').textContent);
      if (a.$('#photo-step').textContent === 'Foto 3 von 6 …') a.$('#photo-cancel').click();
    });
    watch.observe(a.$('#photo-step'), { childList: true, characterData: true, subtree: true });
    a.$('#photo-insert').click();
    assertEqual([a.$('#photo-progress').hidden, a.$('#photo-form').hidden, a.$('#photo-insert').disabled], [false, true, true]);
    await until(() => !a.$('#photo-form').hidden, 'zurück zur Auswahl');
    watch.disconnect();
    assert(steps.has('Foto 1 von 6 …') && steps.has('Foto 3 von 6 …') && !steps.has('Foto 5 von 6 …'), [...steps].join());
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertEqual([a.pages().length, a.elements().length, a.$('#undo').disabled, a.sheet().open], [2, 0, true, true]);
    assertEqual([a.rows().length, a.$('.photo-caption').value], [6, 'bleibt']);
    a.$('#photo-cancel').click();
    await until(() => !a.sheet().open, 'Blatt zu');
    assertEqual(a.$('[data-tool="hand"]').getAttribute('aria-pressed'), 'true');
  });
});

test('Abbrechen beim Aufbau der Seiten: nichts eingefügt', async () => {
  await inApp(async (a) => {
    const bytes = await makePhoto(600, 400, { type: 'image/png' });
    await a.choose(Array.from({ length: 6 }, (_, i) => new File([bytes], `f${i}.png`, { type: 'image/png' })));
    a.$('[data-quality="original"]').click();
    const values = [];
    const watch = new a.win.MutationObserver(() => {
      if (a.$('#photo-step').textContent !== MSG.PHOTO_PAGES) return;
      values.push(a.$('#photo-bar').value);
      if (values.length === 3) a.win.setTimeout(() => a.$('#photo-cancel').click(), 0);
    });
    watch.observe(a.$('#photo-progress'), { childList: true, attributes: true, subtree: true });
    a.$('#photo-insert').click();
    await until(() => !a.$('#photo-form').hidden, 'zurück zur Auswahl');
    watch.disconnect();
    assertEqual(values.slice(0, 3), [0, 1, 2]);
    assert(values.length < 6, `lief weiter: ${values}`);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assertEqual([a.pages().length, a.$('#undo').disabled, a.rows().length], [2, true, 6]);
  });
});

test('PNG mit eXIf-Ausrichtung: Vorschau und Datei gleich', async () => {
  await inApp(async (a) => {
    const bytes = withPngExif(await makePhoto(400, 300, { type: 'image/png' }), 6);
    await a.choose([new File([bytes], 'a.png', { type: 'image/png' })]);
    a.$('[data-quality="original"]').click();
    await a.insert();
    await until(() => a.$('.element image').hasAttribute('href'), 'Vorschau');
    assertEqual(await previewCorners(a.win, a.$('.element image')), [300, 400, ...TURNED]);
    const page = a.pages()[0].getBoundingClientRect();
    const box = a.$('.element .bounds').getBoundingClientRect();
    const scale = page.width / 595;
    const rect = [(box.left - page.left) / scale, (page.bottom - box.bottom) / scale,
      (box.right - page.left) / scale, (page.bottom - box.top) / scale];
    assertEqual((await colorsOn(await a.save(), 0)).corners(rect), TURNED);
  });
});

test('Die Anzeige verworfener Fotoseiten wird freigegeben', async () => {
  await inApp(async (a) => {
    const file = jpeg(await makePhoto(400, 300));
    let ended = 0;
    const { terminate } = a.win.Worker.prototype;
    a.win.Worker.prototype.terminate = function end() { ended += 1; terminate.call(this); };
    await a.choose([file, file]);
    await a.insert();
    a.$('#undo').click();
    a.$('#redo').click();
    a.$('#undo').click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    assertEqual([a.pages().length, ended], [2, 0]);
    await a.choose([file]); // eine neue Änderung: Wiederholen gibt es nicht mehr
    await a.insert();
    await until(() => ended === 1, 'freigegeben');
    assertEqual([a.$('#redo').disabled, a.elements().length], [true, 1]);
  });
});

test('Einfügen scheitert: Meldung im Blatt, die Auswahl bleibt, der zweite Versuch geht', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(400, 300)), jpeg(await makePhoto(400, 300))]);
    const create = a.doc.createElement.bind(a.doc);
    a.doc.createElement = (tag) => {
      if (tag === 'canvas') throw new Error('kein Speicher (Test)');
      return create(tag);
    };
    a.$('#photo-insert').click();
    await until(() => !a.$('#photo-status').hidden, 'Meldung');
    a.doc.createElement = create;
    assertEqual([a.$('#photo-status').textContent, a.rows().length, a.$('#photo-form').hidden, a.pages().length],
      [MSG.PHOTO_NOT_INSERTED, 2, false, 2]);
    await a.insert();
    assertEqual([a.pages().length, a.$('#message').hidden], [3, true]);
  });
});

test('Vorschauen nur in der Nähe des Sichtbaren, danach freigegeben', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(800, 600))]);
    await a.insert();
    const image = a.$('.element image');
    await until(() => image.hasAttribute('href'), 'Vorschau');
    const url = image.getAttribute('href');
    a.$('#viewer').scrollTop = a.$('#viewer').scrollHeight;
    await until(() => !image.hasAttribute('href'), 'freigegeben');
    const gone = await a.win.fetch(url).then(() => false, () => true);
    assert(gone, 'Objekt-URL lebt noch');
    a.$('#viewer').scrollTop = 0;
    await until(() => image.hasAttribute('href'), 'wieder da');
  }, { bytes: await makeTextPdf(8) });
});

// Safari meldet ein gedrehtes SVG-<image> nie als sichtbar: beobachtet werden
// darum nur Seiten, und das Foto erscheint auch nach dem Drehen der Seite.
test('Foto, dann Seite gedreht: die Vorschau bleibt; beobachtet wird die Seite, nie das SVG-Bild', async () => {
  const before = 'const Real = window.IntersectionObserver; window.observed = []; window.IntersectionObserver = class extends Real { observe(target) { window.observed.push(target); super.observe(target); } };';
  const app = await loadApp({ ...MAC, before });
  try {
    await chooseFile(app, new File([await makeTextPdf(2)], 'a.pdf', { type: 'application/pdf' }));
    await until(() => app.doc.querySelector('canvas.base')?.width > 0, 'gezeichnet');
    const a = driver(app);
    await a.choose([jpeg(withExif(await makePhoto(1600, 1200), 6))]);
    a.$('[data-quality="original"]').click();
    await a.insert();
    await until(() => a.$('.element image').hasAttribute('href'), 'Vorschau');
    a.$('#pages').click();
    a.all('#pages-panel li')[0].querySelector('[data-act="right"]').click();
    await until(() => /rotate\(90 /.test(a.$('.element image').getAttribute('transform')), 'gedreht');
    await until(() => a.$('.element image').hasAttribute('href'), 'Vorschau nach dem Drehen');
    const box = a.$('.element .bounds').getBoundingClientRect();
    assertClose(box.width / box.height, 4 / 3, 0.01);
    assert(a.win.observed.length > 0, 'nichts beobachtet');
    assertEqual(a.win.observed.filter((target) => target.namespaceURI !== 'http://www.w3.org/1999/xhtml').length, 0);
  } finally {
    app.remove();
  }
});

test('Ein gelöschtes Foto gibt seine Vorschau frei; Rückgängig zeigt es wieder', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(800, 600))]);
    await a.insert();
    await until(() => a.$('.element image')?.hasAttribute('href'), 'Vorschau');
    const url = a.$('.element image').getAttribute('href');
    a.$('.delete-element').click();
    assertEqual(a.elements().length, 0);
    const gone = await a.win.fetch(url).then(() => false, () => true);
    assert(gone, 'Objekt-URL lebt noch');
    a.$('#undo').click();
    await until(() => a.$('.element image')?.hasAttribute('href'), 'wieder da');
  });
});

test('Am Telefon: Blatt passt, alles gross genug für den Finger', async () => {
  await inApp(async (a) => {
    const bytes = await makePhoto(400, 300);
    await a.choose(Array.from({ length: 8 }, (_, i) => jpeg(bytes, `IMG_${i}_mit_einem_sehr_langen_Namen_der_nicht_passt.jpg`)));
    const sheet = a.sheet().getBoundingClientRect();
    assert(sheet.top >= 0 && sheet.bottom <= 844.5 && a.sheet().scrollWidth <= a.sheet().clientWidth, 'Blatt ragt hinaus');
    for (const button of a.sheet().querySelectorAll('button, input')) {
      if (button.offsetParent === null) continue;
      const box = button.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${button.id || button.className}: ${box.width}×${box.height}`);
      assert(box.left >= 0 && box.right <= 390.5, `${button.id || button.className} ausserhalb`);
    }
    const insert = a.$('#photo-insert').getBoundingClientRect();
    assert(insert.bottom <= 844, 'Einfügen nicht sichtbar');
    assert(parseFloat(a.win.getComputedStyle(a.$('.photo-caption')).fontSize) >= 16, 'Safari zoomt');
  }, { size: PHONE });
});

test('Ein anderes PDF während der Verarbeitung: nichts landet im neuen', async () => {
  await inApp(async (a) => {
    const bytes = await makePhoto(3000, 2000);
    await a.choose(Array.from({ length: 4 }, () => jpeg(bytes)));
    a.$('#photo-insert').click();
    const transfer = new a.win.DataTransfer();
    transfer.items.add(new a.win.File([await makeTextPdf(1)], 'b.pdf', { type: 'application/pdf' }));
    a.$('#file').files = transfer.files;
    a.$('#file').dispatchEvent(new a.win.Event('change'));
    await until(() => a.$('#filename').textContent === 'b.pdf', 'neues PDF');
    assertEqual(a.sheet().open, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    assertEqual([a.pages().length, a.$('#undo').disabled], [1, true]);
  });
});

test('Schloss: fixiert lässt sich das Foto weder ziehen noch vergrössern noch löschen; gelöst wieder', async () => {
  await inApp(async (a) => {
    await a.choose([jpeg(await makePhoto(1200, 900))]);
    await a.insert();
    const bounds = () => a.$('.element .bounds').getBoundingClientRect();
    const centre = () => [bounds().left + bounds().width / 2, bounds().top + bounds().height / 2];
    const lock = () => a.$('.lock-element');
    assertEqual([lock().getAttribute('aria-pressed'), lock().title, a.$('.delete-element').hidden], ['false', 'Fixieren', false]);
    for (const el of [lock(), a.$('.delete-element')]) {
      const box = el.getBoundingClientRect();
      assert(box.width >= 44 && box.height >= 44, `${el.className}: ${box.width}×${box.height}`);
    }
    assert(lock().getBoundingClientRect().left >= a.$('.delete-element').getBoundingClientRect().right, 'Schloss liegt auf dem Papierkorb');
    lock().click();
    assertEqual([lock().getAttribute('aria-pressed'), lock().title, a.$('.delete-element').hidden, a.all('[data-corner]').length],
      ['true', 'Fixierung lösen', true, 0]);
    const before = bounds();
    for (const hand of [a.mouse, a.finger]) {
      hand.drag(centre(), [centre()[0] + 40, centre()[1] + 60]);
      assertClose([bounds().left, bounds().top], [before.left, before.top], 0.5);
    }
    // Antippen wählt es weiterhin, damit das Schloss erreichbar bleibt.
    a.mouse.tap([before.left - 60, before.top - 60]);
    a.finger.tap(centre());
    assertEqual(lock()?.getAttribute('aria-pressed'), 'true');
    // Das Schloss nochmals antippen löst es.
    lock().click();
    assertEqual([lock().getAttribute('aria-pressed'), a.all('[data-corner]').length], ['false', 4]);
    a.finger.drag(centre(), [centre()[0] + 40, centre()[1] + 60]);
    assertClose([bounds().left - before.left, bounds().top - before.top], [40, 60], 1);
  });
});
