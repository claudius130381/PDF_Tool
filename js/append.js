// Ein weiteres PDF hinter eine Seite hängen.
import { openPdf } from './viewer.js';
import { newId } from './model.js';
import { MSG } from './messages.js';
import { PDFDocument } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

// Was sich zwar anzeigen, aber nicht speichern liesse, wird gar nicht angehängt.
async function open(bytes) {
  const opened = await openPdf(bytes);
  try {
    const doc = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
    if (doc.getPageCount() !== opened.pageCount) throw new Error('Seitenzahl weicht ab');
  } catch (error) {
    opened.pdf.destroy();
    throw error;
  }
  return opened;
}

// addDocument(docId, opened) wie beim Foto-Werkzeug. Liefert { pageId } (die
// letzte neue Seite), { error } (Meldungstext) oder {} bei Abbruch.
export async function appendPdf(file, { store, afterPageId, addDocument, signal }) {
  let bytes;
  let opened;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    opened = await open(bytes);
  } catch (error) {
    console.warn(error);
    return { error: MSG[error.code] ?? MSG.NOT_PDF };
  }
  if (signal.aborted) {
    opened.pdf.destroy();
    return {};
  }
  const docId = newId('pdf');
  addDocument(docId, opened);
  const { pages } = store.get();
  const after = pages.some(({ id }) => id === afterPageId) ? afterPageId : pages.at(-1).id;
  store.dispatch({ type: 'appendDoc', docId, bytes, name: file.name, pageCount: opened.pageCount, afterPageId: after });
  return { pageId: store.get().pages.findLast((page) => page.docId === docId).id };
}
