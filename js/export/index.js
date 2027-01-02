// Schreibt den Zustand in ein PDF. Jeder Export beginnt frisch bei den
// Original-Bytes; diese werden nie verändert (auch pdf-lib liest sie nur, darum
// ohne Kopie: bei vielen Fotos ist der Speicher knapp).
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFStream,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { renderElement } from './elements.js';
import { addAnnotation, appendContent } from './pdfops.js';
import { markOf, writeElementData } from './roundtrip.js';
import { writeForm } from './forms.js';
import { embedImage, shareImages } from './images.js';
import { assemblePages } from './pages.js';
import { embedHelvetica, ranOut } from './font.js';
import { rotationOf } from '../turn.js';
import { MSG } from '../messages.js';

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

// /UserUnit der Seite, wie pdf.js sie liest: eine Zahl grösser als null, sonst 1.
function userUnitOf(page) {
  const unit = page.node.lookup(PDFName.of('UserUnit'));
  return unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1;
}

// Mit flatten werden die Elemente Teil des Seiteninhalts, sonst Anmerkungen.
// Unterschriften und fixierte Fotos (content) stehen immer im Seiteninhalt, Bemerkungen
// (whenFlat) bleiben immer Anmerkungen.
async function writeElements(doc, state, output, { flatten, getFont, warn }) {
  const kept = []; // Elemente, die ganz Anmerkung bleiben, siehe roundtrip.js
  // Der Massstab jeder Seite steht immer in den Daten: so misst man nach dem Öffnen weiter.
  const scales = state.pages.flatMap(({ scale }, page) => (scale ? [{ page, scale }] : []));
  if (state.elements.length === 0) {
    writeElementData(doc, kept, scales);
    return;
  }
  const fonts = { helv: await getFont() };
  const images = await embedImages(doc, state);
  for (const pageState of state.pages) {
    const elements = state.elements.filter((el) => el.pageId === pageState.id);
    if (elements.length === 0) continue;
    const page = output.get(pageState.id);
    const now = rotationOf(page);
    // el.rotation: die Drehung beim Erstellen, siehe turn.js.
    const view = { userUnit: userUnitOf(page), pageScale: pageState.scale };
    const ctx = (el) => ({ doc, fonts, images, state, rotation: el.rotation ?? now, ...view, warn });
    const rendered = elements.flatMap((el) => [renderElement(el, ctx(el)) ?? []].flat()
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
    for (const el of elements) {
      const own = rendered.filter((item) => item.element === el.id);
      // Fotos bleiben Anmerkung: ihr Bild steht nur dort, nicht bei den Elementen.
      if (own.length === 0 || el.imageId || own.some((item) => fixed.includes(item))) continue;
      // Ein Mass merkt sich, wie seine Anmerkung aussieht: so fällt auf, wenn ein anderes Programm sie ändert.
      const mark = el.type === 'measure' ? { mark: markOf(doc.context.lookup(primary.get(el.id))) } : {};
      kept.push({ el, page: state.pages.indexOf(pageState), ids: own.map((item) => item.id), ...mark });
    }
  }
  writeElementData(doc, flatten ? [] : kept, scales);
}

// Ein Foto kann auf mehreren Seiten und in mehreren Stapeln Fotoseiten stehen.
async function shareRepeated(doc, state, output) {
  const withImage = new Set(state.elements.filter((el) => state.images[el.imageId]?.bytes).map((el) => el.pageId));
  const pages = state.pages.filter((page) => page.docId !== 'd1' || withImage.has(page.id));
  if (pages.length > 0) await shareImages(doc, pages.map((page) => output.get(page.id)));
}

// warnings: jede Meldung höchstens einmal, auch wenn sie mehrere Elemente betrifft.
export async function exportPdf(state, { flatten = false } = {}) {
  const doc = await PDFDocument.load(state.docs.d1.bytes, { updateMetadata: false });
  const warnings = new Set();
  let helv;
  const getFont = async () => (helv ??= embedHelvetica(doc));
  const options = { flatten, getFont, warn: (message) => warnings.add(message) };
  const output = await assemblePages(doc, state, options.warn);
  // Zuerst das Formular: die Elemente liegen darüber.
  uncoverSignatures(doc, state, output); // vorher: Einbetten zeichnet die Feldbilder ein
  await writeForm(doc, state, options);
  await writeElements(doc, state, output, options);
  await shareRepeated(doc, state, output);
  if (ranOut(helv)) warnings.add(MSG.CHAR_REPLACED);
  // Feldbilder zeichnet writeForm selbst; pdf-lib bräche an fremden Zeichen ab.
  return { bytes: await doc.save({ updateFieldAppearances: false }), warnings: [...warnings] };
}
