import { test, assertEqual, assertThrows } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { openPdf } from '../js/viewer.js';
import { createState, createStore } from '../js/model.js';
import { makeTextPdf, makeOwnerProtectedPdf } from './fixtures.js';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

test('Export ohne Änderung bleibt lesbar', async () => { const src = await makeTextPdf(3);
  const { bytes, warnings } = await exportPdf(createState(src, 'a.pdf', 3));
  assertEqual((await openPdf(bytes)).pageCount, 3); assertEqual(warnings, []); });
test('Export kopiert die Dokumente nicht und verändert auch angehängte nicht', async () => {
  const [src, more] = [await makeTextPdf(2), await makeTextPdf(1)];
  const before = [src, more].map((bytes) => bytes.slice());
  const store = createStore(createState(src, 'a.pdf', 2));
  store.dispatch({ type: 'appendDoc', docId: 'pdf-x', bytes: more, name: 'b.pdf', pageCount: 1, afterPageId: 'p1' });
  const { slice } = Uint8Array.prototype;
  let copies = 0;
  Uint8Array.prototype.slice = function count(...range) {
    const result = slice.apply(this, range);
    if ((this === src || this === more) && result.length === this.length) copies += 1;
    return result;
  };
  try {
    await exportPdf(store.get(), { flatten: true });
  } finally {
    Uint8Array.prototype.slice = slice;
  }
  assertEqual(copies, 0);
  assertEqual([src, more].map((bytes, i) => bytes.length === before[i].length && bytes.every((b, j) => b === before[i][j])), [true, true]);
});
test('Export verändert die Original-Bytes nicht', async () => { const src = await makeTextPdf(1); const copy = src.slice();
  await exportPdf(createState(src, 'a.pdf', 1)); assertEqual(Array.from(src), Array.from(copy)); });

// Nur Besitzer-Passwort: pdf.js öffnet es ohne Nachfrage, pdf-lib kann es
// aber nicht richtig speichern.
test('openPdf verweigert geschützte PDFs, die ohne Passwort lesbar wären', async () => {
  const bytes = await makeOwnerProtectedPdf();
  assertEqual((await PDFDocument.load(bytes.slice(), { ignoreEncryption: true })).isEncrypted, true);
  await assertThrows(() => openPdf(bytes), 'PROTECTED');
});
