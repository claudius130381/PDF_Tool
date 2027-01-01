import { test, assertEqual, assertThrows } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { openPdf } from '../js/viewer.js';
import { createState } from '../js/model.js';
import { makeTextPdf, makeOwnerProtectedPdf } from './fixtures.js';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

test('Export ohne Änderung bleibt lesbar', async () => { const src = await makeTextPdf(3);
  const { bytes, warnings } = await exportPdf(createState(src, 'a.pdf', 3));
  assertEqual((await openPdf(bytes)).pageCount, 3); assertEqual(warnings, []); });
test('Export verändert die Original-Bytes nicht', async () => { const src = await makeTextPdf(1); const copy = src.slice();
  await exportPdf(createState(src, 'a.pdf', 1)); assertEqual(Array.from(src), Array.from(copy)); });

// Nur Besitzer-Passwort: pdf.js öffnet es ohne Nachfrage, pdf-lib kann es
// aber nicht richtig speichern.
test('openPdf verweigert geschützte PDFs, die ohne Passwort lesbar wären', async () => {
  const bytes = await makeOwnerProtectedPdf();
  assertEqual((await PDFDocument.load(bytes.slice(), { ignoreEncryption: true })).isEncrypted, true);
  await assertThrows(() => openPdf(bytes), 'PROTECTED');
});
