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

// Was nichts mehr zeigt, bleibt weg: Bilder ohne Element, Dokumente ohne Seite. Das
// Hauptdokument bleibt immer, jeder Export beginnt bei ihm.
const usedDocs = ({ docs, pages }) => Object.entries(docs)
  .filter(([docId]) => docId === 'd1' || pages.some((page) => page.docId === docId));
const usedImages = ({ images, elements }) => Object.entries(images)
  .filter(([imageId]) => elements.some((el) => el.imageId === imageId));

// Die grossen Daten dieses Stands: Map Schlüssel -> Byte (ungefähr).
export const draftSizes = (state) => new Map([...usedDocs(state), ...usedImages(state)]
  .filter(([, { bytes }]) => bytes).map(([, { bytes }]) => [keyOf(bytes), bytes.length]));

// Liefert { record, blobs: Map Schlüssel -> () => Uint8Array }.
export function packDraft(state) {
  const { pages, elements, formValues } = state;
  const blobs = new Map();
  const docs = {};
  const images = {};
  for (const [docId, { bytes, ...rest }] of usedDocs(state)) {
    docs[docId] = { ...rest, blob: keyOf(bytes) };
    blobs.set(docs[docId].blob, () => bytes);
  }
  for (const [imageId, image] of usedImages(state)) {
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

// --- Prüfen: was hier durchgeht, lässt sich anzeigen ---

const number = (value) => typeof value === 'number';
const string = (value) => typeof value === 'string';
const list = (of, length) => (value) => (
  Array.isArray(value) && (length === undefined || value.length === length) && value.every(of));
const shape = (fields) => (value) => (
  typeof value === 'object' && value !== null && Object.entries(fields).every(([key, valid]) => valid(value[key])));

const color = list(number, 3);
const rect = list(number, 4);
const point = list(number, 2);
const outline = { rect, color, width: number };
const markup = { quads: list(list(number, 8)), color };
const placed = { rect, imageId: string };

const ELEMENTS = {
  text: { x: number, y: number, w: number, text: string, size: number, color },
  mark: { x: number, y: number, size: number, kind: string, color },
  highlight: markup,
  underline: markup,
  strike: markup,
  note: { x: number, y: number, text: string },
  line: { x1: number, y1: number, x2: number, y2: number, color, width: number },
  rect: outline,
  ellipse: outline,
  ink: { points: list(point), color, width: number },
  cloud: { ...outline, label: shape({ x: number, y: number, text: string, size: number }) },
  signature: placed,
  image: placed,
};

// Massstab: nur mit einem solchen gibt es eine Zahl (measure.js).
export const isScale = shape({ ratio: (ratio) => number(ratio) && ratio > 0 && Number.isFinite(ratio), calibrated: (flag) => typeof flag === 'boolean' });
// Ein Mass mit kaputtem Massstab oder fremder Einheit fällt weg: lieber kein Mass als ein falsches.
ELEMENTS.measure = {
  kind: (kind) => ['distance', 'chain', 'area', 'angle'].includes(kind),
  points: list(point),
  offset: (offset) => offset === undefined || number(offset),
  scale: (scale) => scale === undefined || isScale(scale),
  unit: (unit) => unit === undefined || ['mm', 'cm', 'm'].includes(unit),
  decimals: (decimals) => decimals === undefined || (Number.isInteger(decimals) && decimals >= 0 && decimals <= 3),
  color,
  width: number,
  size: number,
};

// Die Strecke braucht genau zwei Punkte und ihren Massstab: ohne ihn liesse sie sich
// nicht wählen, mit einem Punkt wäre sie unsichtbar und nicht zu löschen.
const isWhole = (el) => el.type !== 'measure' || el.kind !== 'distance' || (el.points.length === 2 && isScale(el.scale));

export const isElement = (el) => shape({ id: string, pageId: string, type: string })(el)
  && Object.hasOwn(ELEMENTS, el.type) && shape(ELEMENTS[el.type])(el) && isWhole(el)
  && (el.rotation === undefined || number(el.rotation));
const isPage = shape({
  id: string, docId: string, srcIndex: (i) => Number.isInteger(i) && i >= 0, addRotation: (turn) => [0, 90, 180, 270].includes(turn),
  scale: (scale) => scale === undefined || isScale(scale),
});
// Ein kaputter Massstab fällt weg, die Seite bleibt: lieber kein Mass als ein falsches.
function withoutBadScale(page) {
  if (typeof page !== 'object' || page === null || !Object.hasOwn(page, 'scale') || isScale(page.scale)) return page;
  const { scale, ...rest } = page;
  return rest;
}
const isPhoto = shape({ mime: string, width: number, height: number });
const isInk = shape({ strokes: list(list(point)), color, pen: number, width: number, height: number });
const isImage = (image) => (image.bytes ? isPhoto : isInk)(image);

// blobs: Map Schlüssel -> Uint8Array. Liefert { state, dropped }: Elemente, die sich
// so nicht anzeigen liessen, fallen einzeln weg, dropped zählt sie. Was für das
// Ganze fehlt (PDF, Seiten), wirft mit code 'DRAFT_DAMAGED'.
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
  const usableImages = (entries) => Object.fromEntries(Object.entries(entries).flatMap(([id, entry]) => {
    try {
      const image = withBytes(entry);
      return isImage(image) ? [[id, image]] : [];
    } catch (error) {
      console.warn(error);
      return [];
    }
  }));
  try {
    const { formValues } = record;
    const pages = record.pages.map(withoutBadScale);
    const docs = unpack(record.docs);
    const images = usableImages(record.images);
    const whole = docs.d1?.bytes && string(docs.d1.name) && pages.length > 0 && shape({})(formValues)
      && pages.every(isPage) && pages.every(({ docId }) => docs[docId]?.bytes);
    if (!whole) throw damaged('unvollständig');
    const ids = new Set(pages.map(({ id }) => id));
    const elements = record.elements.filter((el) => (
      isElement(el) && ids.has(el.pageId) && (!el.imageId || Object.hasOwn(images, el.imageId))));
    const dropped = record.elements.length - elements.length;
    return { state: { docs, pages, elements, formValues, images, dirty: true }, dropped };
  } catch (error) {
    throw error.code ? error : damaged(error);
  }
}
