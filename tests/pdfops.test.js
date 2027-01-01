import { test, assert, assertEqual, assertClose } from './runner.js';
import { toWinAnsi, layoutText, upright } from '../js/export/pdfops.js';
import { todayString } from '../js/tools/text.js';
import { PDFDocument, StandardFonts } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

test('WinAnsi', () => { assertEqual(toWinAnsi('Grösse äöü €'), { text: 'Grösse äöü €', replaced: false });
  assertEqual(toWinAnsi('ok ✓ 😀 Привет'), { text: 'ok ? ? ??????', replaced: true }); });
test('Heute', () => { assertEqual(todayString(new Date(2027, 0, 1)), '01.01.2027'); assertEqual(todayString(new Date(2027, 10, 23)), '23.11.2027'); });

test('WinAnsi: Zeilenumbrüche bleiben, zerlegte Umlaute werden zusammengesetzt', () => {
  assertEqual(toWinAnsi('a\nb\r\nc'), { text: 'a\nb\r\nc', replaced: false });
  assertEqual(toWinAnsi('u\u0308'), { text: 'ü', replaced: false });
  assertEqual(toWinAnsi(''), { text: '', replaced: false });
});

test('WinAnsi: was übrig bleibt, kann die Schrift immer schreiben', async () => {
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  for (let code = 0; code < 0x3000; code += 1) {
    const { text } = toWinAnsi(String.fromCodePoint(code));
    if (text !== '\n' && text !== '\r') font.encodeText(text); // wirft bei fremden Zeichen
  }
  for (const char of '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ«»°½ÿ') assertEqual(toWinAnsi(char).replaced, false, char);
});

const lines = (text, size, w) => layoutText(text, size, w).map((line) => line.text);

test('Umbruch: an Wortgrenzen, Zeilenumbrüche und Leerzeilen bleiben', () => {
  assertEqual(lines('Hallo\nWelt', 12, 200), ['Hallo', 'Welt']);
  assertEqual(lines('a\n\nb\r\nc', 12, 200), ['a', '', 'b', 'c']);
  assertEqual(lines('eins zwei drei', 10, 50), ['eins zwei', 'drei']);
  assertEqual(lines('  eingerückt', 10, 200), ['  eingerückt']);
  assertEqual(lines('', 12, 200), ['']);
});

test('Umbruch: überlange Wörter werden geteilt, nichts ist breiter als w', () => {
  const text = 'Donaudampfschifffahrtsgesellschaft AG 😀😀😀😀😀😀';
  const result = layoutText(text, 12, 60);
  assertEqual(result.map((line) => line.text).join('').replaceAll(' ', ''), text.replaceAll(' ', ''));
  for (const line of result) assert(line.width <= 60.01, `${line.text}: ${line.width}`);
  // Schmaler als ein Zeichen: je Zeile ein Zeichen, keine Endlosschleife.
  assertEqual(lines('MM', 12, 1), ['M', 'M']);
});

test('Breite ohne Unterschneidung, wie sie das PDF zeichnet', async () => {
  const font = await (await PDFDocument.create()).embedFont(StandardFonts.Helvetica);
  const [line] = layoutText('AVAV', 100, 1000);
  assertClose(line.width, font.widthOfTextAtSize('A', 100) * 2 + font.widthOfTextAtSize('V', 100) * 2);
});

test('upright: rechts und unten am Bildschirm je Seitendrehung', () => {
  const ends = (rotation) => [[10, 0], [0, 10]].flatMap(([u, v]) => upright([100, 700], rotation).point(u, v));
  assertClose(ends(0), [110, 700, 100, 690]);
  assertClose(ends(90), [100, 710, 110, 700]);
  assertClose(ends(180), [90, 700, 100, 710]);
  assertClose(ends(270), [100, 690, 90, 700]);
});
