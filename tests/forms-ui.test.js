// Die Formularebene in der echten App (Rahmen).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { makeTransform } from '../js/coords.js';
import { todayString } from '../js/tools/text.js';
import { makeFormPdf, makeFormEdgePdf, makeRotatedFormPdf, makeYesNoPdf } from './fixtures.js';
import { openInApp, pointer, until } from './app-driver.js';
import { fieldValue } from './pdf-fields.js';
import { textItemsOf } from './pdf-reader.js';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const RECTS = {
  name: [180, 730, 421, 751], // samt dem Rand, den pdf-lib dazurechnet
  check: [180, 490, 199, 509],
};

function driver(app) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const page = (index = 0) => all('.page')[index];
  const fields = (name) => all(`.formLayer [data-field="${name}"]`);
  const field = (name) => fields(name)[0];
  const fire = (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true }));
  return {
    ...app, $, all, page, fields, field,
    hand: pointer(app),
    // Ort eines PDF-Rechtecks (A4) in Fensterkoordinaten.
    screen(rect, index = 0) {
      const box = page(index).getBoundingClientRect();
      const area = makeTransform({ box: [0, 0, 595, 842], rotation: 0, scale: box.width / 595 }).rectToScreen(rect);
      return { ...area, left: box.left + area.left, top: box.top + area.top };
    },
    type(el, value) {
      el.value = value;
      fire(el, 'input');
    },
    choose(el, value) {
      el.value = value;
      fire(el, 'change');
    },
    undo: () => $('#undo').click(),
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

const inApp = async (bytes, body, size) => {
  const app = await openInApp(bytes, size);
  try {
    await body(driver(app));
  } finally {
    app.remove();
  }
};

const center = (box) => [box.left + box.width / 2, box.top + box.height / 2];
const boxClose = (actual, expected, eps = 1.5) => assertClose(
  [actual.left, actual.top, actual.width, actual.height],
  [expected.left, expected.top, expected.width, expected.height], eps,
);
const fontSize = (a, el) => parseFloat(a.win.getComputedStyle(el).fontSize);

test('Eingaben liegen über den Widgets, Schrift nie unter 16 px', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    boxClose(a.field('Name').getBoundingClientRect(), a.screen(RECTS.name));
    boxClose(a.field('Einverstanden').getBoundingClientRect(), a.screen(RECTS.check));
    assertEqual([a.fields('Ort').length, a.fields('Anrede').length], [2, 2]);
    assert(a.page(1).contains(a.fields('Ort')[1]), 'zweites Widget nicht auf Seite 2');
    const typed = a.all('.formLayer input[type="text"], .formLayer textarea, .formLayer select');
    for (const el of typed) assert(fontSize(a, el) >= 16, `${el.dataset.field}: ${fontSize(a, el)}`);
    assertEqual([a.field('Bemerkung').tagName, a.field('Land').tagName], ['TEXTAREA', 'SELECT']);
    assertEqual([...a.field('Land').options].map((o) => o.value), ['', 'CH', 'DE', 'AT']);
  }, { width: 390, height: 800 });
});

test('Im Fokus mindestens 16 px sichtbar, Feld bleibt auf der Seite', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Name');
    el.focus();
    const box = el.getBoundingClientRect();
    const page = a.page().getBoundingClientRect();
    // Ohne Verkleinerung durch transform: sichtbare Höhe passt zur Schrift.
    assert(box.height >= 1.2 * 16 - 0.5, `Höhe ${box.height}`);
    assert(box.left >= page.left - 0.5 && box.right <= page.right + 0.5, 'ragt aus der Seite');
    assert(!el.style.transform.includes('scale'), el.style.transform);
    el.blur();
    boxClose(el.getBoundingClientRect(), a.screen(RECTS.name));
  }, { width: 390, height: 800 });
});

test('Tippen in einem Feld ist je Fokus ein Rückgängig-Schritt', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Name');
    el.focus();
    for (const value of ['M', 'Mü', 'Müller']) a.type(el, value);
    el.blur();
    el.focus();
    a.type(el, 'Müller AG');
    el.blur();
    a.undo();
    assertEqual(el.value, 'Müller');
    a.undo();
    assertEqual([el.value, a.$('#undo').disabled], ['', true]);
    a.$('#redo').click();
    assertEqual(el.value, 'Müller');
  });
});

test('Rückgängig bei offenem Feld: weiteres Tippen ist ein neuer Schritt', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Name');
    el.focus();
    a.type(el, 'abc');
    a.undo();
    assertEqual(el.value, '');
    a.type(el, 'x');
    a.undo();
    assertEqual(el.value, '');
  });
});

test('Ankreuzen und Optionen: je ein Schritt, alle Widgets gleich', async () => {
  await inApp(await makeFormEdgePdf(), async (a) => {
    const [one, two] = a.fields('Doppelt');
    one.click();
    assertEqual([one.checked, two.checked], [true, true]);
    two.click();
    assertEqual([one.checked, two.checked], [false, false]);
    a.undo();
    assertEqual([one.checked, two.checked], [true, true]);
    a.undo();
    assertEqual([one.checked, a.$('#undo').disabled], [false, true]);
  });
  await inApp(await makeFormPdf(), async (a) => {
    const [herr, frau] = a.fields('Anrede');
    herr.click();
    frau.click();
    assertEqual([herr.checked, frau.checked], [false, true]);
    a.undo();
    assertEqual([herr.checked, frau.checked], [true, false]);
  });
});

test('Gleichnamige Textfelder zeigen denselben Wert', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const [first, second] = a.fields('Ort');
    first.focus();
    a.type(first, 'Basel');
    assertEqual(second.value, 'Basel');
    first.blur();
    a.undo();
    assertEqual([first.value, second.value], ['', '']);
  });
});

test('Werte aus der Datei stehen in den Eingaben und nicht zusätzlich auf der Seite', async () => {
  await inApp(await makeFormEdgePdf(), async (a) => {
    assertEqual(a.field('Vorname').value, 'Anna');
    const canvas = a.page().querySelector('canvas.base');
    const ink = (rect) => {
      const scale = canvas.width / 595;
      const { data } = canvas.getContext('2d').getImageData(
        Math.round(rect[0] * scale), Math.round((842 - rect[3]) * scale),
        Math.round((rect[2] - rect[0]) * scale), Math.round((rect[3] - rect[1]) * scale),
      );
      let hits = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 120) hits += 1;
      return hits;
    };
    assertEqual(ink([182, 732, 300, 748]), 0); // Vorname: nur in der Eingabe
  });
  await inApp(await makeFormPdf(), async (a) => {
    // Das schreibgeschützte Feld zeichnet dagegen die Seite selbst.
    const canvas = a.page().querySelector('canvas.base');
    const scale = canvas.width / 595;
    const { data } = canvas.getContext('2d').getImageData(
      Math.round(182 * scale), Math.round((842 - 543) * scale), Math.round(100 * scale), Math.round(16 * scale),
    );
    assert(data.some((value, i) => i % 4 === 0 && value < 120), '4711 fehlt');
  });
});

test('Schreibgeschützte Felder haben keine Eingabe', async () => {
  await inApp(await makeFormEdgePdf(), async (a) => {
    for (const name of ['Gesperrt', 'Fest', 'Sprache']) {
      for (const el of a.fields(name)) {
        assert(!el.matches('input, textarea, select') && !el.querySelector('input, textarea, select'), name);
      }
    }
    assertEqual(a.fields('Gesperrt').map((el) => el.textContent), ['✓']);
    assertEqual(a.fields('Fest').map((el) => el.textContent), ['', '●']);
    assertEqual(a.fields('Sprache').map((el) => el.textContent), ['FR']);
  });
  await inApp(await makeFormPdf(), async (a) => {
    assertEqual(a.all('.formLayer input[data-field="Nummer"]').length, 0);
    assertEqual(a.field('Nummer').textContent, ''); // steht schon auf der Seite
  });
});

test('Höchstlänge gilt schon beim Tippen', async () => {
  await inApp(await makeFormEdgePdf(), async (a) => {
    assertEqual(a.field('PLZ').maxLength, 4);
  });
});

test('„Heute“ erscheint beim fokussierten Textfeld und setzt das Datum', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Datum');
    assertEqual(a.$('.form-today'), null);
    el.focus();
    const button = a.$('.form-today');
    const box = button.getBoundingClientRect();
    assert(box.width >= 44 && box.height >= 44, 'zu klein');
    const own = el.getBoundingClientRect();
    assert(box.left >= own.right - 1 || box.top >= own.bottom - 1 || box.bottom <= own.top + 1, 'verdeckt das Feld');
    a.hand.tap(center(box));
    assertEqual([el.value, a.doc.activeElement === el], [todayString(), true]);
    el.blur();
    assertEqual(a.$('.form-today'), null);
    a.undo();
    assertEqual(el.value, '');
  });
});

test('Unterschriftsfeld meldet sich', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    // Eigene, leere Datenbank: gemerkte Unterschriften bleiben unberührt.
    const url = new URL('../js/storage.js', import.meta.url).href;
    (await a.win.eval(`import(${JSON.stringify(url)})`)).useDatabase('pdfwerkzeug-test-forms');
    a.hand.tap(center(a.field('Unterschrift').getBoundingClientRect()));
    await until(() => a.$('#signature-sheet').open, 'Blatt offen');
    indexedDB.deleteDatabase('pdfwerkzeug-test-forms');
  });
});

test('Ankreuz- und Optionsfelder: Tippfläche 44 px, Kästchen bleibt klein', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const input = a.field('Einverstanden');
    const drawn = input.getBoundingClientRect();
    assert(drawn.width < 20, `Kästchen ${drawn.width}`);
    const [x, y] = center(drawn);
    for (const [dx, dy] of [[-20, 0], [20, 0], [0, -8]]) {
      assert(a.doc.elementFromPoint(x + dx, y + dy).closest('label') === input.closest('label'), `${dx},${dy}`);
    }
    // Neben- und übereinander liegende Flächen überdecken einander nicht.
    const hits = a.all('.form-hit').map((el) => el.getBoundingClientRect());
    hits.forEach((one, i) => hits.slice(i + 1).forEach((two) => {
      const w = Math.min(one.right, two.right) - Math.max(one.left, two.left);
      const h = Math.min(one.bottom, two.bottom) - Math.max(one.top, two.top);
      assert(w <= 0.5 || h <= 0.5, `Überlappung ${w}×${h}`);
    }));
    a.doc.elementFromPoint(x + 20, y).click();
    assertEqual(input.checked, true);
  }, { width: 390, height: 800 });
});

test('Zoom: Eingaben folgen, der Fokus bleibt', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Name');
    const before = el.getBoundingClientRect().width;
    a.$('#zoom-in').click();
    assert(el.isConnected && el.getBoundingClientRect().width > before * 1.2, 'nicht mitgewachsen');
    boxClose(el.getBoundingClientRect(), a.screen(RECTS.name));
    el.focus();
    a.$('#zoom-out').click();
    assert(a.doc.activeElement === el, 'Fokus verloren');
    el.blur();
    boxClose(el.getBoundingClientRect(), a.screen(RECTS.name));
  });
});

test('Ebene lässt Tipps durch; eigene Elemente liegen darüber; Werkzeuge fangen ab', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Name');
    // Der Optionsstreifen verschiebt die Seite: die Stelle jedes Mal neu.
    const spot = () => center(el.getBoundingClientRect());
    assert(a.doc.elementFromPoint(...spot()) === el, 'Feld nicht erreichbar');
    a.$('[data-tool="mark"]').click();
    let at = spot();
    assert(a.doc.elementFromPoint(...at).closest('svg.overlay'), 'Werkzeug bekommt den Tipp nicht');
    a.hand.tap(at);
    a.$('[data-tool="hand"]').click();
    at = spot();
    assert(a.doc.elementFromPoint(...at).closest('.overlay .element'), 'Häkchen liegt nicht über dem Feld');
    assertEqual(a.win.getComputedStyle(el).touchAction === 'none', false);
  });
});

test('Ausfüllen und speichern: die Werte stehen in der Datei', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    a.field('Name').focus();
    a.type(a.field('Name'), 'Müller'); // noch im Feld, ohne es zu verlassen
    a.field('Bemerkung').focus();
    a.type(a.field('Bemerkung'), 'eins\nzwei');
    a.field('Einverstanden').click();
    a.fields('Anrede')[1].click();
    a.choose(a.field('Land'), 'AT');
    const bytes = await a.save();
    const values = ['Name', 'Bemerkung', 'Einverstanden', 'Anrede', 'Land'].map((name) => fieldValue(bytes, name));
    assertEqual(await Promise.all(values), ['Müller', 'eins\nzwei', true, 'Frau', 'AT']);
  });
});

test('Gedrehte Seite: Eingaben liegen auf dem Widget und stehen wie der Text', async () => {
  await inApp(await makeRotatedFormPdf(), async (a) => {
    const page = a.page().getBoundingClientRect();
    const transform = makeTransform({ box: [0, 0, 595, 842], rotation: 90, scale: page.width / 842 });
    for (const [name, upright] of [['Quer', true], ['Roh', false]]) {
      const el = a.field(name);
      const box = el.getBoundingClientRect();
      assertEqual([box.width > box.height, el.style.transform.includes('rotate(90deg)')], [upright, !upright], name);
    }
    const roh = a.field('Roh').getBoundingClientRect();
    const area = transform.rectToScreen([300, 100, 540, 120]);
    assertClose([roh.left - page.left, roh.top - page.top], [area.left, area.top], 2);
    const quer = a.field('Quer');
    quer.focus();
    a.type(quer, 'aufrecht');
    quer.blur();
    assertEqual(await fieldValue(await a.save(), 'Quer'), 'aufrecht');
  });
});

test('„Heute“ verdeckt auf dem Telefon keine Eingabe', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const others = (el) => a.all('.formLayer input, .formLayer textarea, .formLayer select').filter((other) => other !== el);
    for (const name of ['Name', 'Datum']) {
      const el = a.field(name);
      el.focus();
      const button = a.$('.form-today').getBoundingClientRect();
      for (const other of others(el)) {
        const box = other.getBoundingClientRect();
        const w = Math.min(button.right, box.right) - Math.max(button.left, box.left);
        const h = Math.min(button.bottom, box.bottom) - Math.max(button.top, box.top);
        // Höchstens ein Rand der Nachbarzeile, nie deren Mitte.
        const middle = box.top + box.height / 2;
        assert(w <= 0.5 || h <= 0.5 || middle < button.top || middle > button.bottom, `${name} verdeckt ${other.dataset.field}`);
      }
      el.blur();
    }
  }, { width: 390, height: 800 });
});

// Wo die Zeilen eines mehrzeiligen Felds am Bildschirm stehen: je Zeile [links,
// Grundlinie] im Fenster. Gemessen an einem Abbild mit denselben Angaben.
function linesOf(a, el, count) {
  const style = a.win.getComputedStyle(el);
  const mirror = a.doc.createElement('div');
  mirror.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;white-space:pre';
  for (const key of ['fontFamily', 'fontSize', 'lineHeight', 'paddingTop', 'paddingLeft']) mirror.style[key] = style[key];
  const marks = Array.from({ length: count }, () => {
    const mark = a.doc.createElement('span');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    mirror.append(mark, 'Hxg\n');
    return mark;
  });
  a.doc.body.append(mirror);
  const origin = mirror.getBoundingClientRect();
  const box = el.getBoundingClientRect();
  const shrink = box.height / el.offsetHeight; // kleine Schrift ist per transform verkleinert
  const places = marks.map((mark) => {
    const at = mark.getBoundingClientRect();
    return [box.left + (at.left - origin.left) * shrink, box.top + (at.bottom - origin.top) * shrink];
  });
  mirror.remove();
  return places;
}

test('Mehrzeiliges Feld: die Zeilen stehen, wo sie die gespeicherte Datei hat', async () => {
  for (const size of [undefined, { width: 390, height: 844 }]) {
    await inApp(await makeFormPdf(), async (a) => {
      const el = a.field('Bemerkung');
      a.type(el, 'Hxg eins\nHxg zwei\nHxg drei');
      const bytes = await a.save({ flatten: true });
      const items = (await textItemsOf(bytes, 0)).filter((item) => item.str.startsWith('Hxg'));
      assertEqual(items.map((item) => item.str), ['Hxg eins', 'Hxg zwei', 'Hxg drei']);
      const page = a.page().getBoundingClientRect();
      const scale = page.width / 595.28; // A4, wie es pdf-lib anlegt
      const inFile = items.map((item) => [page.left + item.transform[4] * scale, page.bottom - item.transform[5] * scale]);
      assertClose(linesOf(a, el, 3).flat(), inFile.flat(), 0.6);
    }, size);
  }
});

test('Mehrzeiliges Feld zeigt nach dem Verlassen wieder den Anfang', async () => {
  await inApp(await makeFormPdf(), async (a) => {
    const el = a.field('Bemerkung');
    el.focus();
    a.type(el, 'eins\nzwei\ndrei\nvier\nfünf\nsechs\nsieben\nacht');
    el.scrollTop = el.scrollHeight;
    assert(el.scrollTop > 0, 'nichts zu scrollen');
    el.blur();
    assertEqual(el.scrollTop, 0);
  });
});

test('Ja/Nein-Kästchen: nur die gewählte Antwort ist angekreuzt und gespeichert', async () => {
  await inApp(await makeYesNoPdf(), async (a) => {
    const [yes, no] = a.fields('Antwort');
    const checked = () => [yes.checked, no.checked];
    no.click();
    assertEqual(checked(), [false, true]);
    yes.click();
    assertEqual(checked(), [true, false]);
    yes.click();
    assertEqual(checked(), [false, false]);
    a.undo();
    a.undo();
    assertEqual(checked(), [false, true]);
    const { acroField } = (await PDFDocument.load(await a.save())).getForm().getField('Antwort');
    assertEqual(
      [acroField.getValue().decodeText(), ...acroField.getWidgets().map((w) => w.getAppearanceState().decodeText())],
      ['Nein', 'Off', 'Nein'],
    );
  });
});

test('Beschriftung: der Hinweistext des Felds, sonst der Name', async () => {
  await inApp(await makeYesNoPdf(), async (a) => {
    assertEqual(a.fields('Antwort').map((el) => el.getAttribute('aria-label')),
      ['Sind Sie einverstanden?: Ja', 'Sind Sie einverstanden?: Nein']);
    assertEqual(a.field('Anrede').getAttribute('aria-label'), 'Anrede: weiblich');
  });
  await inApp(await makeFormPdf(), async (a) => {
    assertEqual(a.field('Name').getAttribute('aria-label'), 'Name');
  });
});

test('„Heute“ fehlt, wenn das Datum nicht ins Feld passt', async () => {
  await inApp(await makeFormEdgePdf(), async (a) => {
    a.field('PLZ').focus();
    assertEqual(a.$('.form-today'), null);
    a.field('Vorname').focus();
    assert(a.$('.form-today'), '„Heute“ fehlt');
  });
});
