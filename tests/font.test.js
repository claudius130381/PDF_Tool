// Die Schrift mit den Zeichen Mittel- und Osteuropas (js/export/font.js).
import { test, assert, assertEqual } from './runner.js';
import { embedHelvetica, canWrite, widthOf, ranOut, MORE_PLACES } from '../js/export/font.js';
import { exportPdf } from '../js/export/index.js';
import { createState } from '../js/model.js';
import { MSG } from '../js/messages.js';
import { makeTextPdf, makeFormPdf } from './fixtures.js';
import { annotsOf, textItemsOf } from './pdf-reader.js';
import { fieldValue } from './pdf-fields.js';
import { PDFDocument, PDFName, PDFDict } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

// Unabhängig von der Tabelle der App aufgeschrieben.
const range = (from, to = from) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
const LETTERS = [
  ...range(0x100, 0x107), ...range(0x10c, 0x113), ...range(0x116, 0x11b), ...range(0x11e, 0x11f), ...range(0x122, 0x123),
  ...range(0x12a, 0x12b), ...range(0x12e, 0x131), ...range(0x136, 0x137), ...range(0x139, 0x13e), ...range(0x141, 0x148), ...range(0x14c, 0x14d),
  ...range(0x150, 0x151), ...range(0x154, 0x15b), ...range(0x15e, 0x15f), ...range(0x162, 0x165), ...range(0x16a, 0x16b), ...range(0x16e, 0x173),
  ...range(0x179, 0x17c), ...range(0x218, 0x219),
].join('');
const SIGNS = '−≤≥≠∆√∑∂◊';
const text = (value, fields) => ({ id: 'el-1', pageId: 'p1', type: 'text', x: 60, y: 700, w: 480, text: value, size: 12, color: [0, 0, 0], ...fields });
const exported = async (elements, options) => exportPdf({ ...createState(await makeTextPdf(1), 'a.pdf', 1), elements }, options);
const drawn = async (bytes) => (await textItemsOf(bytes, 0)).map((item) => item.str).join('|');

test('Schrift: mehr als WinAnsi lässt sich schreiben und hat eine Breite', () => {
  for (const char of `${LETTERS}${SIGNS}ΔȚțﬁﬂ⁄äÉ€`) {
    assert(canWrite(char), `${char} nicht schreibbar`);
    assert(widthOf(char) > 0.15 && widthOf(char) < 1.1, `${char}: Breite ${widthOf(char)}`);
  }
  for (const char of '✓😀Пשּׁ') assert(!canWrite(char), `${char} schreibbar`);
  assertEqual([widthOf('č'), widthOf('ł'), widthOf('ő'), widthOf('€')], [0.5, 0.222, 0.556, 0.556]);
  assert(MORE_PLACES >= 30, `nur ${MORE_PLACES} Plätze`);
});

test('Schrift: jedes Zeichen kommt aus der Datei so zurück, wie es geschrieben wurde', async () => {
  // Je Dokument nur so viele verschiedene, wie Platz haben.
  const all = Array.from(`${LETTERS}${SIGNS}`);
  for (let first = 0; first < all.length; first += 24) {
    const part = all.slice(first, first + 24).join('');
    const { bytes, warnings } = await exported([text(`a${part}z`)], { flatten: true });
    assertEqual(warnings, []);
    assert((await drawn(bytes)).includes(`a${part}z`), `${part} wurde ${await drawn(bytes)}`);
  }
});

test('Schrift: ohne weitere Zeichen bleibt es bei WinAnsi, sonst stehen sie in /Differences', async () => {
  // Die Vorlage bringt selbst eine Helvetica mit.
  const encodingsOf = async (value) => {
    const doc = await PDFDocument.load((await exported([text(value)], { flatten: true })).bytes);
    return doc.context.enumerateIndirectObjects().map(([, object]) => object)
      .filter((object) => object instanceof PDFDict && object.get(PDFName.of('BaseFont')) === PDFName.of('Helvetica'))
      .map((font) => font.lookup(PDFName.of('Encoding')));
  };
  assertEqual(await encodingsOf('Grüsse 50 €'), [PDFName.of('WinAnsiEncoding'), PDFName.of('WinAnsiEncoding')]);
  const [wide, ...rest] = (await encodingsOf('Łódź, Łódź')).filter((encoding) => encoding instanceof PDFDict);
  assertEqual(rest.length, 0);
  assertEqual(wide.get(PDFName.of('BaseEncoding')), PDFName.of('WinAnsiEncoding'));
  const differences = wide.lookup(PDFName.of('Differences')).asArray().map((item) => item.toString());
  assertEqual(differences.filter((item) => item.startsWith('/')), ['/Lslash', '/zacute']);
  const codes = differences.filter((item) => !item.startsWith('/')).map(Number);
  assert(codes.every((code) => code > 0 && code < 256 && ![9, 10, 13, 32].includes(code)) && new Set(codes).size === 2, `${codes}`);
});

test('Schrift: sind alle Plätze vergeben, wird „?“ geschrieben und gemeldet', async () => {
  const doc = await PDFDocument.create();
  const font = embedHelvetica(doc, { places: 2 });
  const hex = (value) => font.encodeText(value).toString();
  assertEqual([hex('čł'), ranOut(font)], [hex('čł'), false]);
  assertEqual([hex('ő'), hex('čőł'), ranOut(font)], [hex('?'), hex('č?ł'), true]);
  assertEqual(ranOut(undefined), false);

  const many = Array.from(LETTERS).slice(0, MORE_PLACES + 1).join('');
  const full = await exported([text(many)], { flatten: true });
  assertEqual(full.warnings, [MSG.CHAR_REPLACED]);
  assert((await drawn(full.bytes)).includes(`${many.slice(0, -1)}?`), await drawn(full.bytes));
  assertEqual((await exported([text(many.slice(0, -1))])).warnings, []);
});

test('Schrift: freier Text und Formularfeld mit č, ł, ő', async () => {
  const name = 'Čapek Łukasz Őri';
  const free = await exported([text(name)]);
  assertEqual([free.warnings, (await annotsOf(free.bytes, 0))[0].contentsObj.str], [[], name]);
  const form = { ...createState(await makeFormPdf(), 'a.pdf', 2), formValues: { Name: name } };
  const open = await exportPdf(form);
  assertEqual([await fieldValue(open.bytes, 'Name'), open.warnings], [name, []]);
  const flat = await exportPdf(form, { flatten: true });
  assertEqual(flat.warnings, []);
  assert((await drawn(flat.bytes)).includes(name), await drawn(flat.bytes));
});
