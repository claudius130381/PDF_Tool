// Baut die Seiten des Modells zusammen: Reihenfolge, Löschen, Drehung und
// Seiten weiterer Dokumente. Grundlage ist immer das Hauptdokument „d1“.
import {
  degrees, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNull, PDFObjectCopier, PDFRef,
  PDFStream, PDFString,
} from '../../vendor/pdf-lib/pdf-lib.esm.min.js';
import { repairForm, writeForm } from './forms.js';
import { pruneResources } from './prune.js';
import { embedHelvetica, ranOut } from './font.js';
import { quarterTurn, rotationOf, writtenRotation } from '../turn.js';
import { MSG } from '../messages.js';

const name = (text) => PDFName.of(text);
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'];
const dictAt = (dict, key) => {
  const value = dict.lookup(name(key));
  return value instanceof PDFDict ? value : null;
};
const arrayAt = (dict, key) => {
  const value = dict.lookup(name(key));
  return value instanceof PDFArray ? value : null;
};

// Die Anmerkungen dieser Seiten (die Objekte selbst).
function annotsOn(pages) {
  const found = new Set();
  for (const page of pages) {
    const annots = arrayAt(page.node, 'Annots');
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict) found.add(annot);
    }
  }
  return found;
}

// Nimmt die Widgets wegfallender Seiten aus dem Formular; ein Feld ohne Widget
// fällt ganz weg. Was schon vorher auf keiner Seite lag, bleibt, wie es war.
function pruneForm(doc, kept, dropped) {
  const form = dictAt(doc.catalog, 'AcroForm');
  if (!form || dropped.length === 0) return;
  repairForm(doc);
  const staying = annotsOn(kept);
  const gone = new Set([...annotsOn(dropped)].filter((annot) => !staying.has(annot)));
  const removed = new Set();
  const seen = new Set();
  const prune = (list) => {
    if (seen.has(list)) return;
    seen.add(list);
    for (let i = list.size() - 1; i >= 0; i -= 1) {
      const field = list.lookup(i);
      if (!(field instanceof PDFDict)) continue;
      const kids = arrayAt(field, 'Kids');
      let lost = gone.has(field);
      if (kids && kids.size() > 0) {
        prune(kids);
        lost = kids.size() === 0;
      }
      if (!lost) continue;
      removed.add(field);
      list.remove(i);
    }
  };
  const fields = arrayAt(form, 'Fields');
  if (fields) prune(fields);
  // Die Reihenfolge der Berechnungen darf keine entfernten Felder nennen.
  const order = arrayAt(form, 'CO');
  for (let i = (order?.size() ?? 0) - 1; i >= 0; i -= 1) {
    if (removed.has(order.lookup(i))) order.remove(i);
  }
}

// Benannte Ziele: Name -> Ziel, aus /Dests und dem Namensbaum.
function namedDestinations(doc) {
  const found = new Map();
  const add = (key, value) => {
    const target = doc.context.lookup(value);
    found.set(key, target instanceof PDFDict ? target.get(name('D')) : value);
  };
  const old = dictAt(doc.catalog, 'Dests');
  for (const [key, value] of old?.entries() ?? []) add(key.decodeText(), value);
  const seen = new Set();
  const walk = (node) => {
    if (!(node instanceof PDFDict) || seen.has(node)) return;
    seen.add(node);
    const pairs = arrayAt(node, 'Names');
    for (let i = 0; i + 1 < (pairs?.size() ?? 0); i += 2) {
      const key = pairs.lookup(i);
      if (key instanceof PDFString || key instanceof PDFHexString) add(key.decodeText(), pairs.get(i + 1));
    }
    const kids = arrayAt(node, 'Kids');
    for (let i = 0; i < (kids?.size() ?? 0); i += 1) walk(kids.lookup(i));
  };
  const names = dictAt(doc.catalog, 'Names');
  if (names) walk(dictAt(names, 'Dests'));
  return found;
}

// Verweise auf benannte Ziele zeigen danach direkt auf die Seite: die Namen
// selbst kommen nicht mit bzw. entfallen.
function resolveNamedLinks(doc, pages) {
  const targets = namedDestinations(doc);
  if (targets.size === 0) return;
  const resolve = (dict, key) => {
    const value = dict.lookup(name(key));
    if (!(value instanceof PDFName || value instanceof PDFString || value instanceof PDFHexString)) return;
    const target = targets.get(value.decodeText());
    if (target) dict.set(name(key), target);
  };
  for (const annot of annotsOn(pages)) {
    if (annot.lookup(name('Subtype')) !== name('Link')) continue;
    resolve(annot, 'Dest');
    const action = dictAt(annot, 'A');
    if (action && action.lookup(name('S')) === name('GoTo')) resolve(action, 'D');
  }
}

// Ersetzt jeden Verweis auf eines der refs durch null.
function cutReferences(context, refs) {
  if (refs.size === 0) return;
  const visit = (object) => {
    if (object instanceof PDFStream) visit(object.dict);
    else if (object instanceof PDFDict) {
      for (const [key, value] of object.entries()) {
        if (refs.has(value)) object.set(key, PDFNull);
        else if (!(value instanceof PDFRef)) visit(value);
      }
    } else if (object instanceof PDFArray) {
      object.asArray().forEach((value, i) => {
        if (refs.has(value)) object.set(i, PDFNull);
        else if (!(value instanceof PDFRef)) visit(value);
      });
    }
  };
  for (const [, object] of context.enumerateIndirectObjects()) visit(object);
}

// Entfernt alles, worauf nichts mehr zeigt: sonst stünde der Inhalt gelöschter
// Seiten weiter in der Datei.
function collectGarbage(context) {
  const used = new Set();
  const stack = Object.values(context.trailerInfo).filter(Boolean);
  while (stack.length > 0) {
    const object = stack.pop();
    if (object instanceof PDFRef) {
      if (used.has(object)) continue;
      used.add(object);
      stack.push(context.lookup(object));
    } else if (object instanceof PDFArray) stack.push(...object.asArray());
    else if (object instanceof PDFDict) stack.push(...object.values());
    else if (object instanceof PDFStream) stack.push(object.dict);
  }
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!used.has(ref)) context.delete(ref);
  }
}

// Macht den Seitenbaum flach: genau diese Seiten in dieser Reihenfolge. Was sie
// bisher vom Baum geerbt haben, steht danach bei ihnen selbst; vom Baum erbt
// niemand mehr etwas, auch keine Seite aus einem anderen Dokument.
export function setPageOrder(doc, refs) {
  const { context } = doc;
  const root = doc.catalog.Pages();
  for (const ref of refs) {
    const node = context.lookup(ref);
    for (const key of INHERITED) {
      const value = node.getInheritableAttribute(name(key));
      if (value !== undefined && node.get(name(key)) === undefined) node.set(name(key), value);
    }
  }
  const rootRef = doc.catalog.get(name('Pages'));
  for (const ref of refs) context.lookup(ref).set(name('Parent'), rootRef);
  for (const key of INHERITED) root.delete(name(key));
  root.set(name('Kids'), context.obj(refs));
  root.set(name('Count'), context.obj(refs.length));
  // pdf-lib merkt sich Seiten und Anzahl.
  doc.pageCache.invalidate();
  doc.pageCount = refs.length;
}

// Lesezeichen und benannte Ziele passen nach Löschen oder Umsortieren nicht mehr.
function dropNavigation(doc) {
  const { catalog } = doc;
  for (const key of ['Outlines', 'Dests', 'OpenAction']) catalog.delete(name(key));
  dictAt(catalog, 'Names')?.delete(name('Dests'));
  if (catalog.lookup(name('PageMode')) === name('UseOutlines')) catalog.delete(name('PageMode'));
}

// Führt der Seitenbaum dasselbe Seitenobjekt zweimal, bekommt jede weitere
// Stelle eine eigene Seite: sonst träfen Drehen, Beschriften und Löschen beide.
function splitRepeatedPages(doc) {
  const { context } = doc;
  const seen = new Set();
  let repeated = false;
  const refs = doc.getPages().map(({ ref, node }) => {
    if (!seen.has(ref)) {
      seen.add(ref);
      return ref;
    }
    repeated = true;
    const copy = node.clone(context);
    const annots = arrayAt(node, 'Annots');
    if (annots) copy.set(name('Annots'), context.obj(annots.asArray()));
    return context.register(copy);
  });
  if (repeated) setPageOrder(doc, refs);
}

// Die Seiten eines weiteren Dokuments, als neue Seiten von doc: Map srcIndex -> ref.
// Seine Formularfelder werden vorher Teil des Seiteninhalts, sonst stiessen
// gleiche Feldnamen aufeinander.
async function copyFrom(doc, bytes, indices, warn) {
  const source = await PDFDocument.load(bytes, { updateMetadata: false });
  splitRepeatedPages(source);
  const pages = source.getPages();
  const wanted = new Set(indices);
  const kept = pages.filter((_, i) => wanted.has(i));
  const dropped = pages.filter((_, i) => !wanted.has(i));
  pruneForm(source, kept, dropped);
  let font;
  const getFont = async () => (font ??= embedHelvetica(source));
  await writeForm(source, { formValues: {} }, { flatten: true, getFont, warn });
  if (ranOut(font)) warn(MSG.CHAR_REPLACED);
  resolveNamedLinks(source, kept);
  cutReferences(source.context, new Set(dropped.map((page) => page.ref)));
  await source.flush();
  if (dropped.length > 0) pruneResources(source, kept, warn);
  // Sie zählen in den Strukturbaum ihres Dokuments, der nicht mitkommt.
  for (const page of kept) page.node.delete(name('StructParents'));
  // Ein Kopierer für alle Seiten: Gemeinsames wird einmal kopiert, und Verweise
  // zwischen den Seiten zeigen auf die Kopien.
  const copier = PDFObjectCopier.for(source.context, doc.context);
  return new Map(indices.filter((i) => pages[i]).map((i) => [i, copier.copy(pages[i].ref)]));
}

async function rebuild(doc, state, warn) {
  const own = doc.getPages();
  const mine = state.pages.filter((page) => page.docId === 'd1').map((page) => page.srcIndex);
  const kept = mine.map((i) => own[i]).filter(Boolean);
  const dropped = own.filter((_, i) => !mine.includes(i));
  // Gelöscht oder untereinander umsortiert? Eingefügte Seiten zählen nicht.
  if (dropped.length > 0 || mine.some((srcIndex, i) => srcIndex !== i)) {
    resolveNamedLinks(doc, kept);
    dropNavigation(doc);
  }
  doc.catalog.delete(name('PageLabels')); // sie zählen nach Stelle
  if (dropped.length > 0) {
    pruneForm(doc, kept, dropped);
    // Struktur und Artikelfäden beschreiben auch den Inhalt gelöschter Seiten.
    for (const key of ['StructTreeRoot', 'MarkInfo', 'Threads']) doc.catalog.delete(name(key));
    for (const page of kept) page.node.delete(name('B'));
    pruneResources(doc, kept, warn);
  }

  const copies = new Map(); // docId -> Map srcIndex -> ref
  for (const [docId, { bytes }] of Object.entries(state.docs)) {
    const indices = state.pages.filter((page) => page.docId === docId).map((page) => page.srcIndex);
    if (docId !== 'd1' && indices.length > 0) copies.set(docId, await copyFrom(doc, bytes, indices, warn));
  }
  setPageOrder(doc, state.pages.map(({ docId, srcIndex }) => (
    docId === 'd1' ? own[srcIndex]?.ref : copies.get(docId).get(srcIndex))).filter(Boolean));

  if (dropped.length === 0) return;
  cutReferences(doc.context, new Set(dropped.map((page) => page.ref)));
  collectGarbage(doc.context);
}

// Liefert zu jeder Seite des Modells die Seite in der Datei: Map pageId -> PDFPage.
// warn(msg) für Felder weiterer Dokumente, die sich nicht übernehmen liessen.
export async function assemblePages(doc, state, warn) {
  splitRepeatedPages(doc);
  const unchanged = state.pages.length === doc.getPageCount()
    && state.pages.every((page, i) => page.docId === 'd1' && page.srcIndex === i);
  if (!unchanged) await rebuild(doc, state, warn);
  const pages = doc.getPages();
  // Lieber gar nicht speichern als eine Datei, der Seiten fehlen.
  if (pages.length !== state.pages.length) {
    throw Object.assign(new Error(MSG.PAGES_LOST), { code: 'PAGES_LOST' });
  }
  return new Map(state.pages.map(({ id, addRotation }, i) => {
    const page = pages[i];
    // Krummes wird gerade: so steht die Seite überall wie in der App.
    const crooked = writtenRotation(page) % 90 !== 0;
    if (addRotation || crooked) page.setRotation(degrees(quarterTurn(rotationOf(page) + addRotation)));
    return [id, page];
  }));
}
