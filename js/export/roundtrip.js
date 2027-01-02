// Markierungen bleiben über das Speichern hinweg änderbar: Die Datei trägt neben
// den Anmerkungen die Elemente selbst (Info-Eintrag PDFWerk, als JSON). Beim
// Öffnen werden daraus wieder Elemente; ihre Anmerkungen verschwinden aus der
// Datei, sonst stünden sie doppelt da. Nur ohne «Endgültig einbetten».
import { PDFName, PDFHexString } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';

const KEY = PDFName.of('PDFWerk');
const VERSION = 1;

// kept: [{ el, page: Nummer der Seite in der Ausgabe ab 0, ids: /NM seiner Anmerkungen }].
export function writeElementData(doc, kept) {
  const info = doc.getInfoDict();
  if (kept.length === 0) {
    info.delete(KEY);
    return;
  }
  const elements = kept.map(({ el: { pageId, ...el }, page, ids }) => ({ page, ids, el }));
  info.set(KEY, PDFHexString.fromText(JSON.stringify({ v: VERSION, elements })));
}

function readData(doc) {
  const raw = doc.getInfoDict().lookup(KEY);
  if (!raw?.decodeText) return null;
  const data = JSON.parse(raw.decodeText());
  return data?.v === VERSION && Array.isArray(data.elements) ? data.elements : null;
}

// source: das geöffnete PDF in pdf-lib; es wird dabei verändert. Liefert
// { bytes: die Datei ohne diese Anmerkungen, elements: mit pageId 'p1', 'p2', … }
// oder null, wenn die Datei keine solchen Elemente trägt.
export async function takeElements(source) {
  const listed = readData(source);
  if (!listed) return null;
  const pages = source.getPages();
  const elements = [];
  for (const { page, ids, el } of listed) {
    const annots = pages[page]?.node.Annots();
    if (!annots || !el?.id || !Array.isArray(ids) || ids.length === 0) continue;
    const nameAt = (i) => annots.lookup(i)?.lookup?.(PDFName.of('NM'))?.decodeText?.();
    const found = ids.map((id) => Array.from({ length: annots.size() }, (_, i) => i).find((i) => nameAt(i) === id));
    // Fehlt eine Anmerkung (in einem anderen Programm gelöscht), bleibt der Rest, wie er ist.
    if (found.some((i) => i === undefined)) continue;
    for (const i of [...found].sort((a, b) => b - a)) {
      const ref = annots.get(i);
      const look = annots.lookup(i).lookup(PDFName.of('AP'))?.get?.(PDFName.of('N')); // ihr Bild
      annots.remove(i);
      for (const gone of [look, ref]) if (gone?.objectNumber !== undefined) source.context.delete(gone);
    }
    elements.push({ ...el, pageId: `p${page + 1}` });
  }
  source.getInfoDict().delete(KEY);
  if (elements.length === 0) return null;
  return { bytes: await source.save({ updateFieldAppearances: false }), elements };
}
