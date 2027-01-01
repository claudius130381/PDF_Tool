// Schreibt den Zustand in ein PDF. Jeder Export beginnt frisch bei den
// Original-Bytes; diese werden nie verändert.
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream, StandardFonts,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { renderElement } from './elements.js';
import { addAnnotation, appendContent } from './pdfops.js';
import { writeForm } from './forms.js';
import { embedImage, shareImages } from './images.js';

const turned = (degrees) => ((degrees % 360) + 360) % 360;

// Fügt die Seiten der übrigen Dokumente (Fotoseiten) an ihrer Stelle ein und
// liefert zu jeder Seite des Modells die Seite in der Datei: Map pageId -> PDFPage.
// Vorerst stehen die Seiten des Hauptdokuments vollzählig in ihrer Reihenfolge.
async function placePages(doc, state) {
  const own = [...doc.getPages()];
  const output = new Map();
  for (const [docId, { bytes }] of Object.entries(state.docs)) {
    const pages = state.pages.filter((page) => page.docId === docId);
    if (docId === 'd1' || pages.length === 0) continue;
    const source = await PDFDocument.load(bytes.slice(), { updateMetadata: false });
    const copies = await doc.copyPages(source, pages.map((page) => page.srcIndex));
    pages.forEach((page, i) => output.set(page.id, copies[i]));
  }
  state.pages.forEach((page, i) => {
    const copy = output.get(page.id);
    if (!copy) {
      output.set(page.id, own[page.srcIndex]);
      return;
    }
    // Ausdrücklich, sonst erbt sie beides vom Seitenbaum des Hauptdokuments.
    const { x, y, width, height } = copy.getCropBox();
    copy.setCropBox(x, y, width, height);
    copy.setRotation(copy.getRotation());
    doc.insertPage(i, copy);
  });
  return output;
}

// Eintrag eines Feld-Widgets, notfalls von einem Elternfeld geerbt.
function inherited(widget, key) {
  const seen = new Set();
  for (let dict = widget; dict instanceof PDFDict && !seen.has(dict); dict = dict.lookup(PDFName.of('Parent'))) {
    seen.add(dict);
    const value = dict.lookup(PDFName.of(key));
    if (value !== undefined) return value;
  }
  return undefined;
}

// Liegt eine Unterschrift über dem Widget eines noch nicht signierten
// Unterschriftsfelds, wird dessen Bild geleert: als Anmerkung läge es über dem
// Seiteninhalt und könnte die Unterschrift verdecken. Das Feld selbst bleibt.
function uncover(context, widget, rects) {
  if (!(widget instanceof PDFDict) || widget.lookup(PDFName.of('Subtype')) !== PDFName.of('Widget')) return;
  if (inherited(widget, 'FT') !== PDFName.of('Sig') || inherited(widget, 'V') !== undefined) return;
  const rect = widget.lookup(PDFName.of('Rect'), PDFArray);
  const [ax, ay, bx, by] = [0, 1, 2, 3].map((i) => rect.lookup(i, PDFNumber).asNumber());
  const [left, bottom, right, top] = [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)];
  if (!rects.some(([x0, y0, x1, y1]) => x0 < right && x1 > left && y0 < top && y1 > bottom)) return;
  const appearance = widget.lookup(PDFName.of('AP'));
  const normal = appearance instanceof PDFDict ? appearance.lookup(PDFName.of('N')) : undefined;
  const bbox = (normal instanceof PDFStream && normal.dict.lookup(PDFName.of('BBox')))
    || [0, 0, right - left, top - bottom];
  const empty = context.register(context.formXObject([], { BBox: context.obj(bbox) }));
  // Ein eigenes /AP: das bisherige teilen sich womöglich mehrere Widgets.
  widget.set(PDFName.of('AP'), context.obj({ N: empty }));
}

function uncoverSignatures(doc, state, output) {
  for (const pageState of state.pages) {
    const rects = state.elements
      .filter((el) => el.pageId === pageState.id && el.type === 'signature')
      .map((el) => el.rect);
    if (rects.length === 0) continue;
    const annots = output.get(pageState.id).node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      try {
        uncover(doc.context, annots.lookup(i), rects);
      } catch (error) {
        console.warn(error); // ein kaputtes Widget verhindert nie das Speichern
      }
    }
  }
}

// Bettet die Bilder ein, die Elemente zeigen, jedes einmal. Renderer arbeiten
// ohne await.
async function embedImages(doc, state) {
  const images = new Map();
  for (const { imageId } of state.elements) {
    const source = state.images[imageId];
    if (!source?.bytes || images.has(imageId)) continue;
    images.set(imageId, await embedImage(doc, source));
  }
  return images;
}

// Mit flatten werden die Elemente Teil des Seiteninhalts, sonst Anmerkungen.
// Unterschriften und Fotos (content) stehen immer im Seiteninhalt, Bemerkungen
// (whenFlat) bleiben immer Anmerkungen.
async function writeElements(doc, state, output, { flatten, getFont, warn }) {
  if (state.elements.length === 0) return;
  const fonts = { helv: await getFont() };
  const images = await embedImages(doc, state);
  for (const pageState of state.pages) {
    const elements = state.elements.filter((el) => el.pageId === pageState.id);
    if (elements.length === 0) continue;
    const page = output.get(pageState.id);
    const rotation = turned(page.getRotation().angle + pageState.addRotation);
    const ctx = { doc, fonts, images, state, rotation, warn };
    const rendered = elements.flatMap((el) => [renderElement(el, ctx) ?? []].flat()
      .map((result) => ({ id: result.suffix ? `${el.id}-${result.suffix}` : el.id, element: el.id, result })));
    const fixed = rendered.filter(({ result }) => result.content || (flatten && !result.whenFlat));
    if (fixed.length > 0) appendContent(doc, page, fixed.map(({ result }) => result));
    const primary = new Map(); // id des Elements -> seine erste Anmerkung
    for (const { id, element, result } of rendered) {
      if (fixed.some((item) => item.id === id)) continue;
      const group = result.grouped && { IRT: primary.get(element), RT: 'Group' };
      const extra = { ...result.extra, ...(flatten && result.whenFlat), ...group };
      const ref = addAnnotation(doc, page, { ...result, extra }, id);
      if (!result.grouped) primary.set(element, ref);
    }
  }
}

// Ein Foto kann auf mehreren Seiten und in mehreren Stapeln Fotoseiten stehen.
async function shareRepeated(doc, state, output) {
  const withImage = new Set(state.elements.filter((el) => state.images[el.imageId]?.bytes).map((el) => el.pageId));
  const pages = state.pages.filter((page) => page.docId !== 'd1' || withImage.has(page.id));
  if (pages.length > 0) await shareImages(doc, pages.map((page) => output.get(page.id)));
}

// warnings: jede Meldung höchstens einmal, auch wenn sie mehrere Elemente betrifft.
export async function exportPdf(state, { flatten = false } = {}) {
  const doc = await PDFDocument.load(state.docs.d1.bytes.slice(), { updateMetadata: false });
  const warnings = new Set();
  let helv;
  const getFont = async () => (helv ??= await doc.embedFont(StandardFonts.Helvetica));
  const options = { flatten, getFont, warn: (message) => warnings.add(message) };
  const output = await placePages(doc, state);
  // Zuerst das Formular: die Elemente liegen darüber.
  uncoverSignatures(doc, state, output); // vorher: Einbetten zeichnet die Feldbilder ein
  await writeForm(doc, state, options);
  await writeElements(doc, state, output, options);
  await shareRepeated(doc, state, output);
  // Feldbilder zeichnet writeForm selbst; pdf-lib bräche an fremden Zeichen ab.
  return { bytes: await doc.save({ updateFieldAppearances: false }), warnings: [...warnings] };
}
