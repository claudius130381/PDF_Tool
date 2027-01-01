// Schreibt den Zustand in ein PDF. Jeder Export beginnt frisch bei den
// Original-Bytes; diese werden nie verändert.
import { PDFDocument, StandardFonts } from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { renderElement } from './elements.js';
import { addAnnotation, appendContent } from './pdfops.js';
import { writeForm } from './forms.js';

const turned = (degrees) => ((degrees % 360) + 360) % 360;

// Seite in der Datei zu einer Seite des Modells. Vorerst gibt es nur das
// Hauptdokument mit allen Seiten in der ursprünglichen Reihenfolge.
const outputPage = (doc, page) => doc.getPage(page.srcIndex);

// Mit flatten werden die Elemente Teil des Seiteninhalts, sonst Anmerkungen.
async function writeElements(doc, state, { flatten, getFont, warn }) {
  if (state.elements.length === 0) return;
  const fonts = { helv: await getFont() };
  for (const pageState of state.pages) {
    const elements = state.elements.filter((el) => el.pageId === pageState.id);
    if (elements.length === 0) continue;
    const page = outputPage(doc, pageState);
    const rotation = turned(page.getRotation().angle + pageState.addRotation);
    const ctx = { doc, fonts, state, rotation, warn };
    const rendered = elements
      .map((el) => ({ id: el.id, result: renderElement(el, ctx) }))
      .filter(({ result }) => result !== null);
    if (rendered.length === 0) continue;
    if (flatten) appendContent(doc, page, rendered.map(({ result }) => result));
    else for (const { id, result } of rendered) addAnnotation(doc, page, result, id);
  }
}

// warnings: jede Meldung höchstens einmal, auch wenn sie mehrere Elemente betrifft.
export async function exportPdf(state, { flatten = false } = {}) {
  const doc = await PDFDocument.load(state.docs.d1.bytes.slice(), { updateMetadata: false });
  const warnings = new Set();
  let helv;
  const getFont = async () => (helv ??= await doc.embedFont(StandardFonts.Helvetica));
  const options = { flatten, getFont, warn: (message) => warnings.add(message) };
  // Zuerst das Formular: die Elemente liegen darüber.
  await writeForm(doc, state, options);
  await writeElements(doc, state, options);
  // Feldbilder zeichnet writeForm selbst; pdf-lib bräche an fremden Zeichen ab.
  return { bytes: await doc.save({ updateFieldAppearances: false }), warnings: [...warnings] };
}
