// Hilfen für den Export: WinAnsi, Zeilenumbruch, Inhaltsoperatoren und das
// Schreiben als Anmerkung oder in den Seiteninhalt.
import {
  PDFDict, PDFName, PDFString, StandardFontEmbedder, StandardFonts,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { isolateContent } from './isolate.js';

// Dieselbe Schrift wie beim Export, aber ohne Dokument: für Zeichensatz und
// Breiten, auch am Bildschirm.
const helvetica = StandardFontEmbedder.for(StandardFonts.Helvetica);

export const LINE_HEIGHT = 1.2; // mal Schriftgrösse
// Abstand der Grundlinie von der Oberkante der Zeile, mal Schriftgrösse. So hoch,
// dass auch É und Å (0.93) in die Box der Anmerkung passen.
export const BASELINE = 0.94;

// --- Text ---

const encodable = (char) => helvetica.encoding.canEncodeUnicodeCodePoint(char.codePointAt(0));

// Ersetzt jedes Zeichen ausserhalb von WinAnsi durch „?“; Zeilenumbrüche bleiben.
export function toWinAnsi(text) {
  let replaced = false;
  // NFC: macOS liefert Umlaute teils als Buchstabe plus Zusatzzeichen.
  const chars = Array.from(text.normalize('NFC'), (char) => {
    if (char === '\n' || char === '\r' || encodable(char)) return char;
    replaced = true;
    return '?';
  });
  return { text: chars.join(''), replaced };
}

const charWidths = new Map();

// Breite bei Grösse 1. Je Zeichen einzeln, weil pdf-lib beim Messen
// unterschneidet, beim Schreiben aber nicht.
function charWidth(char) {
  if (!charWidths.has(char)) {
    charWidths.set(char, helvetica.widthOfTextAtSize(encodable(char) ? char : '?', 1));
  }
  return charWidths.get(char);
}

const textWidth = (text) => Array.from(text).reduce((sum, char) => sum + charWidth(char), 0);

// Bricht an Leerzeichen um, überlange Wörter irgendwo. Liefert je Zeile
// { text, width } in Punkten. Bricht für den Originaltext gleich um wie für das
// Ergebnis von toWinAnsi.
export function layoutText(text, size, w) {
  const limit = w / size + 1e-6;
  const lines = [];
  for (const paragraph of text.normalize('NFC').split(/\r\n|\r|\n/)) {
    let line = '';
    const push = () => { lines.push(line.trimEnd()); line = ''; };
    for (const token of paragraph.match(/ *[^ ]+/g) ?? []) {
      if (textWidth(line + token) <= limit) {
        line += token;
        continue;
      }
      let rest = token;
      if (line !== '') {
        push();
        rest = token.trimStart();
      }
      for (const char of rest) {
        if (line !== '' && textWidth(line + char) > limit) push();
        line += char;
      }
    }
    push();
  }
  return lines.map((line) => ({ text: line, width: textWidth(line) * size }));
}

// --- Geometrie ---

// Koordinaten, wie man sie am Bildschirm liest: u nach rechts, v nach unten ab
// dem Anker, auf einer im Uhrzeigersinn um rotation gedrehten Seite.
//   point(u, v) -> PDF-Punkt; textMatrix(u, v) -> Operanden für Tm.
export function upright([x, y], rotation = 0) {
  const cos = [1, 0, -1, 0][rotation / 90];
  const sin = [0, 1, 0, -1][rotation / 90];
  const point = (u, v) => [x + u * cos + v * sin, y + u * sin - v * cos];
  return { point, textMatrix: (u, v) => [cos, sin, -sin, cos, ...point(u, v)] };
}

// upright() für ein Rechteck [x0, y0, x1, y1] im Benutzerraum: Anker ist die
// Ecke, die am Bildschirm oben links liegt; width, height wie dort gesehen.
export function frameOf([x0, y0, x1, y1], rotation = 0) {
  const corner = { 0: [x0, y1], 90: [x0, y0], 180: [x1, y0], 270: [x1, y1] }[rotation];
  const [width, height] = rotation % 180 ? [y1 - y0, x1 - x0] : [x1 - x0, y1 - y0];
  return { ...upright(corner, rotation), width, height };
}

// Kleinstes Rechteck [x0, y0, x1, y1] um alle Punkte.
export function boundsOf(points) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// --- Operatoren ---

// Zahlen für einen Inhaltsstrom (nie in Exponentschreibweise).
export const nums = (...values) => values.flat().map((value) => String(Number(value.toFixed(3)))).join(' ');

export const fillColor = (color) => `${nums(color)} rg`;
export const strokeColor = (color) => `${nums(color)} RG`;

// Linienzug durch die Punkte, ohne ihn zu zeichnen.
export const polylineOps = (points) => points.map((p, i) => `${nums(p)} ${i === 0 ? 'm' : 'l'}`).join('\n');

// --- Schreiben ---

// rendered: Ergebnis eines Renderers, siehe elements.js.
export function addAnnotation(doc, page, { subtype, rect, ops, resources, extra }, id) {
  const { context } = doc;
  // Matrix ist die Einheitsmatrix und BBox = Rect: ops gelten unverändert.
  const form = context.flateStream(ops, {
    Type: 'XObject', Subtype: 'Form', BBox: rect, Matrix: [1, 0, 0, 1, 0, 0], Resources: resources,
  });
  const ref = context.register(context.obj({
    Type: 'Annot',
    Subtype: subtype,
    Rect: rect,
    F: 4,
    M: PDFString.fromDate(new Date()),
    NM: PDFString.of(id),
    T: PDFString.of('PDF-Werk'), // Autor, in den Kommentarlisten anderer Programme
    P: page.ref,
    AP: { N: context.register(form) },
    ...extra,
  }));
  const annots = page.node.Annots();
  if (annots) annots.push(ref);
  else page.node.set(PDFName.of('Annots'), context.obj([ref]));
  return ref;
}

// Trägt resources bei der Seite ein. Gibt es dort unter demselben Namen schon
// etwas anderes, bekommt der Eintrag einen neuen Namen, auch in ops.
function mergeResources(context, page, resources, ops) {
  const own = page.node.normalizedEntries().Resources;
  const renamed = new Map();
  for (const [category, entries] of Object.entries(resources)) {
    const key = PDFName.of(category);
    if (!own.lookup(key)) own.set(key, context.obj({}));
    const dict = own.lookup(key, PDFDict);
    for (const [name, value] of Object.entries(entries)) {
      const object = context.obj(value);
      const taken = (candidate) => {
        const existing = dict.get(PDFName.of(candidate));
        return existing !== undefined && existing.toString() !== object.toString();
      };
      let free = name;
      for (let i = 1; taken(free); i += 1) free = `${name}${i}`;
      dict.set(PDFName.of(free), object);
      renamed.set(name, free);
    }
  }
  return ops.replace(/\/([\w-]+)/g, (match, name) => (renamed.has(name) ? `/${renamed.get(name)}` : match));
}

// Hängt die Ergebnisse mehrerer Renderer an den Seiteninhalt an.
export function appendContent(doc, page, items) {
  const { context } = doc;
  isolateContent(page); // vor mergeResources: dort klammert pdf-lib schon ein
  const parts = items.map(({ ops, resources }) => `q\n${mergeResources(context, page, resources, ops)}\nQ\n`);
  // pdf-lib klammert dabei den bisherigen Inhalt mit q/Q ein.
  page.node.addContentStream(context.register(context.flateStream(parts.join(''))));
}
