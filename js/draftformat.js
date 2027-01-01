// Wie der Zwischenstand abgelegt ist (rein): ein kleiner Eintrag mit allem, was
// sich beim Arbeiten ändert, und die grossen Bytes (PDFs, Fotos) je für sich
// unter eigenem Schlüssel. So schreibt ein Tastendruck keine 50 MB neu.
import { newId } from './model.js';
import { withOnlyOrientation } from './exif.js';

export const SCHEMA = 1; // erhöhen, wenn ältere Stände nicht mehr lesbar sind

// Dieselben Bytes behalten ihren Schlüssel, auch nach dem Laden.
const blobKeys = new WeakMap(); // Uint8Array -> Schlüssel

function keyOf(bytes) {
  if (!blobKeys.has(bytes)) blobKeys.set(bytes, newId('blob'));
  return blobKeys.get(bytes);
}

export const damaged = (cause) => (
  Object.assign(new Error('DRAFT_DAMAGED: Zwischenstand nicht lesbar', { cause }), { code: 'DRAFT_DAMAGED' }));

// Fotos kommen ohne Aufnahmeort und andere Metadaten in den Speicher.
function photoBytes({ bytes, orientation }) {
  const clean = withOnlyOrientation(bytes, orientation);
  if (!clean) throw new Error('Metadaten des Fotos lassen sich nicht entfernen');
  return clean;
}

// Liefert { record, blobs: Map Schlüssel -> () => Uint8Array }. Was nichts mehr
// zeigt, bleibt weg: Bilder ohne Element, Dokumente ohne Seite. Das
// Hauptdokument bleibt immer, jeder Export beginnt bei ihm.
export function packDraft(state) {
  const { pages, elements, formValues } = state;
  const blobs = new Map();
  const docs = {};
  const images = {};
  for (const [docId, { bytes, ...rest }] of Object.entries(state.docs)) {
    if (docId !== 'd1' && !pages.some((page) => page.docId === docId)) continue;
    docs[docId] = { ...rest, blob: keyOf(bytes) };
    blobs.set(docs[docId].blob, () => bytes);
  }
  for (const [imageId, image] of Object.entries(state.images)) {
    if (!elements.some((el) => el.imageId === imageId)) continue;
    const { bytes, ...rest } = image;
    images[imageId] = rest; // Unterschriften haben Striche statt Bytes
    if (!bytes) continue;
    rest.blob = keyOf(bytes);
    blobs.set(rest.blob, () => photoBytes(image));
  }
  return { record: { schema: SCHEMA, name: state.docs.d1.name, docs, pages, elements, formValues, images }, blobs };
}

// Für das Angebot beim Start: { name, savedAt, damaged }.
export const describeDraft = (record) => ({
  name: record?.name ?? '',
  savedAt: record?.savedAt ?? 0,
  damaged: record?.schema !== SCHEMA || !Number.isFinite(record.savedAt),
});

// blobs: Map Schlüssel -> Uint8Array. Wirft mit code 'DRAFT_DAMAGED'.
export function unpackDraft(record, blobs) {
  if (describeDraft(record).damaged) throw damaged('unbekanntes Format');
  const withBytes = ({ blob, ...rest }) => {
    if (!blob) return rest;
    const bytes = blobs.get(blob);
    if (!(bytes instanceof Uint8Array)) throw damaged(`${blob} fehlt`);
    blobKeys.set(bytes, blob);
    return { bytes, ...rest };
  };
  const unpack = (entries) => Object.fromEntries(Object.entries(entries).map(([id, entry]) => [id, withBytes(entry)]));
  try {
    const { pages, elements, formValues } = record;
    const state = { docs: unpack(record.docs), pages, elements, formValues, images: unpack(record.images), dirty: true };
    const ids = new Set(pages.map(({ id }) => id));
    const whole = state.docs.d1?.bytes && pages.length > 0 && formValues
      && pages.every(({ docId }) => state.docs[docId]?.bytes)
      && elements.every(({ pageId, imageId }) => ids.has(pageId) && (!imageId || state.images[imageId]));
    if (!whole) throw damaged('unvollständig');
    return state;
  } catch (error) {
    throw error.code ? error : damaged(error);
  }
}
