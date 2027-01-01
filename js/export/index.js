// Schreibt den Zustand in ein PDF. Jeder Export beginnt frisch bei den
// Original-Bytes; diese werden nie verändert.
import { PDFDocument } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';

// Vorerst wird das Hauptdokument unverändert gespeichert; flatten wirkt erst,
// wenn es Elemente und Formularwerte zu schreiben gibt.
export async function exportPdf(state, { flatten = false } = {}) {
  const doc = await PDFDocument.load(state.docs.d1.bytes.slice(), { updateMetadata: false });
  return { bytes: await doc.save(), warnings: [] };
}
