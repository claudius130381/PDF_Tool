// Export: Sonderfälle, wie sie in fremden Formularen vorkommen.
import { test, assert, assertEqual } from './runner.js';
import { readFields } from '../js/forms.js';
import { exportPdf } from '../js/export/index.js';
import { openPdf } from '../js/viewer.js';
import { createState, createStore } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { PDFDocument, PDFName, PDFString } from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import {
  makeFormPdf, makeFormEdgePdf, makeBareFormPdf, makeTextPdf, makeRotatedFormPdf,
  makeYesNoPdf, makeDanglingFieldPdf, makeOrphanWidgetPdf, makeNoRectPdf, makeUnreadableFormPdf,
  makeNoFieldListPdf,
} from './fixtures.js';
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
  // Bezeichnung ausserhalb von WinAnsi: die Schrift hat auch diese Zeichen.
  const foreign = await run(src, { Kanton: 'LD' }, { flatten: true });
  assertEqual(foreign.warnings, []);
  assert((await textItemsOf(foreign.bytes, 0)).some((item) => item.str === 'Łódź'), 'Łódź fehlt');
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

// /V des Felds und /AS seiner Widgets.
async function states(bytes, name) {
  const { acroField } = (await PDFDocument.load(bytes.slice())).getForm().getField(name);
  return [acroField.getValue().decodeText(), ...acroField.getWidgets().map((w) => w.getAppearanceState().decodeText())];
}

test('Ja/Nein-Kästchen: gespeichert wird die gewählte Antwort', async () => {
  const src = await makeYesNoPdf();
  const fields = await fieldsOf(src);
  assertEqual(fields.map((field) => [field.exportValue, field.value]), [['Ja', ''], ['Nein', ''], ['weiblich', ''], ['männlich', '']]);
  const no = await run(src, { Antwort: 'Nein', Anrede: 'männlich' }, {}, 1);
  assertEqual([await states(no.bytes, 'Antwort'), no.warnings], [['Nein', 'Off', 'Nein'], []]);
  assertEqual(await states(no.bytes, 'Anrede'), ['männlich', 'Off', 'männlich']);
  assertEqual((await fieldsOf(no.bytes)).map((field) => field.value), ['Nein', 'Nein', 'männlich', 'männlich']);
  const yes = await run(no.bytes, { Antwort: 'Ja' }, {}, 1);
  assertEqual(await states(yes.bytes, 'Antwort'), ['Ja', 'Ja', 'Off']);
  const none = await run(no.bytes, { Antwort: '' }, {}, 1);
  assertEqual(await states(none.bytes, 'Antwort'), ['Off', 'Off', 'Off']);
  const flat = await run(src, { Antwort: 'Nein' }, { flatten: true }, 1);
  assertEqual([await formNames(flat.bytes), flat.warnings], [[], []]);
  const view = await renderPage(flat.bytes, 0);
  assertEqual([view.ink([183, 733, 195, 745]) > 0, view.ink([263, 733, 275, 745]) > 0], [false, true]);
});

const note = { id: 'el-1', pageId: 'p1', type: 'text', x: 100, y: 200, w: 200, text: 'Gruss', size: 12, color: [0, 0, 0] };
const withNote = (src, formValues, flatten) => (
  exportPdf({ ...createState(src, 'a.pdf', 2), formValues, elements: [note] }, { flatten }));
const hasNote = async (bytes, flatten) => (flatten
  ? (await textItemsOf(bytes, 0)).some((item) => item.str === 'Gruss')
  : (await annotsOf(bytes, 0)).some((annot) => annot.subtype === 'FreeText'));
const valueOn = async (bytes, name) => (await annotsOf(bytes, 0)).find((annot) => annot.fieldName === name)?.fieldValue;
const lost = (name) => `${MSG.FIELD_NOT_SAVED}„${name}“`;

test('Verweise ins Leere in /Fields und /Kids: alles wird gespeichert', async () => {
  const src = await makeDanglingFieldPdf();
  const radios = (await fieldsOf(src)).filter((field) => field.name === 'Anrede');
  assertEqual(radios.map((field) => field.exportValue), ['Herr', 'Frau']);
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await withNote(src, { Name: 'Müller', Ort: 'Basel', Anrede: 'Frau' }, flatten);
    assertEqual([warnings, await hasNote(bytes, flatten)], [[], true], `flatten ${flatten}`);
    if (flatten) {
      const strings = (await textItemsOf(bytes, 0)).map((item) => item.str);
      assert(strings.includes('Müller') && strings.includes('Basel'), JSON.stringify(strings));
      assertEqual((await annotsOf(bytes, 0)).length, 0);
    } else {
      assertEqual([await valueOn(bytes, 'Name'), await valueOn(bytes, 'Ort')], ['Müller', 'Basel']);
    }
  }
});

test('Widget auf keiner Seite: Einbetten gelingt, verlorener Wert wird gemeldet', async () => {
  const src = await makeOrphanWidgetPdf();
  const open = await withNote(src, { Name: 'Müller', Ort: 'Basel' }, false);
  assertEqual([await valueOn(open.bytes, 'Name'), open.warnings], ['Müller', []]);
  const { bytes, warnings } = await withNote(src, { Name: 'Müller', Ort: 'Basel', Verwaist: 'weg' }, true);
  const strings = (await textItemsOf(bytes, 0)).map((item) => item.str);
  assert(['Müller', 'Basel', 'Gruss'].every((text) => strings.includes(text)) && !strings.includes('weg'), JSON.stringify(strings));
  assertEqual([await formNames(bytes), warnings], [[], [lost('Verwaist')]]);
});

test('Ein kaputtes Feld hält die anderen nicht auf und wird genannt', async () => {
  const src = await makeNoRectPdf();
  const open = await withNote(src, { Name: 'Müller', Datum: 'heute' }, false);
  assertEqual([await fieldValue(open.bytes, 'Datum'), await hasNote(open.bytes, false)], ['heute', true]);
  assertEqual(open.warnings, [lost('Name')]);
  const flat = await withNote(src, { Name: 'Müller', Datum: 'heute' }, true);
  assertEqual(await hasNote(flat.bytes, true), true);
  assertEqual(flat.warnings, [lost('Name'), MSG.NOT_FLATTENED]);
  assert((await textItemsOf(flat.bytes, 0)).length > 0, 'Seite leer');
});

test('Einbetten: ein kaputtes Feld, das niemand ausgefüllt hat, wird nicht als verloren gemeldet', async () => {
  const doc = await PDFDocument.load(await makeNoRectPdf());
  const [widget] = doc.getForm().getTextField('Name').acroField.getWidgets();
  widget.dict.delete(PDFName.of('AP')); // müsste gezeichnet werden, was ohne /Rect nicht geht
  const src = await doc.save({ updateFieldAppearances: false });
  assertEqual((await withNote(src, { Datum: 'heute' }, true)).warnings, [MSG.NOT_FLATTENED]);
  assertEqual((await withNote(src, { Name: 'Müller' }, true)).warnings, [lost('Name'), MSG.NOT_FLATTENED]);
});

// Ein Textfeld mit leerem Bild, das neu zu zeichnen wäre (/NeedAppearances). Das
// scheitert an /MaxLen oder an einem /DA, das kein Text ist; einbetten lässt es sich trotzdem.
async function undrawable({ value, max, parent, da = PDFString.of('/Helv 12 Tf 0 g') }) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const { context } = doc;
  const { acroForm } = doc.getForm();
  const group = parent && context.register(context.obj({ T: PDFString.of('Gruppe'), V: PDFString.of(parent) }));
  const field = context.register(context.obj({
    Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('Feld'), Rect: [100, 700, 300, 720], F: 4, P: page.ref,
    DA: da, ...(max && { MaxLen: max }),
    AP: { N: context.register(context.formXObject([], { BBox: context.obj([0, 0, 200, 20]) })) },
    ...(value !== undefined && { V: PDFString.of(value) }), ...(group && { Parent: group }),
  }));
  if (group) context.lookup(group).set(PDFName.of('Kids'), context.obj([field]));
  page.node.addAnnot(field);
  acroForm.addField(group ?? field);
  acroForm.dict.set(PDFName.of('NeedAppearances'), context.obj(true));
  return doc.save({ updateFieldAppearances: false });
}

for (const [what, options, expected] of [
  ['Wert in der Datei, länger als /MaxLen', { value: 'zu lang', max: 3 }, [lost('Feld')]],
  ['Wert vom Elternfeld geerbt', { parent: 'geerbt', max: 3 }, [lost('Gruppe.Feld')]],
  ['Wert in der Datei, kaputtes /DA', { value: 'da', da: 12 }, [lost('Feld')]],
  ['leerer Wert, kaputtes /DA', { value: '', da: 12 }, []],
  ['kein Wert, kaputtes /DA', { da: 12 }, []],
]) {
  test(`Nicht ausgefülltes Feld, nicht zu zeichnen, ${what}: ${expected.length} Meldung(en)`, async () => {
    const src = await undrawable(options);
    const flat = await exportPdf(createState(src, 'a.pdf', 1), { flatten: true });
    assertEqual([flat.warnings, await formNames(flat.bytes)], [expected, []]);
    // Angehängt wird immer eingebettet.
    const store = createStore(createState(await makeFormPdf(), 'a.pdf', 2));
    store.dispatch({ type: 'appendDoc', docId: 'x1', bytes: src, name: 'b.pdf', pageCount: 1, afterPageId: 'p2' });
    assertEqual((await exportPdf(store.get())).warnings, expected);
  });
}

test('Unlesbares Formular: der Rest wird gespeichert, mit Meldung', async () => {
  const src = await makeUnreadableFormPdf();
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await withNote(src, { Name: 'Müller' }, flatten);
    assertEqual([warnings, await hasNote(bytes, flatten)], [[MSG.FORM_NOT_SAVED], true]);
  }
});

test('Ohne Feldliste: der ausgefüllte Name wird genannt, der Rest gespeichert', async () => {
  const src = await makeNoFieldListPdf();
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await withNote(src, { Name: 'Müller' }, flatten);
    assertEqual([warnings, await hasNote(bytes, flatten)], [[lost('Name')], true]);
  }
});

test('Wert, den das Feld nicht annimmt, wird gemeldet', async () => {
  const { warnings } = await run(await makeFormPdf(), { Land: 'FR', Anrede: 'Divers', Einverstanden: 'ja' });
  assertEqual(warnings, [lost('Land'), lost('Anrede'), lost('Einverstanden')]);
});
