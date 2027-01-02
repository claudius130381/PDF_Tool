// Formulare aus der Praxis in der echten App (Rahmen): enge Felder,
// Unterschrift im Textfeld und Fotorahmen.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { openInApp, pointer, until } from './app-driver.js';
import { makeFramesPdf, makePhoto } from './fixtures.js';
import { MSG } from '../js/messages.js';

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
