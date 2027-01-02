// Die Schrift für alles Geschriebene: Helvetica, die jedes PDF-Programm selbst
// mitbringt (keine Schriftdatei in der Datei). Über die westeuropäischen Zeichen
// (WinAnsi) hinaus hat sie die Buchstaben Mittel- und Osteuropas (č, ł, ő …) und
// einige Rechenzeichen. Ein solches Zeichen bekommt im Dokument einen der freien
// Plätze der Kodierung (/Differences); sind alle vergeben, steht dafür „?“.
import { PDFFont, StandardFontEmbedder, StandardFonts } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';

// Zeichen -> Name der Glyphe in Helvetica.
const MORE = new Map(Object.entries({
  Ā: 'Amacron', ā: 'amacron', Ă: 'Abreve', ă: 'abreve', Ą: 'Aogonek', ą: 'aogonek',
  Ć: 'Cacute', ć: 'cacute', Č: 'Ccaron', č: 'ccaron',
  Ď: 'Dcaron', ď: 'dcaron', Đ: 'Dcroat', đ: 'dcroat',
  Ē: 'Emacron', ē: 'emacron', Ė: 'Edotaccent', ė: 'edotaccent', Ę: 'Eogonek', ę: 'eogonek', Ě: 'Ecaron', ě: 'ecaron',
  Ğ: 'Gbreve', ğ: 'gbreve', Ģ: 'Gcommaaccent', ģ: 'gcommaaccent',
  Ī: 'Imacron', ī: 'imacron', Į: 'Iogonek', į: 'iogonek', İ: 'Idotaccent', ı: 'dotlessi',
  Ķ: 'Kcommaaccent', ķ: 'kcommaaccent',
  Ĺ: 'Lacute', ĺ: 'lacute', Ļ: 'Lcommaaccent', ļ: 'lcommaaccent', Ľ: 'Lcaron', ľ: 'lcaron', Ł: 'Lslash', ł: 'lslash',
  Ń: 'Nacute', ń: 'nacute', Ņ: 'Ncommaaccent', ņ: 'ncommaaccent', Ň: 'Ncaron', ň: 'ncaron',
  Ō: 'Omacron', ō: 'omacron', Ő: 'Ohungarumlaut', ő: 'ohungarumlaut',
  Ŕ: 'Racute', ŕ: 'racute', Ŗ: 'Rcommaaccent', ŗ: 'rcommaaccent', Ř: 'Rcaron', ř: 'rcaron',
  Ś: 'Sacute', ś: 'sacute', Ş: 'Scedilla', ş: 'scedilla', Ș: 'Scommaaccent', ș: 'scommaaccent',
  Ť: 'Tcaron', ť: 'tcaron', Ţ: 'Tcommaaccent', ţ: 'tcommaaccent', Ț: 'Tcommaaccent', ț: 'tcommaaccent',
  Ū: 'Umacron', ū: 'umacron', Ů: 'Uring', ů: 'uring', Ű: 'Uhungarumlaut', ű: 'uhungarumlaut', Ų: 'Uogonek', ų: 'uogonek',
  Ź: 'Zacute', ź: 'zacute', Ż: 'Zdotaccent', ż: 'zdotaccent',
  '−': 'minus', '≤': 'lessequal', '≥': 'greaterequal', '≠': 'notequal', '∆': 'Delta', Δ: 'Delta',
  '√': 'radical', '∑': 'summation', '∂': 'partialdiff', '◊': 'lozenge', '⁄': 'fraction', ﬁ: 'fi', ﬂ: 'fl',
}).map(([char, name]) => [char.codePointAt(0), name]));

const winAnsi = StandardFontEmbedder.for(StandardFonts.Helvetica).encoding;

// Plätze, die WinAnsi nicht belegt; ohne Tabulator und Zeilenenden.
const taken = new Set(winAnsi.supportedCodePoints.map((codePoint) => winAnsi.encodeUnicodeCodePoint(codePoint).code));
const FREE = Array.from({ length: 255 }, (_, i) => i + 1).filter((code) => !taken.has(code) && ![9, 10, 13].includes(code));
export const MORE_PLACES = FREE.length;

// Kodierung wie die von pdf-lib. places: so viele weitere Zeichen haben Platz.
function wideEncoding(places) {
  const encoding = {
    name: 'WinAnsiMore',
    supportedCodePoints: [...winAnsi.supportedCodePoints, ...MORE.keys()],
    slots: new Map(), // Name der Glyphe -> Platz
    full: false, // musste ein Zeichen „?“ werden?
    canEncodeUnicodeCodePoint: (codePoint) => winAnsi.canEncodeUnicodeCodePoint(codePoint) || MORE.has(codePoint),
    encodeUnicodeCodePoint(codePoint) {
      const name = MORE.get(codePoint);
      if (!name || winAnsi.canEncodeUnicodeCodePoint(codePoint)) return winAnsi.encodeUnicodeCodePoint(codePoint);
      if (!encoding.slots.has(name)) {
        if (encoding.slots.size >= places) {
          encoding.full = true;
          return winAnsi.encodeUnicodeCodePoint(63);
        }
        encoding.slots.set(name, FREE[encoding.slots.size] ?? 0);
      }
      return { code: encoding.slots.get(name), name };
    },
  };
  return encoding;
}

function embedder(places) {
  const made = StandardFontEmbedder.for(StandardFonts.Helvetica);
  made.encoding = wideEncoding(places);
  return made;
}

// Zum Messen, ohne Dokument: auch am Bildschirm.
const measuring = embedder(Infinity);

// Lässt sich das Zeichen schreiben?
export const canWrite = (char) => measuring.encoding.canEncodeUnicodeCodePoint(char.codePointAt(0));

// Breite eines schreibbaren Zeichens bei Grösse 1.
export const widthOf = (char) => measuring.widthOfTextAtSize(char, 1);

const encodings = new WeakMap(); // PDFFont -> Kodierung

// Bettet die Schrift ein, wie doc.embedFont(StandardFonts.Helvetica).
export function embedHelvetica(doc, { places = MORE_PLACES } = {}) {
  const made = embedder(Math.min(places, MORE_PLACES));
  made.embedIntoContext = function embed(context, ref) {
    const differences = [...made.encoding.slots].flatMap(([name, code]) => [code, name]);
    const dict = context.obj({
      Type: 'Font',
      Subtype: 'Type1',
      BaseFont: this.fontName,
      Encoding: differences.length === 0 ? 'WinAnsiEncoding'
        : { Type: 'Encoding', BaseEncoding: 'WinAnsiEncoding', Differences: differences },
    });
    context.assign(ref, dict);
    return ref;
  };
  const font = PDFFont.of(doc.context.nextRef(), doc, made);
  doc.fonts.push(font);
  encodings.set(font, made.encoding);
  return font;
}

// Hatte ein Zeichen keinen Platz mehr und wurde „?“?
export const ranOut = (font) => Boolean(font && encodings.get(font).full);
