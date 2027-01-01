// Den Inhalt einer Seite lesen.
import { decodePDFRawStream, PDFArray, PDFName, PDFRawStream } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';

// Der entpackte Inhalt; wirft, wenn er sich nicht sicher lesen lässt.
export function decoded(stream) {
  if (!(stream instanceof PDFRawStream)) return stream.getUnencodedContents();
  // pdf-lib beachtet /DecodeParms nicht: das Ergebnis wäre falsch.
  if (stream.dict.lookup(PDFName.of('DecodeParms')) !== undefined) throw new Error('DecodeParms');
  return decodePDFRawStream(stream).decode();
}

// Die Ströme der Seite, in ihrer Reihenfolge.
export function contentsOf(node) {
  const contents = node.Contents();
  if (contents instanceof PDFArray) return contents.asArray().map((_, i) => contents.lookup(i));
  return contents ? [contents] : [];
}
