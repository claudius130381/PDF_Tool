// Gesamtdurchlauf: ein Dokument durch alle Werkzeuge der echten App, Neustart aus
// dem Zwischenstand, zweimal gespeichert (ohne und mit „Endgültig einbetten“) und
// beide Dateien mit dem Bildschirm verglichen und wieder geöffnet.
//
// Wer die Testseite steuert, kann vorher globalThis.onE2E(stage, data) setzen und
// bekommt so die Dateien und die laufende App für eine Sichtprüfung.
import { test, assert, assertEqual, assertClose } from './runner.js';
import { loadApp, openInApp, chooseFile, dropDatabase, pointer, until } from './app-driver.js';
import { makeFormPdf, makeTextPdf, makePhoto, afterStart, gpsSegment, includesBytes, GPS_BYTES } from './fixtures.js';
import { textItemsOf, withPage } from './pdf-reader.js';
import { fieldValue, formNames } from './pdf-fields.js';
import { imagesIn, colorsOn } from './photo-reader.js';
import { openPdf } from '../js/viewer.js';
import { makeTransform, fitRect } from '../js/coords.js';
import { gridCells } from '../js/photopages.js';
import { todayString } from '../js/tools/text.js';
import { useDatabase, loadDraft } from '../js/storage.js';
import { previewImage } from '../js/images.js';
import { readImageHeader } from '../js/exif.js';
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const DB = 'pdfwerkzeug-test-e2e';
const A4 = [0, 0, 595, 842];
const PHOTO_PAGE = [0, 0, 595.28, 841.89];
const UPRIGHT = ['rot', 'grün', 'blau', 'gelb'];
const TURNED = ['blau', 'rot', 'gelb', 'grün'];
const SHARP = 2; // Bildpunkte je CSS-Pixel beim Vergleichen

const VALUES = {
  Name: 'Zoë Müller-Öztürk', Bemerkung: 'Äpfel & Öl 50 €\nzweite Zeile', Ort: 'Zürich', Nummer: '4711', Einverstanden: true,
  Anrede: 'Frau', Land: 'CH',
};
// Mit „€“ (in der Schrift des Macs breiter als in der Datei) und Zeichen ausserhalb von WinAnsi.
const TEXT = 'Grüsse: ÄÖÜ äöü É – 50 €, Łódź';
const CAPTIONS = ['Südfassade', '', 'Türe Öst', 'Dach'];
const NOTE = 'Bitte prüfen: Höhe?\nDanke';
const MEASURED = '3.88 m';

const stage = async (name, data) => globalThis.onE2E?.(name, data);
const pdfFile = (bytes, name) => new File([bytes], name, { type: 'application/pdf' });

// --- Die App bedienen ---

function driver(app, pointerType) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const center = (el) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  // Was die App nur in die Konsole schreibt, etwa eine gescheiterte Vorschau.
  const warnings = [];
  const realWarn = win.console.warn;
  win.console.warn = (...args) => {
    warnings.push(args.map((arg) => [arg?.message ?? String(arg), arg?.cause?.message].filter(Boolean).join(' / ')).join(' '));
    realWarn.apply(win.console, args);
  };
  const a = {
    ...app, $, all, center, warnings,
    hand: pointer(app, { pointerType }),
    turned: {}, // pageId -> Drehung
    boxes: {}, // pageId -> MediaBox, sonst A4
    order: () => all('#viewer .page').map((el) => el.dataset.pageId),
    page: (id) => $(`.page[data-page-id="${id}"]`),
    elements: () => all('.overlay .element'),
    ids: () => a.elements().map((el) => el.dataset.id),
    drawn: () => a.elements().map((el) => [el.closest('.page').dataset.pageId, el.dataset.id, el.querySelectorAll('*').length]),
    // Farben und Lage (in Promille der Seite) aller Elemente.
    colours: () => a.elements().map((el) => [...el.querySelectorAll('*')].map((node) => {
      const { fill, stroke } = win.getComputedStyle(node);
      return `${fill} ${stroke}`;
    })),
    places: () => a.elements().flatMap((el) => {
      const page = el.closest('.page').getBoundingClientRect();
      const box = el.querySelector('.bounds, .hit').getBoundingClientRect();
      return [(box.left - page.left) / page.width, (box.top - page.top) / page.height, box.width / page.width, box.height / page.height]
        .map((value) => value * 1000);
    }),
    fields: (name) => all(`.formLayer [data-field="${name}"]`),
    transform(id) {
      const [box, rotation] = [a.boxes[id] ?? A4, a.turned[id] ?? 0];
      const size = rotation % 180 ? box[3] - box[1] : box[2] - box[0];
      return makeTransform({ box, rotation, scale: a.page(id).getBoundingClientRect().width / size });
    },
    // PDF-Punkt einer Seite -> Fensterkoordinaten.
    at(id, x, y) {
      const box = a.page(id).getBoundingClientRect();
      const [sx, sy] = a.transform(id).toScreen([x, y]);
      return [box.left + sx, box.top + sy];
    },
    async show(id) {
      // Nach Umbauten (Seitenleiste zu, Streifen offen) passt sich die Anzeige noch an.
      await new Promise((resolve) => setTimeout(resolve, 200));
      a.page(id).scrollIntoView({ block: 'center', inline: 'center' });
      // „An Breite anpassen“; am Telefon ist der Knopf ausgeblendet, dort zoomt man mit den Fingern.
      $('#zoom-fit').click();
      assert(a.page(id).getBoundingClientRect().width <= $('#viewer').clientWidth, `Seite ${id} passt nicht in die Breite`);
      a.page(id).scrollIntoView({ block: 'center', inline: 'center' });
      await until(() => a.page(id).querySelector('canvas.base').width > 0, `Seite ${id} gezeichnet`);
    },
    tool: (name) => a.hand.tap(a.reach($(`[data-tool="${name}"]`))),
    option: (label) => a.hand.tap(a.reach($(`.tool-options [aria-label="${label}"]`))),
    // Knöpfe in schmalen Leisten erst heranrollen.
    reach(el) { el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return center(el); },
    fire: (el, type) => el.dispatchEvent(new win.Event(type, { bubbles: true })),
    write(el, text) {
      assert(el, `kein Eingabefeld für „${text}“`);
      el.focus();
      el.value = text;
      a.fire(el, 'input');
    },
    // Führt action aus und liefert die id des neuen Elements.
    async adds(action, what) {
      const before = new Set(a.ids());
      await action();
      await until(() => a.ids().length === before.size + 1, what);
      return a.ids().find((id) => !before.has(id));
    },
    async pick(input, files) {
      const transfer = new win.DataTransfer();
      for (const file of files) transfer.items.add(new win.File([await file.arrayBuffer()], file.name, { type: file.type }));
      $(input).files = transfer.files;
      a.fire($(input), 'change');
    },
    async photos(files, choose) {
      await a.pick('#photo-files', files);
      await until(() => !$('#photo-insert').disabled, 'Fotos gelesen');
      choose();
      $('#photo-insert').click();
      await until(() => !$('#photo-sheet').open, 'Fotos eingefügt', 60_000);
    },
    message: () => ($('#message').hidden ? '' : $('#message-text').textContent),
    async save({ flatten }) {
      let saved = null;
      let name = '';
      win.showSaveFilePicker = async ({ suggestedName }) => {
        name = suggestedName;
        return { createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) };
      };
      $('#save').click();
      assertEqual($('#flatten').checked, false, 'Einbetten beim Öffnen des Blatts');
      if (flatten) $('#flatten').click();
      await until(() => !$('#save-confirm').disabled, 'Speichern vorbereitet', 60_000);
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Speicherblatt zu');
      return { bytes: new Uint8Array(saved), name };
    },
  };
  return a;
}

// --- Der Durchlauf bis vor dem Neustart ---

async function play(a) {
  const { $ } = a;
  const made = {}; // Name -> { id, pageId, subtype }
  const [p1, p2] = a.order();
  const put = async (name, pageId, subtype, action) => {
    made[name] = { id: await a.adds(action, name), pageId, subtype };
  };

  // Formular
  for (const name of ['Name', 'Bemerkung', 'Ort']) {
    a.write(a.fields(name)[0], VALUES[name]);
    a.fields(name)[0].blur();
  }
  a.fields('Datum')[0].focus();
  a.hand.tap(a.center($('.form-today')));
  a.fields('Datum')[0].blur();
  a.hand.tap(a.center(a.fields('Einverstanden')[0]));
  a.hand.tap(a.center(a.fields('Anrede')[1]));
  a.fields('Land')[0].value = VALUES.Land;
  a.fire(a.fields('Land')[0], 'change');
  assertEqual(a.fields('Ort').map((el) => el.value), ['Zürich', 'Zürich'], 'Ort');

  // Unterschrift ins Feld
  await a.show(p1);
  await put('signature', p1, null, async () => {
    a.hand.tap(a.center(a.fields('Unterschrift')[0]));
    await until(() => $('#signature-sheet').open, 'Unterschriftsblatt');
    $('[data-ink="blue"]').click();
    const pad = $('#sig-pad').getBoundingClientRect();
    const on = ([u, v]) => [pad.left + u * pad.width, pad.top + v * pad.height];
    const [first, ...rest] = [[0.1, 0.7], [0.3, 0.2], [0.5, 0.8], [0.9, 0.3]].map(on);
    a.hand.down(first);
    for (const point of rest) a.hand.move(point);
    a.hand.up(rest.at(-1));
    $('#sig-accept').click();
  });

  // Seite 1: Text, Häkchen, Leuchtstift, Bemerkung und Formen
  await a.show(p1);
  const drag = (pageId, from, to) => () => { a.hand.drag(a.at(pageId, ...from), a.at(pageId, ...to)); };
  await put('text', p1, 'FreeText', () => {
    a.tool('text');
    a.hand.tap(a.at(p1, 60, 300));
    a.write($('.text-editor'), TEXT);
    a.tool('mark'); // übernimmt den Text
  });
  await put('mark', p1, 'Ink', () => { a.hand.tap(a.at(p1, 70, 260)); });
  a.tool('highlight');
  await put('highlight', p1, 'Highlight', drag(p1, [52, 796], [165, 796]));
  a.tool('note');
  await put('note', p1, 'Text', () => {
    a.hand.tap(a.at(p1, 340, 290));
    a.write($('.note-bubble textarea'), NOTE);
    $('.note-bubble .primary').click();
  });
  a.tool('line');
  a.option('Blau');
  await put('line', p1, 'Line', drag(p1, [400, 290], [520, 260]));
  a.tool('arrow');
  a.option('Blau');
  await put('arrow', p1, 'Line', drag(p1, [60, 210], [200, 160]));
  a.tool('rect');
  a.option('Grün');
  a.option('Stärke 4 pt');
  await put('rect', p1, 'Square', drag(p1, [250, 210], [350, 160]));
  a.tool('ellipse');
  a.option('Rot');
  await put('ellipse', p1, 'Circle', drag(p1, [400, 210], [520, 160]));
  a.tool('ink');
  await put('ink', p1, 'Ink', () => {
    const points = Array.from({ length: 21 }, (_, i) => a.at(p1, 80 + i * 15, 100 + 25 * Math.sin(i / 2)));
    a.hand.down(points[0]);
    for (const point of points.slice(1)) a.hand.move(point);
    a.hand.up(points.at(-1));
  });

  // Mittendrin zurück und wieder vor
  const before = a.drawn();
  for (let i = 0; i < 4; i += 1) $('#undo').click();
  assertEqual(a.ids(), before.slice(0, -4).map(([, id]) => id), 'nach viermal Rückgängig');
  for (let i = 0; i < 4; i += 1) $('#redo').click();
  assertEqual([a.drawn(), $('#redo').disabled], [before, true], 'nach viermal Wiederholen');

  // Ein Mass: Der erste Punkt fragt nach dem Massstab der Seite. 110 pt bei 1:100.
  a.tool('measure');
  await a.show(p1);
  await put('measure', p1, 'Line', async () => {
    a.hand.tap(a.at(p1, 440, 470));
    await until(() => $('#scale-sheet').open, 'Blatt «Massstab»');
    a.write($('#scale-input'), '1:100');
    $('#scale-accept').click();
    await until(() => $('.overlay .measure-preview'), 'erster Punkt des Masses');
    a.hand.tap(a.at(p1, 550, 470));
  });
  assertEqual(a.elements().find((el) => el.dataset.id === made.measure.id).querySelector('text').textContent, MEASURED, 'Masszahl');

  // Seite 2: Wolke und ein Foto im Original, hochkant aufgenommen, mit Aufnahmeort
  await a.show(p2);
  a.tool('cloud');
  await a.show(p2); // der Streifen mit den Farben hat die Seite verschoben
  await put('cloud', p2, 'Polygon', () => {
    a.hand.drag(a.at(p2, 80, 700), a.at(p2, 240, 630));
    a.write($('.cloud-editor'), 'Tür verschoben');
    a.tool('hand');
  });
  await a.show(p2);
  const camera = async (w, h, name) => (
    new File([afterStart(await makePhoto(w, h), gpsSegment(6))], name, { type: 'image/jpeg' }));
  await put('photo', p2, 'Stamp', async () => { // offenes Schloss: eine Anmerkung
    await a.photos([await camera(1600, 1200, 'beleg.jpg')], () => $('[data-quality="original"]').click());
  });

  // Vier Fotos als Fotoseite
  await a.show(p2);
  const plain = async (w, h, name, type = 'image/jpeg') => new File([await makePhoto(w, h, { type })], name, { type });
  await a.photos([
    await plain(2600, 1950, 'a.jpg'), await camera(2400, 1800, 'b.jpg'), await plain(900, 600, 'c.png', 'image/png'),
    await plain(1500, 2200, 'd.jpg'),
  ], () => {
    $('[data-quality="mittel"]').click();
    $('[data-grid="4"]').click();
    a.all('.photo-caption').forEach((field, i) => a.write(field, CAPTIONS[i]));
  });
  assertEqual(a.order().length, 3, 'mit Fotoseite');
  const photos = a.order()[2];
  a.boxes[photos] = PHOTO_PAGE;
  const captions = a.elements().filter((el) => el.closest('.page').dataset.pageId === photos).map((el) => el.dataset.id);
  assertEqual(captions.length, 3, 'Bildunterschriften');
  captions.forEach((id, i) => { made[`caption${i}`] = { id, pageId: photos, subtype: 'FreeText' }; });

  // Seiten: anhängen, drehen, umsortieren
  await a.show(photos);
  $('#pages').click();
  await a.pick('#pages-panel input[type="file"]', [pdfFile(await makeTextPdf(2), 'anhang.pdf')]);
  await until(() => a.order().length === 5, 'angehängt');
  const [, , , b1, b2] = a.order();
  assertEqual(a.order(), [p1, p2, photos, b1, b2], 'angehängt hinter der Fotoseite');
  const act = (i, name) => a.all('#pages-panel li')[i].querySelector(`[data-act="${name}"]`).click();
  act(1, 'right');
  a.turned[p2] = 90;
  act(2, 'up');
  act(4, 'up');
  assertEqual(a.order(), [p1, photos, p2, b2, b1], 'umsortiert');
  $('#pages').click();
  if (!$('#pages-panel').hidden) $('#pages-panel .pages-close').click();

  // Auf der gedrehten und auf der angehängten Seite weiterarbeiten
  a.tool('text');
  await a.show(p2);
  await put('turnedText', p2, 'FreeText', () => {
    a.hand.tap(a.at(p2, 60, 100));
    a.write($('.text-editor'), 'Nach dem Drehen: Öl');
    a.tool('mark');
  });
  a.option('Kreuz');
  await a.show(p2);
  await put('turnedMark', p2, 'Ink', () => { a.hand.tap(a.at(p2, 120, 100)); });
  a.tool('cloud');
  await a.show(p2);
  await put('turnedCloud', p2, 'Polygon', () => {
    a.hand.drag(a.at(p2, 470, 60), a.at(p2, 530, 130));
    a.write($('.cloud-editor'), 'Öffnung');
    a.tool('highlight');
  });
  a.option('Grün');
  await a.show(b2);
  await put('appended', b2, 'Highlight', drag(b2, [73, 774], [160, 774]));
  a.tool('underline');
  a.option('Rot');
  await a.show(b2);
  await put('underline', b2, 'Underline', drag(b2, [73, 756], [160, 756]));
  a.tool('strike');
  a.option('Rot');
  await a.show(b2);
  await put('strike', b2, 'StrikeOut', drag(b2, [73, 738], [160, 738]));
  a.tool('hand');
  return { made, pages: { p1, p2, photos, b1, b2 } };
}

// --- Bildschirm und Datei als Bild ---

const canvasOf = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
const dataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

// Warum zeigt die App dieses Foto nicht? Für die Fehlermeldung: was sie in die
// Konsole schrieb, ob der Browser das Foto in der Nähe des Sichtbaren sieht und ob
// sich die Vorschau der gesicherten Fotos von Hand erzeugen lässt.
async function whyNoPhoto(a, node) {
  const within = (promise, ms = 5000) => Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve('hängt'), ms))]);
  const told = (error) => `Fehler: ${[error?.message, error?.cause?.message].filter(Boolean).join(' / ')}`;
  const parts = [`Konsole: ${a.warnings.join('; ') || 'nichts'}`];
  const box = node.getBoundingClientRect();
  const seen = await within(new Promise((resolve) => {
    const observer = new a.win.IntersectionObserver(([entry]) => {
      observer.disconnect();
      resolve(entry.isIntersecting ? 'ja' : 'nein');
    }, { root: a.$('#viewer'), rootMargin: '100% 0px' });
    observer.observe(node.closest('.page'));
  })).catch(told);
  parts.push(`Fläche ${Math.round(box.width)}×${Math.round(box.height)}, Seite in der Nähe: ${seen}`);
  for (const image of a.drafted ?? []) {
    const { width, height, orientation = 1, mime, bytes } = image;
    if (orientation === 1 && Math.max(width, height) <= 1600) continue; // wird unverändert gezeigt
    const header = readImageHeader(bytes);
    const what = `${mime} ${width}×${height} Ausrichtung ${orientation}, Datei ${header?.width}×${header?.height}/${header?.orientation}, ${bytes.length} Bytes`;
    const made = (preview) => `gelingt ${preview.width}×${preview.height}`;
    const here = await within(previewImage(image, 1600).then(made, told));
    const there = await within(a.win.eval(`import(${JSON.stringify(new URL('../js/images.js', import.meta.url).href)})`)
      .then((module) => module.previewImage(image, 1600)).then(made, told)).catch(told);
    parts.push(`Vorschau ${what}: auf der Testseite ${here}, in der App ${there}`);
  }
  return parts.join(' | ');
}

// Was die App von dieser Seite zeigt: die Seite und darüber die Ebene mit den
// Elementen (samt deren Regeln aus app.css), ohne Formularfelder und Auswahl.
async function screenOf(a, id) {
  await a.show(id);
  const layer = a.page(id).querySelector('svg.overlay');
  const photos = () => [...layer.querySelectorAll('image')];
  await until(() => photos().every((node) => node.hasAttribute('href')), 'Fotos auf der Seite').catch(async (error) => {
    const missing = photos().filter((node) => !node.hasAttribute('href'));
    const where = layer.ownerDocument.visibilityState === 'visible' ? 'sichtbar' : 'im Hintergrund';
    throw new Error(`${error.message}: ${missing.length} von ${photos().length} ohne Bild, Seite ${id}, Fenster ${where}`
      + ` | ${await whyNoPhoto(a, missing[0])}`);
  });
  const { width, height } = a.page(id).getBoundingClientRect();
  const copy = layer.cloneNode(true);
  copy.querySelectorAll('.selection').forEach((node) => node.remove());
  for (const node of copy.querySelectorAll('image')) {
    node.setAttribute('href', await dataUrl(await (await fetch(node.getAttribute('href'))).blob()));
  }
  for (const [key, value] of Object.entries({
    viewBox: `0 0 ${width} ${height}`, width: width * SHARP, height: height * SHARP, xmlns: 'http://www.w3.org/2000/svg',
  })) copy.setAttribute(key, value);
  const create = (tag, attrs) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  };
  const style = create('style', {});
  style.textContent = [...a.doc.styleSheets].flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule.selectorText?.startsWith('.overlay')).map((rule) => rule.cssText).join('\n');
  copy.prepend(style, create('image', {
    href: a.page(id).querySelector('canvas.base').toDataURL(), width, height, preserveAspectRatio: 'none',
  }));
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  const canvas = canvasOf(Math.round(width * SHARP), Math.round(height * SHARP));
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Dieselbe Seite der Datei, gleich gross. annotations: false zeigt nur den Seiteninhalt.
const fileOf = (bytes, index, width, { annotations = true } = {}) => withPage(bytes, index, async (page) => {
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  const canvas = canvasOf(Math.round(viewport.width), Math.round(viewport.height));
  await page.render({
    canvasContext: canvas.getContext('2d', { willReadFrequently: true }), viewport, annotationMode: annotations ? 1 : 0,
  }).promise;
  return canvas;
});

// Was in diesem Ausschnitt nicht weiss ist: Umriss, kräftigste und mittlere Farbe.
function look(canvas, { left, top, width, height }) {
  const [x0, y0] = [Math.max(0, Math.floor(left)), Math.max(0, Math.floor(top))];
  const [w, h] = [Math.min(canvas.width, Math.ceil(left + width)) - x0, Math.min(canvas.height, Math.ceil(top + height)) - y0];
  const { data } = canvas.getContext('2d').getImageData(x0, y0, w, h);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const sum = [0, 0, 0];
  let strong = [255, 255, 255];
  let best = -1;
  for (let i = 0; i < w * h; i += 1) {
    const rgb = [data[i * 4], data[i * 4 + 1], data[i * 4 + 2]];
    rgb.forEach((value, k) => { sum[k] += value; });
    const low = Math.min(...rgb);
    if (low > 190) continue;
    const [x, y] = [x0 + (i % w), y0 + Math.floor(i / w)];
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x + 1);
    box[3] = Math.max(box[3], y + 1);
    const colourful = Math.max(...rgb) - low;
    const weight = colourful > 60 ? 1000 + colourful : 255 - low;
    if (weight > best) [best, strong] = [weight, rgb];
  }
  return { empty: best < 0, box, strong, mean: sum.map((value) => value / (w * h)) };
}

// Wo das Element am Bildschirm liegt, in Bildpunkten, mit etwas Rand.
function regionOf(a, id, pageId, gap) {
  const group = a.elements().find((el) => el.dataset.id === id);
  const text = group.querySelector('.free-text:not(.cloud-label) .hit');
  const box = (text ?? group.querySelector('.bounds, .hit')).getBoundingClientRect();
  const page = a.page(pageId).getBoundingClientRect();
  const room = gap * a.transform(pageId).scale;
  return {
    left: (box.left - page.left - room) * SHARP, top: (box.top - page.top - room) * SHARP,
    width: (box.width + 2 * room) * SHARP, height: (box.height + 2 * room) * SHARP,
  };
}

// --- Die Dateien prüfen ---

// Alle Verweise der Datei zeigen auf etwas.
function assertNoDangling(doc, label) {
  const bad = [];
  const visit = (object, path) => {
    if (object instanceof PDFRef) {
      if (doc.context.lookup(object) === undefined) bad.push(`${path} -> ${object}`);
    } else if (object instanceof PDFArray) object.asArray().forEach((value, i) => visit(value, `${path}[${i}]`));
    else if (object instanceof PDFStream) visit(object.dict, path);
    else if (object instanceof PDFDict) for (const [key, value] of object.entries()) visit(value, `${path}${key}`);
  };
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) visit(object, String(ref));
  assertEqual(bad, [], `${label}: Verweise ins Leere`);
}

const text = (dict, key) => dict.lookup(PDFName.of(key))?.decodeText();

// Je Seite die Anmerkungen ohne Formularfelder: Map NM -> Dict.
const annotsByName = (doc) => doc.getPages().map((page) => {
  const annots = page.node.Annots();
  return new Map(Array.from({ length: annots?.size() ?? 0 }, (_, i) => annots.lookup(i))
    .filter((dict) => text(dict, 'Subtype') !== 'Widget').map((dict) => [text(dict, 'NM'), dict]));
});

async function checkStructure(bytes, { flatten, made, order, pages, label }) {
  // pdf-lib und pdf.js sehen dieselben Seiten in derselben Reihenfolge und Drehung.
  const doc = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
  const turns = order.map((id) => (id === pages.p2 ? 90 : 0));
  assertEqual(doc.getPages().map((page) => page.getRotation().angle), turns, `${label}: /Rotate (pdf-lib)`);
  const { pdf } = await openPdf(bytes);
  try {
    assertEqual(await Promise.all(order.map(async (_, i) => (await pdf.getPage(i + 1)).rotate)), turns, `${label}: /Rotate (pdf.js)`);
    assertEqual(pdf.numPages, order.length, `${label}: Seiten`);
  } finally {
    await pdf.destroy();
  }
  const words = await Promise.all(order.map(async (_, i) => (await textItemsOf(bytes, i)).map((item) => item.str)));
  assertEqual([words[0].includes('Testformular'), words[2].includes('Ort'), words[3][0], words[4][0]],
    [true, true, 'Seite 2 Zeile 1', 'Seite 1 Zeile 1'], `${label}: Reihenfolge`);
  assertNoDangling(doc, label);

  // Formular: echte Feldwerte oder fester Text
  const values = { ...VALUES, Datum: todayString() };
  if (flatten) {
    assertEqual(await formNames(bytes), [], `${label}: Felder`);
    for (const wanted of [values.Name, 'Äpfel & Öl 50 €', 'zweite Zeile', values.Datum, 'Zürich', '4711', 'CH']) {
      assert(words[0].includes(wanted), `${label}: „${wanted}“ fehlt auf Seite 1: ${words[0].join(' | ')}`);
    }
    assert(words[2].includes('Zürich'), `${label}: Ort auf Seite 2`);
  } else {
    for (const [name, value] of Object.entries(values)) assertEqual(await fieldValue(bytes, name), value, `${label}: ${name}`);
  }

  // Anmerkungen
  const annots = annotsByName(doc);
  const wanted = Object.entries(made).filter(([name, { subtype }]) => subtype && (!flatten || name === 'note'));
  for (const [name, { id, pageId, subtype }] of wanted) {
    const dict = annots[order.indexOf(pageId)].get(id);
    assert(dict, `${label}: Anmerkung ${name} fehlt`);
    assertEqual(text(dict, 'Subtype'), subtype, `${label}: ${name}`);
    const look = dict.lookup(PDFName.of('AP')).lookup(PDFName.of('N'));
    assert(look instanceof PDFStream && look.getContentsSize() > 0, `${label}: ${name} ohne Erscheinungsbild`);
  }
  const labels = flatten ? 0 : 2; // die Beschriftungen der Wolken sind eigene Anmerkungen
  assertEqual(annots.reduce((sum, map) => sum + map.size, 0), wanted.length + labels, `${label}: Zahl der Anmerkungen`);
  // Das Mass: als Anmerkung ein echtes Mass mit Massstab, eingebettet Text der Seite.
  if (flatten) assert(words[0].includes(MEASURED), `${label}: Masszahl fehlt auf Seite 1: ${words[0].join(' | ')}`);
  else {
    const measure = annots[0].get(made.measure.id);
    assertEqual([text(measure, 'IT'), text(measure, 'Contents'), text(measure.lookup(PDFName.of('Measure')), 'R')],
      ['LineDimension', MEASURED, '1 mm = 100 mm'], `${label}: Mass`);
  }
  const note = annots[0].get(made.note.id);
  assertEqual(text(note, 'Contents').replace(/^[^\r]*\r/, ''), NOTE.replace('\n', '\r'), `${label}: Bemerkung`);
  for (const map of annots) for (const [id, dict] of map) assertEqual(text(dict, 'T'), 'PDF-Werk', `${label}: Autor von ${id}`);

  // Fotos: Grösse je Qualität, keine Aufnahmedaten
  const images = await imagesIn(bytes);
  assertEqual(images.map(({ width, height }) => `${width}×${height}`).sort(),
    ['1364×2000', '1500×2000', '1600×1200', '2000×1500', '900×600'], `${label}: Fotos`);
  for (const data of [bytes, ...images.map((image) => image.bytes)]) {
    assert(!includesBytes(data, GPS_BYTES) && !includesBytes(data, 'Exif\0'), `${label}: Aufnahmedaten in der Datei`);
  }
  const colors = await colorsOn(bytes, order.indexOf(pages.photos));
  const seen = [[2600, 1950], [1800, 2400], [900, 600], [1500, 2200]].map(([w, h], i) => {
    const { x, y, w: cw, h: ch } = gridCells(4)[i];
    return colors.corners(fitRect(w, h, [x, y, x + cw, y + ch]));
  });
  assertEqual(seen, [UPRIGHT, TURNED, UPRIGHT, UPRIGHT], `${label}: Fotoseite`);
}

// Jedes Element liegt in der Datei, wo es die App zeigt, in derselben Farbe.
async function checkLook(a, bytes, { flatten, made, order, label }) {
  const annots = annotsByName(await PDFDocument.load(bytes.slice(), { updateMetadata: false }));
  const problems = [];
  for (const [index, pageId] of order.entries()) {
    const here = Object.entries(made).filter(([, el]) => el.pageId === pageId);
    if (here.length === 0) continue;
    const screen = await screenOf(a, pageId);
    const file = await fileOf(bytes, index, screen.width);
    const content = await fileOf(bytes, index, screen.width, { annotations: false });
    await stage('page', { label, index, screen, file });
    assertClose([file.width, file.height], [screen.width, screen.height], 2);
    const point = a.transform(pageId).scale * SHARP; // Bildpunkte je PDF-Punkt
    for (const [name, { id, subtype }] of here) {
      // Dicht daneben liegen der Rahmen des Unterschriftsfelds und die Fotos.
      const region = regionOf(a, id, pageId, name === 'signature' ? -1 : name.startsWith('caption') ? 0 : 2);
      const [shown, saved, fixed] = [screen, file, content].map((canvas) => look(canvas, region));
      const complain = (what) => problems.push(`${label} ${name}: ${what}`);
      if (shown.empty || saved.empty) {
        complain(`leer (App ${shown.empty}, Datei ${saved.empty})`);
        continue;
      }
      const off = Math.max(...shown.box.map((value, i) => Math.abs(value - saved.box[i]))) / point;
      if (off > 1.2) complain(`${off.toFixed(1)} pt verschoben: App ${shown.box}, Datei ${saved.box}`);
      // Der Leuchtstift ist am Bildschirm absichtlich blasser (markup.js).
      const pale = subtype === 'Highlight';
      const colour = Math.max(...shown.strong.map((value, i) => Math.abs(value - saved.strong[i])));
      if (colour > (pale ? 90 : 45)) complain(`Farbe App ${shown.strong}, Datei ${saved.strong}`);
      const mean = Math.max(...shown.mean.map((value, i) => Math.abs(value - saved.mean[i])));
      if (mean > (pale ? 70 : 12)) complain(`im Mittel App ${shown.mean.map(Math.round)}, Datei ${saved.mean.map(Math.round)}`);
      // Fest in der Seite stehen Unterschrift und Foto, eingebettet alles ausser der Bemerkung.
      const inContent = subtype === null || (flatten && name !== 'note');
      const same = Math.max(...fixed.mean.map((value, i) => Math.abs(value - saved.mean[i]))) < 1;
      if (same !== inContent) complain(inContent ? 'nicht im Seiteninhalt' : 'auch im Seiteninhalt');
      const dict = annots[index].get(id);
      if (!dict) continue;
      // /Rect umschliesst, was zu sehen ist (bei der Wolke samt Beschriftung), und kaum mehr.
      const rects = [dict, annots[index].get(`${id}-label`)].filter(Boolean)
        .map((one) => a.transform(pageId).rectToScreen(one.lookup(PDFName.of('Rect')).asArray().map((value) => value.asNumber())));
      const around = [Math.min(...rects.map((r) => r.left)), Math.min(...rects.map((r) => r.top)),
        Math.max(...rects.map((r) => r.left + r.width)), Math.max(...rects.map((r) => r.top + r.height))].map((value) => value * SHARP);
      const [l, t, r, b] = saved.box;
      if (l < around[0] - point || t < around[1] - point || r > around[2] + point || b > around[3] + point) {
        complain(`/Rect ${around.map(Math.round)} umschliesst ${saved.box} nicht`);
      }
    }
  }
  assertEqual(problems, [], 'Bildschirm und Datei');
}

const $scale = (a) => a.$('.tool-options [data-option="scale"]')?.textContent;

// Die gespeicherte Datei wieder in der App: ansehen, ändern, nochmals speichern.
async function checkRoundTrip(a, bytes, { flatten, label }) {
  const asked = [];
  a.win.confirm = (question) => { asked.push(question); return true; };
  await chooseFile(a, pdfFile(bytes, `${label}.pdf`));
  await until(() => a.$('#filename').textContent === `${label}.pdf`, `${label} wieder offen`);
  a.turned = { p3: 90 }; // die App zählt neu: p1, p2, …
  a.boxes = { p2: PHOTO_PAGE };
  // Ohne Einbetten sind die Markierungen wieder Elemente, siehe roundtrip.js.
  assertEqual([a.order(), asked, a.message(), a.elements().length > 0], [['p1', 'p2', 'p3', 'p4', 'p5'], [], '', !flatten], label);
  for (const id of a.order()) {
    const shown = await screenOf(a, id);
    const whole = look(shown, { left: 0, top: 0, width: shown.width, height: shown.height });
    assert(!whole.empty, `${label}: ${id} leer`);
  }
  // Der Massstab der Seite ist in beiden Dateien wieder da, das Mass nur ohne Einbetten.
  await a.show('p1');
  a.tool('measure');
  assertEqual([$scale(a), a.all('.overlay .element .measure text').map((node) => node.textContent)],
    ['1:100', flatten ? [] : [MEASURED]], `${label}: Massstab und Mass`);
  a.tool('hand');
  if (flatten) assertEqual(a.all('.formLayer [data-field]').length, 0, `${label}: Felder`);
  else {
    assertEqual(['Name', 'Bemerkung', 'Ort', 'Land', 'Datum'].map((name) => a.fields(name)[0].value),
      [VALUES.Name, VALUES.Bemerkung, VALUES.Ort, VALUES.Land, todayString()], label);
    assertEqual([a.fields('Einverstanden')[0].checked, a.fields('Anrede').map((el) => el.checked)], [true, [false, true]], label);
    a.write(a.fields('Name')[0], 'Neuer Name');
    a.fields('Name')[0].blur();
  }
  a.tool('mark');
  await a.show('p3');
  const id = await a.adds(() => { a.hand.tap(a.at('p3', 160, 100)); }, 'Häkchen nach dem Öffnen');
  a.tool('hand');
  const again = await a.save({ flatten: false });
  assertEqual(again.name, `${label}-bearbeitet.pdf`, 'Dateiname');
  const [was, now] = await Promise.all([bytes, again.bytes].map(async (data) => PDFDocument.load(data.slice())));
  assertNoDangling(now, `${label}, nochmals`);
  // Sortiert: ein Foto bleibt Anmerkung der Datei, die Elemente kommen neu dahinter.
  const names = (doc) => annotsByName(doc).map((map) => [...map.keys()].sort());
  const expected = names(was);
  expected[2].push(id);
  expected[2].sort();
  assertEqual(names(now), expected, `${label}: Anmerkungen nach dem zweiten Speichern`);
  assertEqual(now.getPages().map((page) => page.getRotation().angle), [0, 0, 90, 0, 0], label);
  if (!flatten) {
    assertEqual([await fieldValue(again.bytes, 'Name'), await fieldValue(again.bytes, 'Ort')], ['Neuer Name', VALUES.Ort], label);
  }
  // Was vorher da war, sieht noch gleich aus (ohne das neue Häkchen).
  for (const index of [1, 2, 3]) {
    const [old, fresh] = await Promise.all([bytes, again.bytes].map((data) => fileOf(data, index, 900)));
    const size = { left: index === 2 ? 300 : 0, top: 0, width: old.width, height: old.height };
    assertClose(look(fresh, size).mean, look(old, size).mean, 0.5);
  }
}

for (const [device, size, pointerType] of [
  ['Mac 1000×1700, Maus', { width: 1000, height: 1700 }, 'mouse'],
  ['Telefon 390×844, Finger', { width: 390, height: 844 }, 'touch'],
]) {
  test(`Gesamtdurchlauf ${device}`, async () => {
    await dropDatabase(DB);
    useDatabase(DB);
    let a = null;
    try {
      a = driver(await openInApp(await makeFormPdf(), { ...size, name: 'Formular.pdf', database: DB }), pointerType);
      const { made, pages } = await play(a);
      const order = a.order();
      const drawn = a.drawn();
      const [colours, places] = [a.colours(), a.places()];
      const { turned, boxes } = a;
      await stage('played', { device, app: a });

      // In den Hintergrund, geschlossen, neu gestartet, wiederhergestellt
      Object.defineProperty(a.doc, 'visibilityState', { value: 'hidden', configurable: true });
      a.doc.dispatchEvent(new a.win.Event('visibilitychange'));
      const end = Date.now() + 20_000;
      while ((await loadDraft())?.state.elements.length !== drawn.length) {
        assert(Date.now() < end, 'Zwischenstand nicht gesichert');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      a.remove();
      const drafted = Object.values((await loadDraft()).state.images).filter((image) => image.bytes); // für whyNoPhoto
      a = driver(await loadApp({ ...size, database: DB }), pointerType);
      await until(() => !a.$('#draft').hidden, 'Angebot');
      a.$('#draft-restore').click();
      await until(() => a.$('canvas.base')?.width > 0, 'wiederhergestellt');
      Object.assign(a, { turned, boxes, drafted });
      assertEqual([a.order(), a.drawn(), a.$('#filename').textContent], [order, drawn, 'Formular.pdf'], 'nach dem Neustart');
      assertEqual(a.colours(), colours, 'Farben nach dem Neustart');
      assertClose(a.places(), places, 0.5);
      assertEqual([a.fields('Name')[0].value, a.fields('Ort')[1].value, a.fields('Datum')[0].value, a.fields('Anrede')[1].checked],
        [VALUES.Name, VALUES.Ort, todayString(), true], 'Formular nach dem Neustart');
      await stage('restored', { device, app: a });

      const files = [];
      for (const [flatten, label] of [[false, 'ohne-einbetten'], [true, 'mit-einbetten']]) {
        const { bytes, name } = await a.save({ flatten });
        assertEqual([name, a.message().includes('?')], ['Formular-bearbeitet.pdf', false], label);
        files.push({ bytes, flatten, label, made, order, pages });
        await stage('file', { device, label, bytes });
      }
      for (const file of files) await checkStructure(file.bytes, file);
      for (const file of files) await checkLook(a, file.bytes, file);
      for (const file of files) await checkRoundTrip(a, file.bytes, file);
    } finally {
      a?.remove();
      useDatabase('pdfwerkzeug');
      await dropDatabase(DB);
    }
  });
}
