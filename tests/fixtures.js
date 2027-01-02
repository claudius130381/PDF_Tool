// Erzeugt die Test-PDFs mit pdf-lib. Alle Funktionen liefern Promise<Uint8Array>.
import {
  PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, StandardFonts, rgb, degrees,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const A4 = [595, 842];
const A1_LANDSCAPE = [2384, 1684];
const A3_LANDSCAPE = [1191, 842];

// Wie A4, aber mit Schrift; liefert auch eine Hilfe zum Beschriften.
async function newDoc() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const write = (page, text, x, y, size = 12) => page.drawText(text, { x, y, size, font });
  return { doc, write };
}

// pdf-lib kennt keine Unterschriftsfelder, deshalb von Hand.
function addSignatureField(doc, page, name, [x, y, w, h]) {
  const ref = doc.context.register(doc.context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of(name),
    Rect: [x, y, x + w, y + h], F: 4, P: page.ref,
  }));
  page.node.addAnnot(ref);
  doc.getForm().acroForm.addField(ref);
  page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 });
}

export async function makeFormPdf() {
  const { doc, write } = await newDoc();
  const first = doc.addPage(A4);
  const second = doc.addPage(A4);
  const form = doc.getForm();
  const at = (x, y, width = 240, height = 20) => ({ x, y, width, height });
  write(first, 'Testformular', 50, 790, 18);
  const label = (text, y) => write(first, text, 50, y + 6);

  label('Name', 730);
  form.createTextField('Name').addToPage(first, at(180, 730));
  label('Datum', 695);
  form.createTextField('Datum').addToPage(first, at(180, 695));
  label('Bemerkung', 640);
  const remark = form.createTextField('Bemerkung');
  remark.enableMultiline();
  remark.addToPage(first, at(180, 600, 340, 60));

  const place = form.createTextField('Ort');
  label('Ort', 560);
  place.addToPage(first, at(180, 560));
  write(second, 'Ort', 50, 766);
  place.addToPage(second, at(180, 760));

  label('Nummer', 525);
  const number = form.createTextField('Nummer');
  number.setText('4711');
  number.enableReadOnly();
  number.addToPage(first, at(180, 525));

  label('Einverstanden', 490);
  form.createCheckBox('Einverstanden').addToPage(first, at(180, 490, 18, 18));

  label('Anrede', 455);
  const title = form.createRadioGroup('Anrede');
  title.addOptionToPage('Herr', first, at(180, 455, 18, 18));
  write(first, 'Herr', 204, 459);
  title.addOptionToPage('Frau', first, at(260, 455, 18, 18));
  write(first, 'Frau', 284, 459);

  label('Land', 420);
  const country = form.createDropdown('Land');
  country.addOptions(['CH', 'DE', 'AT']);
  country.addToPage(first, at(180, 420, 120));

  label('Unterschrift', 350);
  addSignatureField(doc, first, 'Unterschrift', [180, 330, 240, 60]);
  // pdf-lib hat beim Anlegen eine feste Grösse eingetragen (bei „Bemerkung“ 51 pt);
  // echte Formulare verlangen meist „automatisch“ (0 Tf).
  for (const field of form.getFields()) {
    if (['Anrede', 'Einverstanden', 'Unterschrift'].includes(field.getName())) continue;
    field.acroField.setDefaultAppearance('0 0 0 rg\n/Helvetica 0 Tf');
  }
  return doc.save({ updateFieldAppearances: false });
}

// Wie Formulare aus der Praxis: enge Felder nebeneinander, eine Auswahl mit
// eigenem leerem Eintrag, ein Textfeld für die Unterschrift und Fotorahmen
// (Schaltflächen, über die Acrobat ein Bild lädt): zwei auf Seite 1, einer auf
// Seite 2. „ok“ ist eine gewöhnliche kleine Schaltfläche. Dazu Felder mit den
// Formatangaben von Acrobat: „zeit“ (Uhrzeit), „tag“ (Datum), „spannung“ (Zahl in
// Volt, deren Skript „spannung_zeit“ nennt) und „photo_01_zeit“ zum ersten Rahmen.
export async function makeFramesPdf() {
  const { doc } = await newDoc();
  const first = doc.addPage(A4);
  const second = doc.addPage(A4);
  const form = doc.getForm();
  const { context } = doc;
  form.createTextField('nummer').addToPage(first, { x: 50, y: 780, width: 140, height: 14 });
  form.createTextField('datum').addToPage(first, { x: 200, y: 780, width: 110, height: 14 });
  const result = form.createDropdown('ergebnis');
  result.addOptions(['', 'Ja', 'Nein']);
  result.addToPage(first, { x: 330, y: 780, width: 100, height: 14 });
  form.createTextField('signature').addToPage(first, { x: 300, y: 600, width: 250, height: 20 });
  const script = context.register(context.obj({ S: 'JavaScript', JS: PDFString.of('event.target.buttonImportIcon();') }));
  const button = (name, page, rect) => {
    const ref = context.register(context.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Btn', Ff: 65536, T: PDFString.of(name), Rect: rect, F: 4, P: page.ref, A: script,
    }));
    page.node.addAnnot(ref);
    form.acroForm.addField(ref);
  };
  button('photo_01', first, [40, 300, 290, 490]);
  button('photo_02', first, [305, 300, 555, 490]);
  button('photo_03', second, [40, 500, 290, 690]);
  button('ok', first, [40, 250, 100, 270]);
  const js = (code) => context.obj({ S: 'JavaScript', JS: PDFString.of(code) });
  const formatted = (name, x, actions) => {
    const field = form.createTextField(name);
    field.addToPage(first, { x, y: 740, width: 110, height: 14 });
    field.acroField.dict.set(PDFName.of('AA'), context.obj(Object.fromEntries(
      Object.entries(actions).map(([key, code]) => [key, js(code)]))));
  };
  formatted('zeit', 50, { F: 'AFTime_Format(0);', K: 'AFTime_Keystroke(0);' });
  formatted('tag', 170, { F: 'AFDate_FormatEx("dd.mm.yyyy");', K: 'AFDate_KeystrokeEx("dd.mm.yyyy");' });
  formatted('spannung', 290, {
    F: 'AFNumber_Format(2, 1, 0, 0, " V", false);', K: 'AFNumber_Keystroke(2, 1, 0, 0, " V", false);',
    V: 'zeitEin(event.value, "spannung_zeit");',
  });
  formatted('spannung_zeit', 410, { F: 'AFTime_Format(0);' });
  form.createTextField('photo_01_zeit').addToPage(first, { x: 40, y: 280, width: 120, height: 14 });
  return doc.save({ updateFieldAppearances: false });
}

// Unterschriftsfelder mit deckendem (rotem) Erscheinungsbild, wie fremde
// Programme sie anlegen. Alle Widgets teilen sich dasselbe /AP. „Signiert“ hat
// schon einen Wert (/V).
export async function makeOpaqueSignaturePdf() {
  const { doc } = await newDoc();
  const page = doc.addPage(A4);
  const { context } = doc;
  const image = context.register(context.flateStream('1 0 0 rg 0 0 240 60 re f', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 240, 60],
  }));
  const appearance = context.register(context.obj({ N: image }));
  const field = (name, y, extra = {}) => {
    const ref = context.register(context.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of(name), Rect: [180, y, 420, y + 60],
      F: 4, P: page.ref, AP: appearance, ...extra,
    }));
    page.node.addAnnot(ref);
    doc.getForm().acroForm.addField(ref);
  };
  field('Leer', 600);
  field('Daneben', 400);
  field('Signiert', 200, { V: context.register(context.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite' })) });
  return doc.save({ updateFieldAppearances: false });
}

// Sonderfälle: schreibgeschützte Ankreuz-, Options- und Auswahlfelder, ein
// Ankreuzfeld mit zwei Widgets, Höchstlänge, vorbelegter Text und eine Auswahl,
// deren gespeicherte Werte anders heissen als die angezeigten.
export async function makeFormEdgePdf() {
  const { doc } = await newDoc();
  const first = doc.addPage(A4);
  const second = doc.addPage(A4);
  const form = doc.getForm();
  const at = (x, y, width = 240, height = 20) => ({ x, y, width, height });

  const filled = form.createTextField('Vorname');
  filled.setText('Anna');
  filled.addToPage(first, at(180, 730));
  const short = form.createTextField('PLZ');
  short.setMaxLength(4);
  short.addToPage(first, at(180, 695, 60));

  const twice = form.createCheckBox('Doppelt');
  twice.addToPage(first, at(180, 660, 18, 18));
  twice.addToPage(second, at(180, 660, 18, 18));

  const locked = form.createCheckBox('Gesperrt');
  locked.addToPage(first, at(180, 620, 18, 18));
  locked.check();
  locked.enableReadOnly();

  const choice = form.createRadioGroup('Fest');
  choice.addOptionToPage('Ja', first, at(180, 580, 18, 18));
  choice.addOptionToPage('Nein', first, at(260, 580, 18, 18));
  choice.select('Nein');
  choice.enableReadOnly();

  const fixed = form.createDropdown('Sprache');
  fixed.addOptions(['DE', 'FR']);
  fixed.addToPage(first, at(180, 540, 120));
  fixed.select('FR');
  fixed.enableReadOnly();

  const canton = form.createDropdown('Kanton');
  canton.addToPage(first, at(180, 500, 160));
  canton.acroField.dict.set(PDFName.of('Opt'), doc.context.obj([
    [PDFHexString.fromText('BS'), PDFHexString.fromText('Basel-Stadt')],
    [PDFHexString.fromText('ZH'), PDFHexString.fromText('Zürich')],
    [PDFHexString.fromText('LD'), PDFHexString.fromText('Łódź')],
  ]));
  return doc.save();
}

// Querformular: Seite mit /Rotate 90. „Quer“ ist dagegen gedreht (MK /R 90) und
// erscheint aufrecht, „Roh“ nicht und steht am Bildschirm senkrecht.
export async function makeRotatedFormPdf() {
  const { doc } = await newDoc();
  const page = doc.addPage(A4);
  page.setRotation(degrees(90));
  const form = doc.getForm();
  form.createTextField('Quer').addToPage(page, { x: 200, y: 100, width: 240, height: 20, rotate: degrees(90) });
  form.createTextField('Roh').addToPage(page, { x: 300, y: 100, width: 240, height: 20 });
  return doc.save();
}

// Ein Ankreuzfeld, dessen Widgets verschieden heissen (Ja/Nein): angekreuzt ist
// höchstens eine Antwort. „Anrede“ ebenso, mit Umlaut im Namen des Zustands.
export async function makeYesNoPdf() {
  const { doc } = await newDoc();
  const page = doc.addPage(A4);
  const { context } = doc;
  const image = (ops) => context.register(context.flateStream(ops, { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 18, 18] }));
  const group = (name, states, y, extra = {}) => {
    const parent = context.nextRef();
    const kids = states.map((state, i) => {
      const N = context.obj({});
      N.set(PDFName.of(state), image('3 3 12 12 re f')); // angekreuzt: schwarzes Quadrat
      N.set(PDFName.of('Off'), image(''));
      const ref = context.register(context.obj({
        Type: 'Annot', Subtype: 'Widget', Rect: [180 + i * 80, y, 198 + i * 80, y + 18], F: 4, P: page.ref,
        Parent: parent, AS: 'Off', AP: { N },
      }));
      page.node.addAnnot(ref);
      return ref;
    });
    context.assign(parent, context.obj({ FT: 'Btn', T: PDFString.of(name), Kids: kids, ...extra }));
    doc.getForm().acroForm.addField(parent);
  };
  group('Antwort', ['Ja', 'Nein'], 730, { TU: PDFHexString.fromText('Sind Sie einverstanden?') });
  group('Anrede', ['weiblich', 'männlich'], 690);
  return doc.save({ updateFieldAppearances: false });
}

// makeFormPdf, nachträglich beschädigt; change(doc, acroForm) macht den Schaden.
async function damaged(change) {
  const doc = await PDFDocument.load(await makeFormPdf());
  await change(doc, doc.getForm().acroForm);
  return doc.save({ updateFieldAppearances: false });
}

// Einträge in /Fields und /Kids, hinter denen nichts steht.
export const makeDanglingFieldPdf = () => damaged((doc, acroForm) => {
  const ort = doc.getForm().getTextField('Ort').acroField;
  ort.dict.lookup(PDFName.of('Kids')).push(PDFRef.of(9998));
  acroForm.dict.lookup(PDFName.of('Fields')).push(PDFRef.of(9999));
});

// Widgets, die auf keiner Seite liegen: eines zusätzlich bei „Ort“, und das
// ganze Feld „Verwaist“.
export const makeOrphanWidgetPdf = () => damaged((doc, acroForm) => {
  const { context } = doc;
  const widget = (entries) => context.register(context.obj({
    Type: 'Annot', Subtype: 'Widget', Rect: [50, 50, 200, 70], ...entries,
  }));
  const ort = doc.getForm().getTextField('Ort').acroField;
  ort.dict.lookup(PDFName.of('Kids')).push(widget({ Parent: ort.ref }));
  acroForm.addField(widget({ FT: 'Tx', T: PDFString.of('Verwaist'), DA: PDFString.of('/Helv 12 Tf 0 g') }));
});

// Das Widget von „Name“ hat kein /Rect: pdf-lib kann es weder zeichnen noch einbetten.
export const makeNoRectPdf = () => damaged((doc) => {
  const [widget] = doc.getForm().getTextField('Name').acroField.getWidgets();
  widget.dict.delete(PDFName.of('Rect'));
});

// Das Erscheinungsbild von „Einverstanden“ ist keines: pdf-lib wirft schon beim
// Lesen seiner Zustände. Es steht vor der Optionsgruppe „Anrede“.
export const makeOddFieldPdf = () => damaged((doc) => {
  const [widget] = doc.getForm().getCheckBox('Einverstanden').acroField.getWidgets();
  widget.dict.set(PDFName.of('AP'), doc.context.obj({ N: 5 }));
  // Erst damit zählt, was nur pdf-lib liest: die Namen der Optionen.
  const group = doc.getForm().getRadioGroup('Anrede').acroField;
  group.setOpt([PDFHexString.fromText('Sehr geehrter Herr'), PDFHexString.fromText('Sehr geehrte Frau')]);
});

// /Fields ist keine Liste: pdf-lib sieht dann keine Felder.
export const makeNoFieldListPdf = () => damaged((doc, acroForm) => {
  acroForm.dict.set(PDFName.of('Fields'), PDFNumber.of(5));
});

// /AcroForm ist gar kein Formular: getForm() von pdf-lib bricht ab.
export const makeUnreadableFormPdf = () => damaged((doc) => {
  doc.catalog.set(PDFName.of('AcroForm'), PDFNumber.of(5));
});

// Wie fremde Programme Formulare hinterlassen: Widgets ohne Erscheinungsbild,
// ein Ankreuzfeld ohne Bild für „Off“, ein verstecktes Feld.
export async function makeBareFormPdf() {
  const { doc } = await newDoc();
  const page = doc.addPage(A4);
  const { context } = doc;
  const field = (name, entries, [x, y, w, h]) => {
    const ref = context.register(context.obj({
      Type: 'Annot', Subtype: 'Widget', T: PDFString.of(name), Rect: [x, y, x + w, y + h], F: 4, P: page.ref, ...entries,
    }));
    page.node.addAnnot(ref);
    doc.getForm().acroForm.addField(ref);
  };
  const da = PDFString.of('/Helv 12 Tf 0 g');
  field('Stadt', { FT: 'Tx', DA: da, V: PDFHexString.fromText('Київ') }, [180, 730, 240, 20]);
  field('Leer', { FT: 'Btn' }, [180, 690, 18, 18]);
  const black = context.register(context.formXObject(
    [], { BBox: context.obj([0, 0, 18, 18]) },
  ));
  field('NurAn', { FT: 'Btn', AS: 'Off', AP: context.obj({ N: { Ja: black } }) }, [180, 650, 18, 18]);
  field('Versteckt', { FT: 'Tx', DA: da, V: PDFString.of('geheim'), F: 2 }, [180, 610, 240, 20]);
  field('Knopf', { FT: 'Btn', Ff: 1 << 16 }, [180, 570, 80, 20]);
  field('Sig', { FT: 'Sig' }, [180, 500, 240, 60]);
  return doc.save({ updateFieldAppearances: false });
}

// Ein "eingescanntes" Blatt: Text nur als Pixel in einem Bild.
async function scanImage() {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;
  canvas.height = 1754;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f2f0ea';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#222';
  ctx.font = '48px sans-serif';
  ctx.fillText('Eingescanntes Formular', 100, 150);
  ctx.font = '30px sans-serif';
  for (const [i, text] of ['Name:', 'Adresse:', 'Datum:', 'Unterschrift:'].entries()) {
    const y = 300 + i * 120;
    ctx.fillText(text, 100, y);
    ctx.fillRect(340, y + 6, 700, 2);
  }
  ctx.strokeStyle = '#222';
  ctx.lineWidth = 6;
  ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

export async function makeScanPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A4);
  const image = await doc.embedPng(await scanImage());
  page.drawImage(image, { x: 0, y: 0, width: A4[0], height: A4[1] });
  return doc.save();
}

// A1 quer: 2000 Linien (Raster und Schraffur) und 50 Textstücke.
export async function makeLargePlanPdf() {
  const { doc, write } = await newDoc();
  const page = doc.addPage(A1_LANDSCAPE);
  const [width, height] = A1_LANDSCAPE;
  const line = (x0, y0, x1, y1, thickness, grey) => page.drawLine({
    start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness, color: rgb(grey, grey, grey),
  });
  for (let i = 0; i < 800; i += 1) line(40 + i * 2.88, 40, 40 + i * 2.88, height - 40, 0.1, 0.75);
  for (let i = 0; i < 600; i += 1) line(40, 40 + i * 2.67, width - 40, 40 + i * 2.67, 0.1, 0.75);
  for (let i = 0; i < 600; i += 1) {
    const x = 60 + (i % 40) * 57;
    const y = 60 + Math.floor(i / 40) * 105;
    line(x, y, x + 45, y + 80, 0.5, 0.2);
  }
  for (let i = 0; i < 50; i += 1) {
    const x = 80 + (i % 10) * 230;
    const y = 120 + Math.floor(i / 10) * 320;
    page.drawRectangle({ x: x - 4, y: y - 4, width: 120, height: 20, color: rgb(1, 1, 1) });
    write(page, `Raum ${i + 1}  12.5 m2`, x, y, 10);
  }
  return doc.save();
}

// A1 quer mit sehr vielen kurzen Linien (je 50 in einem Pfad), für die Obergrenze beim Einrasten.
export async function makeDensePlanPdf(lines) {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A1_LANDSCAPE);
  const parts = [];
  for (let i = 0; i < lines; i += 1) {
    const x = 20 + (i % 1000) * 2.3;
    const y = 20 + Math.floor(i / 1000) * 3;
    parts.push(`${x.toFixed(1)} ${y} m ${(x + 2).toFixed(1)} ${y + 2} l`);
    if (i % 50 === 49 || i === lines - 1) parts.push('S');
  }
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(parts.join('\n'))));
  return doc.save();
}

// A3 quer mit bekannten Linien, zum Messen und Einrasten. Liefert
// { bytes, ends, crossings }: Enden und Kreuzungen der Linien im Benutzerraum.
// cropOffset versetzt das Blatt (/CropBox) samt Inhalt im Benutzerraum.
export async function makePlanPdf({ userUnit = 1, cropOffset = [0, 0], rotate = 0, stroke = null } = {}) {
  const doc = await PDFDocument.create();
  const [width, height] = A3_LANDSCAPE;
  const [dx, dy] = cropOffset;
  const page = doc.addPage([width + dx, height + dy]);
  page.setCropBox(dx, dy, width, height);
  if (rotate) page.setRotation(degrees(rotate));
  if (userUnit !== 1) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(userUnit));
  // Linie im Form-XObject: (0, 0)–(50, 25) mit Matrix [2 0 0 2 600 400].
  const form = doc.context.register(doc.context.stream('0 0 m 50 25 l S', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 25], Matrix: [2, 0, 0, 2, 600, 400],
  }));
  page.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: { Fm1: form } }));
  const content = [
    `1 0 0 1 ${dx} ${dy} cm`,
    ...(stroke ? [`${stroke.join(' ')} RG`] : []), // Farbe aller Linien, sonst schwarz
    '100 100 m 300 100 l 300 200 l 100 200 l h S', // Rechteck 200×100
    '100 100 m 300 200 l S', // Diagonale
    '350 250 m 450 350 l S 350 350 m 450 250 l S', // Kreuzung bei (400, 300)
    '500 100 150 80 re S',
    '/Fm1 Do',
    'q 0 1 -1 0 900 500 cm 0 0 m 100 0 l S Q', // um 90° gedreht: (900, 500)–(900, 600)
  ].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)));
  const moved = (points) => points.map(([x, y]) => [x + dx, y + dy]);
  const ends = moved([
    [100, 100], [300, 100], [300, 200], [100, 200],
    [350, 250], [450, 350], [350, 350], [450, 250],
    [500, 100], [650, 100], [650, 180], [500, 180],
    [600, 400], [700, 450],
    [900, 500], [900, 600],
  ]);
  return { bytes: await doc.save(), ends, crossings: moved([[400, 300]]) };
}

// A4 mit Linien, die weit über das Blatt hinausreichen oder ganz daneben liegen:
// eine kurze Linie (100, 100)–(200, 100), eine sehr lange waagrechte auf y = 300,
// eine senkrechte (300, 250)–(300, 350), die sie bei (300, 300) kreuzt, und eine
// kurze weit unterhalb des Blatts.
export async function makeStrayLinesPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A4);
  const content = [
    '100 100 m 200 100 l S',
    '-50000 300 m 50000 300 l S',
    '300 250 m 300 350 l S',
    '0 -90000 m 10 -90000 l S',
  ].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)));
  return doc.save();
}

// A4 ohne /CropBox; vier Linien enden genau auf dem Blattrand. Liefert { bytes, ends }:
// die Enden auf dem Rand, unten, links, oben, rechts.
export async function makeEdgeLinesPdf() {
  const doc = await PDFDocument.create();
  const page = doc.addPage(A4);
  const content = ['100 0 m 100 300 l S', '0 400 m 200 400 l S', '300 842 m 300 600 l S', '595 500 m 400 500 l S'].join('\n');
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(content)));
  return { bytes: await doc.save(), ends: [[100, 0], [0, 400], [300, 842], [595, 500]] };
}

// Hochformat mit /Rotate 90 und verschobenem Ursprung. Der Rahmen und die vier
// Eckmarken zeigen, ob die Seite vollständig angezeigt wird.
export async function makeRotatedPdf() {
  const { doc, write } = await newDoc();
  const page = doc.addPage(A4);
  page.setMediaBox(10, 20, ...A4);
  page.setRotation(degrees(90));
  page.drawRectangle({ x: 20, y: 30, width: 575, height: 822, borderColor: rgb(0.8, 0, 0), borderWidth: 4 });
  // Gegen die Seitendrehung gedreht, damit der Text aufrecht erscheint.
  const upright = (text, x, y) => page.drawText(text, { x, y, size: 24, rotate: degrees(90) });
  write(page, ' ', 0, 0); // bindet Helvetica als Seitenschrift ein
  upright('oben links', 60, 50);
  upright('oben rechts', 60, 690);
  upright('unten links', 570, 50);
  upright('unten rechts', 570, 690);
  upright('Gedrehte Seite', 300, 340);
  return doc.save();
}

// Erste Seite A4 hoch, zweite mit /Rotate 90, also breiter als die erste.
export async function makeMixedPdf() {
  const doc = await PDFDocument.load(await makeTextPdf(2));
  doc.getPage(1).setRotation(degrees(90));
  return doc.save();
}

export async function makeTextPdf(pages = 3) {
  const { doc, write } = await newDoc();
  for (let n = 1; n <= pages; n += 1) {
    const page = doc.addPage(A4);
    for (let m = 1; m <= 3; m += 1) write(page, `Seite ${n} Zeile ${m}`, 72, 770 - (m - 1) * 18);
  }
  return doc.save();
}

// Zwei PDFs, die pdf.js anzeigt, die App aber nicht speichern könnte: pdf-lib
// liest das eine ohne den Kopf „%PDF-“ gar nicht, beim anderen sieht pdf.js wegen
// des falschen /Count nur eine der zwei Seiten.
export async function makeHeaderlessPdf() {
  const bytes = await makeTextPdf(2);
  bytes.set(new TextEncoder().encode('%XYZ-'));
  return bytes;
}

export async function makeMiscountedPdf() {
  const doc = await PDFDocument.load(await makeTextPdf(2));
  doc.catalog.Pages().set(PDFName.of('Count'), PDFNumber.of(1));
  return doc.save();
}

// Eine Textseite, deren /Rotate so in der Datei steht.
export async function makeTurnedPdf(rotate) {
  const doc = await PDFDocument.load(await makeTextPdf(1));
  doc.getPage(0).node.set(PDFName.of('Rotate'), doc.context.obj(rotate));
  return doc.save();
}

// Drei Textseiten mit Lesezeichen, benanntem Ziel und Verweisen: auf Seite 1
// einer direkt auf Seite 3, einer über den Namen „zwei“ auf Seite 2.
export async function makeLinkedPdf() {
  const doc = await PDFDocument.load(await makeTextPdf(3));
  const { context } = doc;
  const [first, second, third] = doc.getPages();
  const link = (y, extra) => first.node.addAnnot(context.register(context.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [72, y, 200, y + 20], Border: [0, 0, 0], ...extra,
  })));
  link(600, { Dest: [third.ref, 'Fit'] });
  link(560, { A: { S: 'GoTo', D: PDFString.of('zwei') } });
  doc.catalog.set(PDFName.of('Names'), context.obj({
    Dests: { Names: [PDFString.of('zwei'), context.obj([second.ref, 'Fit'])] },
  }));
  const outlines = context.nextRef();
  const item = context.register(context.obj({
    Title: PDFString.of('Kapitel zwei'), Parent: outlines, Dest: [second.ref, 'Fit'],
  }));
  context.assign(outlines, context.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  return doc.save();
}

// Rohe Bilddaten mit auffälligem Muster, damit man sie in jedem Strom wiederfindet.
export const pixels = (width, height, [r, g, b]) => (
  Uint8Array.from({ length: width * height * 3 }, (_, i) => [r, g, b][i % 3] ^ (i % 7)));

// Bilder der Fixture unten: [Breite, Höhe, Farbe]. „geheim“ gehört nur Seite 2.
export const RESOURCE_IMAGES = {
  direkt: [11, 13, [200, 40, 40]],
  form: [17, 19, [40, 160, 40]],
  ohne: [23, 29, [40, 40, 200]],
  muster: [5, 5, [180, 120, 20]],
  geheim: [37, 41, [120, 20, 160]],
};

// Zwei Seiten. Seite 1 zeigt ein Bild direkt (Name mit Leerzeichen), eines in
// einem Formular mit eigenen /Resources (dasselbe Verzeichnis wie die Seite),
// eines in einem Formular ohne /Resources, eines in einem Füllmuster und trägt
// eine Anmerkung mit demselben Verzeichnis. Seite 2 zeigt „Geheim“ und ein Bild.
// shared: beide Seiten teilen sich das Verzeichnis; inherited: es steht beim
// Seitenbaum.
export async function makeResourcePdf({ shared = true, inherited = false, undecodable = false } = {}) {
  const doc = await PDFDocument.create();
  const { context } = doc;
  const font = context.register(context.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica' }));
  const image = (name) => {
    const [width, height, color] = RESOURCE_IMAGES[name];
    return context.register(context.flateStream(pixels(width, height, color), {
      Type: 'XObject', Subtype: 'Image', Width: width, Height: height, ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
    }));
  };
  const draw = (name, x, y) => `q 100 0 0 100 ${x} ${y} cm /${name} Do Q`;
  const own = context.nextRef();
  const form = (ops, extra = {}) => context.register(context.flateStream(ops, {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 595, 842], ...extra,
  }));
  const pattern = context.register(context.flateStream('q 20 0 0 20 0 0 cm /Kachel Do Q', {
    Type: 'Pattern', PatternType: 1, PaintType: 1, TilingType: 1, BBox: [0, 0, 20, 20], XStep: 20, YStep: 20,
    Resources: { XObject: { Kachel: image('muster') } },
  }));
  const first = { 'Bild A': image('direkt'), Mit: form('/B Do', { Resources: own }), Ohne: form(draw('C', 300, 500)) };
  const B = image('form');
  const xobjects = {
    ...first,
    B,
    C: image('ohne'),
    Geheimbild: image('geheim'),
  };
  // „Mit“ zeichnet B in ein Einheitsquadrat, also erst gross ziehen.
  context.assign(xobjects.Mit, context.flateStream('q 100 0 0 100 150 500 cm /B Do Q', {
    Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 595, 842], Resources: own,
  }));
  // PDFName.of maskiert selbst: die Schlüssel daher ohne #.
  const directory = (names) => {
    const dict = context.obj({ Font: { F1: font }, Pattern: { P1: pattern }, XObject: {} });
    for (const name of names) dict.lookup(PDFName.of('XObject')).set(PDFName.of(name), xobjects[name]);
    return dict;
  };
  const all = Object.keys(xobjects);
  context.assign(own, directory(all));
  const pageResources = [own, shared || inherited ? own : context.register(directory(['Geheimbild']))];
  if (!shared && !inherited) context.assign(own, directory(all.filter((name) => name !== 'Geheimbild')));

  const ops = [
    `BT /F1 24 Tf 50 700 Td (Offen) Tj ET ${draw('Bild#20A', 50, 500)} /Mit Do /Ohne Do /Pattern cs /P1 scn 50 300 200 100 re f`,
    `BT /F1 24 Tf 50 700 Td (Geheim) Tj ET ${draw('Geheimbild', 50, 500)}`,
  ];
  for (const [i, content] of ops.entries()) {
    const page = doc.addPage(A4);
    const stream = context.flateStream(content);
    if (undecodable && i === 0) stream.dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    page.node.set(PDFName.of('Contents'), context.register(stream));
    page.node.set(PDFName.of('Resources'), pageResources[i]);
  }
  const [page] = doc.getPages();
  page.node.addAnnot(context.register(context.obj({
    Type: 'Annot', Subtype: 'Square', Rect: [400, 100, 500, 200], F: 4,
    AP: { N: form('1 0 0 rg 400 100 100 100 re f', { BBox: [400, 100, 500, 200], Resources: own }) },
  })));
  if (inherited) {
    doc.catalog.Pages().set(PDFName.of('Resources'), own);
    for (const other of doc.getPages()) other.node.delete(PDFName.of('Resources'));
  }
  return doc.save({ updateFieldAppearances: false });
}

// MD5 und RC4 braucht nur das geschützte Fixture (Standard-Handler, Stufe 2).
function md5(input) {
  const length = (((input.length + 8) >> 6) + 1) * 64;
  const data = new Uint8Array(length);
  data.set(input);
  data[input.length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(length - 8, input.length * 8, true);
  const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  const state = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let block = 0; block < length; block += 64) {
    let [a, b, c, d] = state;
    for (let i = 0; i < 64; i += 1) {
      const round = i >> 4;
      const f = [(b & c) | (~b & d), (d & b) | (~d & c), b ^ c ^ d, c ^ (b | ~d)][round];
      const g = [i, 5 * i + 1, 3 * i + 5, 7 * i][round] % 16;
      const k = Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32);
      const sum = (a + f + k + view.getUint32(block + g * 4, true)) | 0;
      const s = shifts[round * 4 + (i % 4)];
      [a, d, c] = [d, c, b];
      b = (b + ((sum << s) | (sum >>> (32 - s)))) | 0;
    }
    [a, b, c, d].forEach((value, i) => { state[i] = (state[i] + value) | 0; });
  }
  const out = new DataView(new ArrayBuffer(16));
  state.forEach((value, i) => out.setUint32(i * 4, value, true));
  return new Uint8Array(out.buffer);
}

function rc4(key, data) {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + s[i] + key[i % key.length]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
  }
  let i = 0;
  let j = 0;
  return data.map((byte) => {
    i = (i + 1) % 256;
    j = (j + s[i]) % 256;
    [s[i], s[j]] = [s[j], s[i]];
    return byte ^ s[(s[i] + s[j]) % 256];
  });
}

// Verschlüsselt mit leerem Benutzerpasswort (nur Besitzer-Passwort): lesbar
// ohne Nachfrage. Die Seite hat weder Ströme noch Texte, die zu verschlüsseln wären.
export async function makeOwnerProtectedPdf() {
  const padding = Uint8Array.from([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
    0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
  ]);
  const hex = (data) => [...data].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const pad = (text) => Uint8Array.from([...new TextEncoder().encode(text), ...padding].slice(0, 32));
  const id = new Uint8Array(16).fill(0x33);
  const owner = rc4(md5(pad('geheim')).slice(0, 5), pad(''));
  const permissions = [0xfc, 0xff, 0xff, 0xff]; // -4, niedrigstes Byte zuerst
  const key = md5(Uint8Array.from([...pad(''), ...owner, ...permissions, ...id])).slice(0, 5);
  const user = rc4(key, padding);

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>',
    `<< /Filter /Standard /V 1 /R 2 /P -4 /O <${hex(owner)}> /U <${hex(user)}> >>`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => {
    const at = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${hex(id)}> <${hex(id)}>] >>\n`;
  pdf += `startxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

// --- Fotos ---

const CORNER_COLORS = ['#ff0000', '#00c000', '#0000ff', '#ffd000'];

// Safari legt in selbst erzeugte Bilder eigene Angaben (EXIF, Photoshop, eXIf).
// Die Vorlagen sollen in jedem Browser ohne sie beginnen.
function bare(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [];
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    parts.push(bytes.subarray(0, 2));
    let at = 2;
    while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda) {
      const end = at + 2 + view.getUint16(at + 2);
      if (![0xe1, 0xed, 0xfe].includes(bytes[at + 1])) parts.push(bytes.subarray(at, end));
      at = end;
    }
    parts.push(bytes.subarray(at));
  } else if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    parts.push(bytes.subarray(0, 8));
    for (let at = 8; at + 12 <= bytes.length;) {
      const end = at + 12 + view.getUint32(at);
      const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
      if (!['eXIf', 'iTXt', 'tEXt', 'zTXt', 'tIME'].includes(type)) parts.push(bytes.subarray(at, end));
      at = end;
    }
  } else {
    return bytes;
  }
  return new Uint8Array(parts.flatMap((part) => [...part]));
}

// Foto mit den Ecken rot, grün, blau, gelb (oben links, oben rechts, unten
// links, unten rechts) und etwas Körnung, damit die Dateigrösse der Pixelzahl folgt.
// alpha: die Mitte bleibt durchsichtig, ohne Körnung.
export async function makePhoto(width, height, { type = 'image/jpeg', quality = 0.92, alpha = false, hue = 200 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!alpha) {
    const grain = document.createElement('canvas');
    grain.width = 256;
    grain.height = 256;
    const noise = grain.getContext('2d');
    for (let i = 0, seed = 7; i < 65536; i += 1) {
      seed = (seed * 16807) % 2147483647;
      noise.fillStyle = `hsl(${hue} 30% ${45 + (seed % 20)}%)`;
      noise.fillRect(i % 256, i >> 8, 1, 1);
    }
    ctx.fillStyle = ctx.createPattern(grain, 'repeat');
    ctx.fillRect(0, 0, width, height);
  }
  const [w, h] = [Math.round(width / 4), Math.round(height / 4)];
  CORNER_COLORS.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.fillRect(i % 2 ? width - w : 0, i < 2 ? 0 : height - h, w, h);
  });
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  canvas.width = 0;
  return bare(new Uint8Array(await blob.arrayBuffer()));
}

// Setzt einem JPEG ein EXIF-Segment mit dieser Ausrichtung voran, wie eine Kamera.
export function withExif(jpeg, orientation, { littleEndian = false } = {}) {
  const segment = new Uint8Array(36);
  const view = new DataView(segment.buffer);
  view.setUint16(0, 0xffe1);
  view.setUint16(2, 34);
  segment.set(new TextEncoder().encode('Exif'), 4);
  const tiff = 10;
  const u16 = (at, value) => view.setUint16(tiff + at, value, littleEndian);
  const u32 = (at, value) => view.setUint32(tiff + at, value, littleEndian);
  segment.set(new TextEncoder().encode(littleEndian ? 'II' : 'MM'), tiff);
  u16(2, 42);
  u32(4, 8);
  u16(8, 1); // ein Eintrag
  u16(10, 0x0112);
  u16(12, 3);
  u32(14, 1);
  u16(18, orientation);
  u32(22, 0);
  return new Uint8Array([...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)]);
}

const concat = (...parts) => new Uint8Array(parts.flatMap((part) => [...part]));
const ascii = (text) => Uint8Array.from(text, (char) => char.charCodeAt(0));

// Ein JPEG-Segment (Marker 0xffe1 usw.) mit diesem Inhalt.
export const jpegSegment = (marker, body) => (
  concat([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff], body));

// Fügt Bytes gleich nach dem Anfang eines JPEG ein.
export const afterStart = (jpeg, ...parts) => concat(jpeg.subarray(0, 2), ...parts, jpeg.subarray(2));

// Breite 47° 22' 33.44" als drei Brüche, wie sie im GPS-Teil des EXIF stehen.
export const GPS_BYTES = Uint8Array.from([0, 0, 0, 47, 0, 0, 0, 1, 0, 0, 0, 22, 0, 0, 0, 1, 0, 0, 13, 16, 0, 0, 0, 100]);

// EXIF-Segment mit Ausrichtung und Aufnahmeort.
export function gpsSegment(orientation) {
  const u16 = (value) => [value >> 8, value & 0xff];
  const u32 = (value) => [0, 0, ...u16(value)];
  const entry = (tag, type, count, value) => [...u16(tag), ...u16(type), ...u32(count), ...value];
  return jpegSegment(0xe1, concat(
    ascii('Exif\0\0MM'), u16(42), u32(8),
    u16(2), entry(0x0112, 3, 1, [...u16(orientation), 0, 0]), entry(0x8825, 4, 1, u32(38)), u32(0),
    u16(2), entry(1, 2, 2, ascii('N\0\0\0')), entry(2, 5, 3, u32(68)), u32(0),
    GPS_BYTES,
  ));
}

// Fügt einem PNG einen Chunk ein (Prüfsumme gerechnet), sonst gleich nach dem
// Kopf. content: Text oder Bytes.
export function withPngChunk(png, type, content, at = 33) {
  const data = typeof content === 'string' ? ascii(content) : content;
  const body = concat(ascii(type), data);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  const u32 = (value) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  return concat(png.subarray(0, at), u32(data.length), body, u32((crc ^ 0xffffffff) >>> 0), png.subarray(at));
}

// Ein PNG, das seine Ausrichtung im eXIf-Chunk trägt.
export const withPngExif = (png, orientation) => (
  withPngChunk(png, 'eXIf', withExif(Uint8Array.from([0xff, 0xd8]), orientation).subarray(12)));

// Macht aus einem PNG ein animiertes mit zwei gleichen Bildern.
export function animated(png) {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const u32 = (value) => [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
  const frame = (sequence) => Uint8Array.from([
    ...u32(sequence), ...png.subarray(16, 24), ...u32(0), ...u32(0), 0, 1, 0, 10, 0, 0]);
  const data = [];
  for (let at = 8; at < png.length; at += 12 + view.getUint32(at)) {
    if (png[at + 4] === 0x49 && png[at + 5] === 0x44) data.push(png.subarray(at + 8, at + 8 + view.getUint32(at)));
  }
  const tail = (bytes) => bytes.length - 12; // vor IEND
  let result = withPngChunk(png, 'fcTL', frame(0));
  result = withPngChunk(result, 'acTL', Uint8Array.from([...u32(2), ...u32(0)]));
  result = withPngChunk(result, 'fcTL', frame(1), tail(result));
  return withPngChunk(result, 'fdAT', concat(u32(2), ...data), tail(result));
}

// Kommen die gesuchten Bytes (oder der Text) in bytes vor?
export function includesBytes(bytes, wanted) {
  const needle = typeof wanted === 'string' ? ascii(wanted) : wanted;
  for (let at = bytes.indexOf(needle[0]); at >= 0; at = bytes.indexOf(needle[0], at + 1)) {
    if (needle.every((value, i) => bytes[at + i] === value)) return true;
  }
  return false;
}

// Für die Entwicklungsseite tests/view.html.
export const FIXTURES = {
  form: makeFormPdf, scan: makeScanPdf, plan: makeLargePlanPdf, rotated: makeRotatedPdf, text: makeTextPdf,
};
