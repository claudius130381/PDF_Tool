// Export: Sonderfälle, wie sie in fremden Formularen vorkommen.
import { test, assert, assertEqual } from './runner.js';
import { readFields } from '../js/forms.js';
import { exportPdf } from '../js/export/index.js';
import { openPdf } from '../js/viewer.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { PDFDocument, PDFName, PDFString } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeFormPdf, makeFormEdgePdf, makeBareFormPdf, makeTextPdf, makeRotatedFormPdf } from './fixtures.js';
import { annotsOf, textItemsOf, renderPage } from './pdf-reader.js';
import { fieldValue, formNames } from './pdf-fields.js';

const run = (src, formValues, options, pageCount = 2) => (
  exportPdf({ ...createState(src, 'a.pdf', pageCount), formValues }, options));

const fieldsOf = async (bytes) => {
  const opened = await openPdf(bytes);
  try {
    return await readFields(opened.pdf);
  } finally {
    await opened.pdf.destroy();
  }
};

test('readFields: PDF ohne Formular liefert nichts', async () => {
  assertEqual(await fieldsOf(await makeTextPdf(1)), []);
});

test('PDF ohne Formular bekommt keines, auch mit flatten', async () => {
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await run(await makeTextPdf(1), { Name: 'x' }, { flatten }, 1);
    const doc = await PDFDocument.load(bytes);
    assertEqual([doc.catalog.has(PDFName.of('AcroForm')), warnings], [false, []]);
  }
});

test('Schreibgeschützte Ankreuz-, Options- und Auswahlfelder bleiben', async () => {
  const src = await makeFormEdgePdf();
  const { bytes } = await run(src, { Gesperrt: false, Fest: 'Ja', Sprache: 'DE' });
  assertEqual(
    [await fieldValue(bytes, 'Gesperrt'), await fieldValue(bytes, 'Fest'), await fieldValue(bytes, 'Sprache')],
    [true, 'Nein', 'FR'],
  );
});

test('Ankreuzfeld mit zwei Widgets: beide an, dann beide aus', async () => {
  const src = await makeFormEdgePdf();
  const on = await run(src, { Doppelt: true });
  for (const page of [0, 1]) {
    const widget = (await annotsOf(on.bytes, page)).find((annot) => annot.fieldName === 'Doppelt');
    assertEqual(widget.fieldValue, widget.exportValue, `Seite ${page + 1}`);
  }
  const off = await run(on.bytes, { Doppelt: false });
  assertEqual(await fieldValue(off.bytes, 'Doppelt'), false);
});

test('Höchstlänge: zu langer Wert wird gekürzt statt abzubrechen', async () => {
  const { bytes } = await run(await makeFormEdgePdf(), { PLZ: '40000' });
  assertEqual(await fieldValue(bytes, 'PLZ'), '4000');
});

test('Auswahl: gespeichert wird der Wert, gezeigt die Bezeichnung', async () => {
  const src = await makeFormEdgePdf();
  const kanton = (await fieldsOf(src)).find((field) => field.name === 'Kanton');
  assertEqual([kanton.options, kanton.labels], [['BS', 'ZH', 'LD'], ['Basel-Stadt', 'Zürich', 'Łódź']]);
  const open = await run(src, { Kanton: 'ZH' });
  assertEqual([await fieldValue(open.bytes, 'Kanton'), open.warnings], ['ZH', []]);
  const flat = await run(src, { Kanton: 'ZH' }, { flatten: true });
  const strings = (await textItemsOf(flat.bytes, 0)).map((item) => item.str);
  assert(strings.includes('Zürich') && !strings.includes('ZH'), JSON.stringify(strings));
  // Bezeichnung ausserhalb von WinAnsi: Wert bleibt, Bild bekommt „?“.
  const foreign = await run(src, { Kanton: 'LD' });
  assertEqual([await fieldValue(foreign.bytes, 'Kanton'), foreign.warnings], ['LD', [MSG.CHAR_REPLACED]]);
});

test('Auswahl und Option, die es nicht gibt, werden übergangen; leer hebt auf', async () => {
  const src = await makeFormPdf();
  const filled = await run(src, { Land: 'DE', Anrede: 'Herr' });
  const same = await run(filled.bytes, { Land: 'FR', Anrede: 'Divers' });
  assertEqual([await fieldValue(same.bytes, 'Land'), await fieldValue(same.bytes, 'Anrede')], ['DE', 'Herr']);
  const empty = await run(filled.bytes, { Land: '', Anrede: '' });
  assertEqual([await fieldValue(empty.bytes, 'Land'), await fieldValue(empty.bytes, 'Anrede')], ['', '']);
});

test('Ausfüllen ändert unberührte Felder nicht', async () => {
  const { bytes } = await run(await makeFormEdgePdf(), { PLZ: '4000' });
  assertEqual([await fieldValue(bytes, 'Vorname'), await fieldValue(bytes, 'Gesperrt')], ['Anna', true]);
});

test('Widgets ohne Erscheinungsbild lassen sich speichern und einbetten', async () => {
  const src = await makeBareFormPdf();
  const open = await run(src, { Leer: true, NurAn: false }, {}, 1);
  assertEqual([await fieldValue(open.bytes, 'Leer'), await fieldValue(open.bytes, 'NurAn')], [true, false]);
  assertEqual(open.warnings, []);
  const flat = await run(src, {}, { flatten: true }, 1);
  assertEqual([await formNames(flat.bytes), (await annotsOf(flat.bytes, 0)).length], [[], 0]);
  const strings = (await textItemsOf(flat.bytes, 0)).map((item) => item.str);
  assert(strings.includes('????'), JSON.stringify(strings));
  assert(!strings.includes('geheim'), 'verstecktes Feld sichtbar geworden');
  assertEqual(flat.warnings, [MSG.CHAR_REPLACED]);
});

test('Eingebettete Werte und Häkchen stehen am Ort des Felds', async () => {
  const src = await makeFormPdf();
  const { bytes } = await run(src, { Einverstanden: true, Ort: 'Basel' }, { flatten: true });
  const first = await renderPage(bytes, 0);
  assert(first.ink([183, 493, 195, 505]) > 10, 'Häkchen fehlt');
  assert(first.ink([182, 562, 230, 578]) > 10, 'Ort auf Seite 1 fehlt');
  assert((await renderPage(bytes, 1)).ink([182, 762, 230, 778]) > 10, 'Ort auf Seite 2 fehlt');
});

test('Formularwerte und Elemente im selben Export', async () => {
  const src = await makeFormPdf();
  const element = { id: 'el-1', pageId: 'p1', type: 'text', x: 100, y: 200, w: 200, text: 'Gruss', size: 12, color: [0, 0, 0] };
  for (const flatten of [false, true]) {
    const state = { ...createState(src, 'a.pdf', 2), formValues: { Name: 'Müller' }, elements: [element] };
    const { bytes } = await exportPdf(state, { flatten });
    if (flatten) {
      const strings = (await textItemsOf(bytes, 0)).map((item) => item.str);
      assert(strings.includes('Gruss') && strings.includes('Müller'), JSON.stringify(strings));
    } else {
      assertEqual((await annotsOf(bytes, 0)).filter((annot) => annot.subtype === 'FreeText').length, 1);
      assertEqual(await fieldValue(bytes, 'Name'), 'Müller');
    }
  }
});

test('Gedrehtes Feld: eingebetteter Text steht aufrecht am Ort', async () => {
  const src = await makeRotatedFormPdf();
  const opened = await openPdf(src.slice());
  const rect = (await readFields(opened.pdf)).find((field) => field.name === 'Quer').rect;
  await opened.pdf.destroy();
  const { bytes } = await run(src, { Quer: 'Messingzug' }, { flatten: true }, 1);
  const box = (await renderPage(bytes, 0)).box(rect);
  assert(box && box.width > 2 * box.height, JSON.stringify(box));
});

const daOf = async (bytes, name) => (await PDFDocument.load(bytes.slice())).getForm().getField(name).acroField.getDefaultAppearance();

test('Schriftgrösse „automatisch“: höchstens 12 pt, bleibt automatisch', async () => {
  const src = await makeFormPdf();
  const { bytes } = await run(src, { Bemerkung: 'kurz', Name: 'Xaver' });
  const box = (await renderPage(bytes, 0)).box([182, 602, 518, 658]);
  assert(box && box.height < 14, JSON.stringify(box));
  assert(/ 0 Tf/.test(await daOf(bytes, 'Bemerkung')), await daOf(bytes, 'Bemerkung'));
  assert(/ 0 Tf/.test(await daOf(bytes, 'Name')), await daOf(bytes, 'Name'));
});

test('Feste Schriftgrösse aus dem Formular gilt, auch vom Formular geerbt', async () => {
  for (const inherited of [false, true]) {
    const doc = await PDFDocument.load(await makeFormPdf());
    const field = doc.getForm().getTextField('Name');
    if (inherited) {
      field.acroField.dict.delete(PDFName.of('DA'));
      doc.getForm().acroForm.dict.set(PDFName.of('DA'), PDFString.of('/Helv 7 Tf 0 g'));
    } else {
      field.acroField.setDefaultAppearance('/Helv 7 Tf 0 g');
    }
    const src = await doc.save({ updateFieldAppearances: false });
    const { bytes } = await run(src, { Name: 'HHHH' }, { flatten: true });
    const box = (await renderPage(bytes, 0, { scale: 4 })).box([182, 732, 300, 748]);
    assert(box && box.height > 4 && box.height < 6, `${inherited}: ${JSON.stringify(box)}`);
  }
});
