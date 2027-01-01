// Erzeugt die Test-PDFs mit pdf-lib. Alle Funktionen liefern Promise<Uint8Array>.
import {
  PDFDocument, PDFString, StandardFonts, rgb, degrees,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const A4 = [595, 842];
const A1_LANDSCAPE = [2384, 1684];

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
  return doc.save();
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
export async function makePlanPdf() {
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

export async function makeTextPdf(pages = 3) {
  const { doc, write } = await newDoc();
  for (let n = 1; n <= pages; n += 1) {
    const page = doc.addPage(A4);
    for (let m = 1; m <= 3; m += 1) write(page, `Seite ${n} Zeile ${m}`, 72, 770 - (m - 1) * 18);
  }
  return doc.save();
}

// Für die Entwicklungsseite tests/view.html.
export const FIXTURES = {
  form: makeFormPdf, scan: makeScanPdf, plan: makePlanPdf, rotated: makeRotatedPdf, text: makeTextPdf,
};
