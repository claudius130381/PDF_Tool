// Formularfelder lesen und beim Export schreiben (die Fälle aus dem Auftrag).
import { test, assert, assertEqual, assertClose } from './runner.js';
import { readFields } from '../js/forms.js';
import { exportPdf } from '../js/export/index.js';
import { openPdf } from '../js/viewer.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { makeFormPdf, makeOddFieldPdf } from './fixtures.js';
import { annotsOf, textItemsOf } from './pdf-reader.js';
import { fieldValue, formNames } from './pdf-fields.js';

async function exported(formValues, options) {
  const src = await makeFormPdf();
  return exportPdf({ ...createState(src, 'a.pdf', 2), formValues }, options);
}

test('readFields: ein Eintrag je Widget mit Art, Schutz und Optionen', async () => {
  const opened = await openPdf(await makeFormPdf());
  try {
    const fields = await readFields(opened.pdf);
    assertEqual(fields.map((field) => field.name).sort(), [
      'Anrede', 'Anrede', 'Bemerkung', 'Datum', 'Einverstanden', 'Land', 'Name', 'Nummer', 'Ort', 'Ort', 'Unterschrift',
    ]);
    const one = (name) => fields.find((field) => field.name === name);
    assertEqual([one('Nummer').readOnly, one('Name').readOnly], [true, false]);
    assertEqual([one('Bemerkung').multiline, one('Name').multiline], [true, false]);
    assertEqual(one('Land').options, ['CH', 'DE', 'AT']);
    assertEqual(fields.map((field) => field.kind).sort(), [
      'checkbox', 'choice', 'radio', 'radio', 'signature', 'text', 'text', 'text', 'text', 'text', 'text',
    ]);
    assertEqual(fields.filter((field) => field.name === 'Anrede').map((field) => field.exportValue), ['Herr', 'Frau']);
    assertEqual([one('Nummer').value, one('Einverstanden').value, one('Anrede').value, one('Name').value], ['4711', false, '', '']);
    assertEqual(fields.filter((field) => field.name === 'Ort').map((field) => field.pageIndex), [0, 1]);
    assertClose(one('Name').rect, [180, 730, 420, 750], 1.5); // pdf-lib rechnet den Rand dazu
  } finally {
    await opened.pdf.destroy();
  }
});

test('Ein kaputtes Feld: die Zuordnung der anderen bleibt', async () => {
  const opened = await openPdf(await makeOddFieldPdf());
  try {
    const fields = await readFields(opened.pdf);
    assertEqual(fields.filter((field) => field.name === 'Anrede').map((field) => field.exportValue),
      ['Sehr geehrter Herr', 'Sehr geehrte Frau']);
  } finally {
    await opened.pdf.destroy();
  }
});

test('Export schreibt alle Feldarten, beide Ort-Widgets zeigen den Wert', async () => {
  const values = { Name: 'Müller', Einverstanden: true, Anrede: 'Frau', Land: 'DE', Ort: 'Basel' };
  const { bytes, warnings } = await exported(values);
  for (const [name, value] of Object.entries(values)) assertEqual(await fieldValue(bytes, name), value, name);
  for (const page of [0, 1]) {
    const ort = (await annotsOf(bytes, page)).find((annot) => annot.fieldName === 'Ort');
    assertEqual([ort.fieldValue, ort.hasAppearance], ['Basel', true], `Seite ${page + 1}`);
  }
  assertEqual(warnings, []);
});

test('Schreibgeschütztes Feld bleibt unverändert', async () => {
  const { bytes } = await exported({ Nummer: '9' });
  assertEqual(await fieldValue(bytes, 'Nummer'), '4711');
});

test('Fremdes Zeichen im Feld: kein Abbruch, Fragezeichen, eine Warnung', async () => {
  const { bytes, warnings } = await exported({ Name: 'A ✓', Bemerkung: '✓\nzwei 😀' });
  assertEqual([await fieldValue(bytes, 'Name'), await fieldValue(bytes, 'Bemerkung')], ['A ?', '?\nzwei ?']);
  assertEqual(warnings, [MSG.CHAR_REPLACED]);
});

test('Ohne flatten bleibt das Formular, mit flatten steht der Wert im Seiteninhalt', async () => {
  const open = await exported({ Name: 'Müller' });
  assert((await formNames(open.bytes)).includes('Name'), 'Feld fehlt');
  const flat = await exported({ Name: 'Müller' }, { flatten: true });
  assertEqual(await formNames(flat.bytes), []);
  assertEqual([(await annotsOf(flat.bytes, 0)).length, (await annotsOf(flat.bytes, 1)).length], [0, 0]);
  const strings = (await textItemsOf(flat.bytes, 0)).map((item) => item.str);
  assert(strings.includes('Müller') && strings.includes('4711'), JSON.stringify(strings));
});

test('Unbekannter Feldname wird übergangen', async () => {
  const { bytes, warnings } = await exported({ 'Gibt es nicht': 'x', Name: 'ok' });
  assertEqual([await fieldValue(bytes, 'Name'), warnings], ['ok', []]);
});
