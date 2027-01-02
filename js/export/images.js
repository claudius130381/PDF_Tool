// Bilder im PDF: einbetten und gleiche nur einmal ablegen.
import {
  JpegEmbedder, PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef, PDFStream, PngEmbedder,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { withoutMetadata } from '../exif.js';

// image: Foto aus state.images, siehe images.js. Liefert ein PDFImage. Ins PDF
// kommt es immer ohne Metadaten, also auch ohne Aufnahmeort. Damit fällt die
// Ausrichtung im EXIF weg: gedreht wird beim Zeichnen, und kein Programm tut es
// ein zweites Mal. Was prepareImage liefert, lässt sich immer zerlegen.
export async function embedImage(doc, { bytes, mime }) {
  const clean = withoutMetadata(bytes);
  if (!clean) throw new Error('Metadaten des Fotos lassen sich nicht entfernen');
  const image = await (mime === 'image/png' ? doc.embedPng(clean) : doc.embedJpg(clean));
  // Gleich schreiben: bis dahin hält pdf-lib bei PNG alle Pixel unkomprimiert.
  await image.embed();
  return image;
}

// Kann pdf-lib dieses Foto einbetten? Sonst liesse sich das PDF nie speichern.
export async function canEmbed({ bytes, mime }) {
  const clean = withoutMetadata(bytes);
  if (!clean) return false;
  try {
    await (mime === 'image/png' ? PngEmbedder : JpegEmbedder).for(clean);
    return true;
  } catch (error) {
    return false;
  }
}

const sameBytes = (a, b) => a === b || (a.length === b.length && a.every((value, i) => value === b[i]));

// Nimmt alles aus refs heraus, worauf noch etwas in der Datei zeigt.
function dropUsed(context, refs) {
  const visit = (object) => {
    if (object instanceof PDFRef) refs.delete(object);
    else if (object instanceof PDFArray) object.asArray().forEach(visit);
    else if (object instanceof PDFDict) object.values().forEach(visit);
    else if (object instanceof PDFStream) visit(object.dict);
  };
  for (const [, object] of context.enumerateIndirectObjects()) visit(object);
}

// Zeigen die Seiten mehrmals dasselbe Bild, bleibt davon eines in der Datei.
export async function shareImages(doc, pages) {
  await doc.flush(); // erst damit liegen eingebettete Bilder wirklich vor
  const { context } = doc;
  const known = new Map(); // Angaben zum Bild -> [{ ref, bytes }]
  const shared = new Map(); // ref -> ref des behaltenen Bilds
  const surplus = new Set();

  const keep = (ref) => {
    if (!(ref instanceof PDFRef)) return ref;
    if (shared.has(ref)) return shared.get(ref);
    const stream = context.lookup(ref);
    if (!(stream instanceof PDFRawStream) || stream.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) return ref;
    const mask = stream.dict.get(PDFName.of('SMask'));
    if (mask) stream.dict.set(PDFName.of('SMask'), keep(mask));
    const bytes = stream.contents;
    // Reihenfolge und /Length unterscheiden sich nach dem Wiedereinlesen.
    const entries = stream.dict.entries().filter(([name]) => name !== PDFName.of('Length'));
    const key = `${bytes.length} ${entries.map(([name, value]) => `${name} ${value}`).sort().join(' ')}`;
    const others = known.get(key) ?? [];
    const kept = others.find((other) => sameBytes(other.bytes, bytes))?.ref ?? ref;
    if (kept === ref) known.set(key, [...others, { ref, bytes }]);
    else surplus.add(ref);
    shared.set(ref, kept);
    return kept;
  };

  const share = (resources) => {
    const images = resources?.lookup?.(PDFName.of('XObject'));
    if (!(images instanceof PDFDict)) return;
    for (const [name, ref] of images.entries()) images.set(name, keep(ref));
  };
  for (const page of pages) {
    share(page.node.Resources());
    // Fotos als Anmerkung (siehe elements.js) tragen ihr Bild im Erscheinungsbild.
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const look = annots.lookup(i)?.lookup?.(PDFName.of('AP'))?.lookup?.(PDFName.of('N'));
      if (look instanceof PDFStream) share(look.dict.lookup(PDFName.of('Resources')));
    }
  }
  if (surplus.size === 0) return;
  dropUsed(context, surplus);
  for (const ref of surplus) context.delete(ref);
}
