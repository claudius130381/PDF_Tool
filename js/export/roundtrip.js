// Markierungen bleiben über das Speichern hinweg änderbar: Die Datei trägt neben
// den Anmerkungen die Elemente selbst (Info-Eintrag PDFWerk, als JSON). Beim
// Öffnen werden daraus wieder Elemente; ihre Anmerkungen verschwinden aus der
// Datei, sonst stünden sie doppelt da. Nur ohne «Endgültig einbetten».
//
// Fassung 2 der Daten trägt dazu den Massstab der Seiten (scales, auch mit
// «Endgültig einbetten») und je Mass eine Kennung seiner Anmerkung (mark). Sie
// wird nur geschrieben, wenn es Masse oder Massstäbe gibt: Eine ältere Fassung der
// App liest nur Fassung 1 und lässt eine Datei mit Massen, wie sie ist (die Masse
// bleiben gewöhnliche Anmerkungen).
import { PDFName, PDFHexString } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { isElement, isScale } from '../draftformat.js';

const KEY = PDFName.of('PDFWerk');
const VERSIONS = [1, 2];

// Woran ein Mass seine Anmerkung wiedererkennt: /Rect auf 0.01 gerundet und /Contents.
export function markOf(annot) {
  const rect = annot.lookup(PDFName.of('Rect'))?.asArray?.() ?? [];
  const rounded = rect.map((value) => Math.round((value.asNumber?.() ?? NaN) * 100) / 100 + 0);
  return `${rounded.join(' ')}|${annot.lookup(PDFName.of('Contents'))?.decodeText?.() ?? ''}`;
}

// kept: [{ el, page: Nummer der Seite in der Ausgabe ab 0, ids: /NM seiner Anmerkungen,
// mark: bei Massen, siehe markOf }]. scales: [{ page, scale }] für Seiten mit Massstab.
export function writeElementData(doc, kept, scales = []) {
  const info = doc.getInfoDict();
  if (kept.length === 0 && scales.length === 0) {
    info.delete(KEY);
    return;
  }
  const newer = scales.length > 0 || kept.some(({ el }) => el.type === 'measure');
  const elements = kept.map(({ el: { pageId, ...el }, page, ids, mark }) => ({ page, ids, el, ...(mark !== undefined && { mark }) }));
  const data = { v: newer ? 2 : 1, elements, ...(scales.length > 0 && { scales }) };
  info.set(KEY, PDFHexString.fromText(JSON.stringify(data)));
}

function readData(doc) {
  const raw = doc.getInfoDict().lookup(KEY);
  if (!raw?.decodeText) return null;
  const data = JSON.parse(raw.decodeText());
  return VERSIONS.includes(data?.v) && Array.isArray(data.elements) ? data : null;
}

// source: das geöffnete PDF in pdf-lib; es wird dabei verändert. Liefert
// { bytes: die Datei ohne diese Anmerkungen, elements: mit pageId 'p1', 'p2', …,
// scales: [{ page: ab 0, scale }] } oder null, wenn die Datei weder solche Elemente
// noch Massstäbe trägt.
export async function takeElements(source) {
  const data = readData(source);
  if (!data) return null;
  const pages = source.getPages();
  const elements = [];
  for (const { page, ids, el, mark } of data.elements) {
    const annots = pages[page]?.node.Annots();
    if (!annots || !el?.id || !Array.isArray(ids) || ids.length === 0) continue;
    const nameAt = (i) => annots.lookup(i)?.lookup?.(PDFName.of('NM'))?.decodeText?.();
    const found = ids.map((id) => Array.from({ length: annots.size() }, (_, i) => i).find((i) => nameAt(i) === id));
    // Fehlt eine Anmerkung (in einem anderen Programm gelöscht), bleibt der Rest, wie er ist.
    if (found.some((i) => i === undefined)) continue;
    const element = { ...el, pageId: `p${page + 1}` };
    // Ein Mass, das ein anderes Programm verändert hat (oder dessen Daten nicht
    // stimmen), bleibt fremde Anmerkung: nichts wird stillschweigend zurückgesetzt.
    if (el.type === 'measure' && !(isElement(element) && mark === markOf(annots.lookup(found[0])))) continue;
    for (const i of [...found].sort((a, b) => b - a)) {
      const ref = annots.get(i);
      const look = annots.lookup(i).lookup(PDFName.of('AP'))?.get?.(PDFName.of('N')); // ihr Bild
      annots.remove(i);
      for (const gone of [look, ref]) if (gone?.objectNumber !== undefined) source.context.delete(gone);
    }
    elements.push(element);
  }
  const listed = Array.isArray(data.scales) ? data.scales : [];
  const scales = listed.filter((entry) => Number.isInteger(entry?.page) && entry.page >= 0 && entry.page < pages.length && isScale(entry.scale))
    .map(({ page, scale: { ratio, calibrated } }) => ({ page, scale: { ratio, calibrated } }));
  source.getInfoDict().delete(KEY);
  if (elements.length === 0 && scales.length === 0) return null;
  return { bytes: await source.save({ updateFieldAppearances: false }), elements, scales };
}
