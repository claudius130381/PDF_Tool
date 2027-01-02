// Formulare aus der Praxis in der echten App (Rahmen): enge Felder,
// Unterschrift im Textfeld und Fotorahmen.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFramesPdf, makePhoto } from './fixtures.js';
import { MSG } from '../js/messages.js';
import { formatNumber, formatFromTooltip } from '../js/forms.js';
import { fieldValue } from './pdf-fields.js';
import { todayString } from '../js/tools/text.js';
import { planFactor } from '../js/cloudpath.js';

const PHONE = { width: 390, height: 844 };
const TALL = { width: 1000, height: 3000 }; // beide Seiten sichtbar

const jpeg = (bytes, name) => new File([bytes], name, { type: 'image/jpeg' });
const center = (box) => [box.left + box.width / 2, box.top + box.height / 2];

function driver(app) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const a = {
    ...app, $, all,
    hand: pointer(app),
    finger: pointer(app, { pointerType: 'touch' }),
    field: (name) => $(`.formLayer [data-field="${name}"]`),
    elements: () => all('.overlay .element'),
    boxOf: (element) => element.querySelector('.bounds').getBoundingClientRect(),
    opened: 0, // wie oft die Fotoauswahl geöffnet wurde
    async choose(files) {
      const transfer = new win.DataTransfer();
      for (const file of files) transfer.items.add(new win.File([await file.arrayBuffer()], file.name, { type: file.type }));
      $('#photo-files').files = transfer.files;
      $('#photo-files').dispatchEvent(new win.Event('change'));
      await until(() => !$('#photo-insert').disabled, 'Fotos gelesen');
    },
    // Speichert und liest den Wert eines Felds aus der Datei.
    async saved(name) {
      let saved = null;
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) });
      $('#save').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      return fieldValue(new Uint8Array(saved), name);
    },
    async insert() {
      $('#photo-insert').click();
      await until(() => !$('#photo-sheet').open, 'eingefügt');
    },
  };
  $('#photo-files').click = () => { a.opened += 1; };
  return a;
}

async function inApp(body, size) {
  const app = await openInApp(await makeFramesPdf(), size);
  try {
    await body(driver(app));
  } finally {
    app.remove();
  }
}

test('Tipp auf das verdeckte Nachbarfeld wechselt dorthin', async () => {
  await inApp(async (a) => {
    const [number, date] = [a.field('nummer'), a.field('datum')];
    const spot = center(date.getBoundingClientRect());
    const own = center(number.getBoundingClientRect());
    number.focus();
    assert(a.doc.elementFromPoint(...spot) === number, 'Vorlage: das offene Feld verdeckt den Nachbarn nicht');
    a.hand.tap(own);
    assert(a.doc.activeElement === number, 'Tipp ins eigene Feld wechselt');
    a.hand.tap(spot);
    assert(a.doc.activeElement === date, 'Nachbarfeld nicht im Fokus');
  }, PHONE);
});

test('Auswahl mit eigenem leerem Eintrag hat ihn nur einmal', async () => {
  await inApp(async (a) => {
    assertEqual([...a.field('ergebnis').options].map((option) => option.value), ['', 'Ja', 'Nein']);
  });
});

test('Unterschrift im Textfeld „signature“: steht auf dem Feld, höchstens doppelt so hoch', async () => {
  await inApp(async (a) => {
    a.$('[data-tool="signature"]').click();
    await until(() => a.$('#signature-sheet').open, 'Blatt offen');
    if (!a.$('#sig-choose').hidden) a.$('#sig-new').click();
    const pad = a.$('#sig-pad').getBoundingClientRect();
    const at = (u, v) => [pad.left + u * pad.width, pad.top + v * pad.height];
    a.finger.down(at(0.1, 0.7)).move(at(0.5, 0.3)).move(at(0.9, 0.6)).up(at(0.9, 0.6));
    a.$('#sig-accept').click();
    await until(() => !a.$('#signature-sheet').open, 'Blatt zu');
    const field = a.field('signature').getBoundingClientRect();
    a.finger.tap(center(field));
    await until(() => a.elements().length === 1, 'platziert');
    const placed = a.field('signature').getBoundingClientRect(); // der Hinweis ist weg, die Seite steht anders
    const box = a.boxOf(a.elements()[0]);
    assertClose(box.left + box.width / 2, placed.left + placed.width / 2, 1);
    assert(box.bottom <= placed.bottom + 1 && box.top >= placed.top - placed.height - 1, 'nicht am Feld');
    assert(box.height > placed.height + 1, 'nutzt den Platz über dem Feld nicht');
  }, PHONE);
});

test('Fotorahmen: Tipp öffnet die Auswahl, das Foto liegt eingepasst im Rahmen', async () => {
  await inApp(async (a) => {
    assertEqual(a.field('ok'), null); // gewöhnliche Schaltfläche
    a.hand.tap(center(a.field('photo_01').getBoundingClientRect()));
    assertEqual(a.opened, 1);
    await a.choose([jpeg(await makePhoto(800, 400), 'a.jpg')]);
    assertEqual([a.$('#photo-target').hidden, a.$('#photo-grid').hidden], [true, true]);
    await a.insert();
    const frame = a.field('photo_01').getBoundingClientRect();
    const box = a.boxOf(a.elements()[0]);
    assertClose(center(box), center(frame), 1);
    assertClose([box.width, box.width / box.height], [frame.width, 2], 1);
  }, TALL);
});

test('Mehrere Fotos füllen die Rahmen der Reihe nach; eines zu viel wird gemeldet', async () => {
  await inApp(async (a) => {
    a.hand.tap(center(a.field('photo_02').getBoundingClientRect()));
    const photo = await makePhoto(400, 400);
    await a.choose([jpeg(photo, 'a.jpg'), jpeg(photo, 'b.jpg'), jpeg(photo, 'c.jpg')]);
    assertEqual([a.$('#photo-grid').hidden, a.$('#photo-hint').textContent], [true, MSG.PHOTO_FRAMES]);
    await a.insert();
    assertEqual(a.$('#message-text').textContent, MSG.PHOTO_NO_FRAME(1));
    const boxes = a.elements().map((element) => center(a.boxOf(element)));
    assertEqual(boxes.length, 2);
    assertClose(boxes[0], center(a.field('photo_02').getBoundingClientRect()), 1);
    assertClose(boxes[1], center(a.field('photo_03').getBoundingClientRect()), 1);
    a.$('#undo').click();
    assertEqual(a.elements().length, 0);
  }, TALL);
});

test('Nach abgebrochener Auswahl am Rahmen fügt das Werkzeug Foto wie gewohnt ein', async () => {
  await inApp(async (a) => {
    a.hand.tap(center(a.field('photo_01').getBoundingClientRect()));
    a.$('[data-tool="photo"]').click();
    assertEqual(a.opened, 2);
    await a.choose([jpeg(await makePhoto(400, 400), 'a.jpg')]);
    assertEqual(a.$('#photo-target').hidden, false);
    a.$('#photo-cancel').click();
  }, TALL);
});

const CLOCK = /^\d\d:\d\d$/;

test('formatNumber: Stellen, Einheit, Komma; anderes bleibt stehen', () => {
  const volt = { decimals: 2, comma: false, unit: ' V', prepend: false };
  assertEqual(
    ['12,5', '12.50 V', ' 7 ', 'abc', '', '-0.456'].map((text) => formatNumber(text, volt)),
    ['12.50 V', '12.50 V', '7.00 V', 'abc', '', '-0.46 V'],
  );
  assertEqual(formatNumber('21.4', { decimals: 1, comma: true, unit: ' °C', prepend: false }), '21,4 °C');
  assertEqual(formatNumber('5', { decimals: 0, comma: false, unit: 'CHF ', prepend: true }), 'CHF 5');
});

test('Uhrzeitfeld: Uhrzeitauswahl und „Jetzt“; Datumsfeld: „Heute“; Zahlenfeld: Zahlentastatur ohne Knopf', async () => {
  await inApp(async (a) => {
    const [time, day, volt] = [a.field('zeit'), a.field('tag'), a.field('spannung')];
    assertEqual([time.type, day.type, volt.type, volt.inputMode, volt.placeholder], ['time', 'date', 'text', 'decimal', 'V']);
    time.focus();
    assertEqual(a.$('.form-today').textContent, 'Jetzt');
    a.hand.tap(center(a.$('.form-today').getBoundingClientRect()));
    assert(CLOCK.test(time.value), `keine Uhrzeit: ${time.value}`);
    day.focus();
    assertEqual(a.$('.form-today').textContent, 'Heute');
    a.hand.tap(center(a.$('.form-today').getBoundingClientRect()));
    // Die Auswahl rechnet mit JJJJ-MM-TT, gespeichert wird TT.MM.JJJJ.
    assertEqual(day.value.split('-').reverse().join('.'), todayString());
    day.value = '2027-03-09';
    day.dispatchEvent(new a.win.Event('input', { bubbles: true }));
    assertEqual(await a.saved('tag'), '09.03.2027');
    volt.focus();
    assertEqual(a.$('.form-today'), null);
  });
});

test('Zahl mit Einheit: beim Verlassen ergänzt, Uhrzeit dazu gesetzt, ein Rückgängig-Schritt, in der Datei', async () => {
  await inApp(async (a) => {
    const [volt, at] = [a.field('spannung'), a.field('spannung_zeit')];
    const type = (value) => {
      volt.focus();
      volt.value = value;
      volt.dispatchEvent(new a.win.Event('input', { bubbles: true }));
      volt.blur();
    };
    type('12,5');
    assertEqual(volt.value, '12.50 V');
    assert(CLOCK.test(at.value), `keine Uhrzeit: ${at.value}`);
    a.$('#undo').click();
    assertEqual([volt.value, at.value], ['', '']);
    // Eine schon eingetragene Uhrzeit bleibt.
    at.focus();
    at.value = '08:15';
    at.dispatchEvent(new a.win.Event('input', { bubbles: true }));
    at.blur();
    type('13');
    assertEqual([volt.value, at.value], ['13.00 V', '08:15']);
    let saved = null;
    a.win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) });
    a.$('#save').click();
    await until(() => !a.$('#save-confirm').disabled, 'vorbereitet');
    a.$('#save-confirm').click();
    await until(() => !a.$('#save-sheet').open, 'Blatt zu');
    const bytes = new Uint8Array(saved);
    assertEqual([await fieldValue(bytes, 'spannung'), await fieldValue(bytes, 'spannung_zeit')], ['13.00 V', '08:15']);
  });
});

test('Foto im Rahmen trägt Datum und Uhrzeit ins Feld dazu ein', async () => {
  await inApp(async (a) => {
    a.hand.tap(center(a.field('photo_01').getBoundingClientRect()));
    await a.choose([jpeg(await makePhoto(400, 400), 'a.jpg')]);
    await a.insert();
    const stamp = a.field('photo_01_zeit').value;
    assert(/^\d\d\.\d\d\.\d{4} \d\d:\d\d$/.test(stamp), `kein Zeitstempel: ${stamp}`);
    a.$('#undo').click();
    assertEqual([a.elements().length, a.field('photo_01_zeit').value], [0, '']);
  }, TALL);
});

test('Hinweistext statt Formatangabe: Zahl mit Einheit, Datum, Uhrzeit, deutsch und englisch', () => {
  const volt = { type: 'number', decimals: 2, comma: false, unit: ' V', prepend: false };
  assertEqual(formatFromTooltip('Zahl · Einheit V · Stellen 2'), volt);
  assertEqual(formatFromTooltip('Number · unit V · decimals 2'), volt);
  assertEqual(formatFromTooltip('Number · unit °C · decimals 1'), { ...volt, decimals: 1, unit: ' °C' });
  assertEqual(formatFromTooltip('Zahl · Einheit % · Stellen 0'), { ...volt, decimals: 0, unit: ' %' });
  assertEqual([formatFromTooltip('Date dd.mm.yyyy').type, formatFromTooltip('Datum tt.mm.jjjj').pattern], ['date', 'dd.mm.yyyy']);
  assertEqual([formatFromTooltip('Uhrzeit hh:mm'), formatFromTooltip('Time hh:mm'), formatFromTooltip('Foto einfügen')], [{ type: 'time' }, { type: 'time' }, null]);
});

test('Foto im Rahmen sitzt fest: nicht ausgewählt, nicht verschiebbar; Tipp bietet Ersetzen und Entfernen', async () => {
  await inApp(async (a) => {
    const frame = () => center(a.field('photo_01').getBoundingClientRect());
    a.hand.tap(frame());
    await a.choose([jpeg(await makePhoto(400, 400), 'a.jpg')]);
    await a.insert();
    assertEqual(a.$('.overlay .selection'), null);
    const before = center(a.boxOf(a.elements()[0]));
    const [x, y] = frame();
    a.hand.drag([x, y], [x + 60, y + 40]);
    assertClose(center(a.boxOf(a.elements()[0])), before, 0.5);
    assertEqual(a.$('.overlay .selection'), null);
    // Tippen: das Blatt fragt.
    a.field('photo_01').click();
    assert(a.$('#frame-sheet').open, 'Blatt offen');
    assertEqual(a.opened, 1);
    a.$('#frame-replace').click();
    assertEqual([a.$('#frame-sheet').open, a.opened], [false, 2]);
    await a.choose([jpeg(await makePhoto(800, 400), 'b.jpg')]);
    await a.insert();
    assertEqual(a.elements().length, 1);
    const box = a.boxOf(a.elements()[0]);
    assertClose(box.width / box.height, 2, 0.05);
    // Entfernen leert Rahmen und Zeitstempel in einem Schritt.
    a.field('photo_01').click();
    a.$('#frame-remove').click();
    assertEqual([a.elements().length, a.field('photo_01_zeit').value, a.$('#frame-sheet').open], [0, '', false]);
    a.$('#undo').click();
    assert(a.elements().length === 1 && a.field('photo_01_zeit').value !== '', 'Foto und Zeit zurück');
  }, TALL);
});

test('planFactor: übliche Ansicht unverändert, klein gesehene Pläne wachsen, mit Obergrenze', () => {
  assertEqual([planFactor(1.5), planFactor(0.63), planFactor(0.6)], [1, 1, 1]);
  assertClose([planFactor(0.3), planFactor(0.15), planFactor(0.01)], [2, 4, 8], 1e-9);
});

test('Text: knapp daneben getippt öffnet den vorhandenen; klein gesehen wird neuer Text grösser', async () => {
  const written = async (size) => {
    let result = null;
    await inApp(async (a) => {
      const type = (text) => {
        const field = a.$('textarea.text-editor');
        field.value = text;
        field.dispatchEvent(new a.win.Event('input', { bubbles: true }));
      };
      const page = a.$('#viewer .page').getBoundingClientRect();
      const at = (u, v) => [page.left + u * page.width, page.top + v * page.height];
      a.$('[data-tool="text"]').click();
      a.hand.tap(at(0.3, 0.5));
      type('Messingzug');
      a.$('[data-tool="hand"]').click();
      await until(() => a.elements()[0]?.querySelector('text')?.getBoundingClientRect().width > 0, 'Text gezeichnet');
      a.$('[data-tool="text"]').click(); // die Optionen des Werkzeugs verschieben die Seite
      const spot = () => {
        const box = a.elements()[0].querySelector('text').getBoundingClientRect();
        return [box.left + box.width / 2, box.bottom];
      };
      const [x, bottom] = spot();
      // 6 px unter dem Text: noch derselbe.
      a.hand.tap([x, bottom + 6]);
      assertEqual(a.$('textarea.text-editor')?.value, 'Messingzug');
      a.$('[data-tool="hand"]').click();
      assertEqual(a.elements().length, 1);
      // Weit darunter: ein neuer.
      a.$('[data-tool="text"]').click();
      a.hand.tap([spot()[0], spot()[1] + 40]);
      type('zwei');
      a.$('[data-tool="hand"]').click();
      assertEqual(a.elements().length, 2);
      result = { font: Number(a.elements()[0].querySelector('text').getAttribute('font-size')), width: page.width };
    }, size);
    return result;
  };
  const normal = await written({ width: 1000, height: 1400 });
  const small = await written({ width: 240, height: 1400 });
  // Gleich gross zu sehen, obwohl die Seite viermal kleiner ist: mindestens 0,6 × 12 px.
  assert(normal.width > 3 * small.width, 'Seite nicht kleiner');
  assertClose(small.font, 7.2, 0.8);
  assert(normal.font > 12, `normal ${normal.font}`);
});
