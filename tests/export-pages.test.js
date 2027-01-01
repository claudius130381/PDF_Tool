// Seiten im gespeicherten PDF: Reihenfolge, Drehung, Löschen, angehängte PDFs.
import { test, assert, assertEqual } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState, createStore } from '../js/model.js';
import { openPdf } from '../js/viewer.js';
import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream,
} from '../vendor/pdf-lib/pdf-lib.esm.min.js';
import { makeTextPdf, makeRotatedPdf, makeFormPdf, makeLinkedPdf } from './fixtures.js';
import { annotsOf, textItemsOf, withPage } from './pdf-reader.js';
import { fieldValue, formNames } from './pdf-fields.js';

const store = async (bytes, pages) => createStore(createState(bytes ?? await makeTextPdf(pages), 'a.pdf', pages));
const append = (s, bytes, pageCount, afterPageId, docId = 'x1') => (
  s.dispatch({ type: 'appendDoc', docId, bytes, name: 'b.pdf', pageCount, afterPageId }));

// Je Seite die erste Textzeile.
async function titles(bytes) {
  const opened = await openPdf(bytes);
  try {
    return await Promise.all(Array.from({ length: opened.pageCount }, async (_, i) => {
      const content = await (await opened.pdf.getPage(i + 1)).getTextContent();
      return content.items.find((item) => item.str.trim())?.str.replace(' Zeile 1', '') ?? '';
    }));
  } finally {
    await opened.pdf.destroy();
  }
}

const rotations = async (bytes) => (await PDFDocument.load(bytes)).getPages().map((page) => page.getRotation().angle);

// Alle Verweise, die vom Katalog aus erreichbar sind, haben ein Ziel; es gibt
// keine Seitenobjekte ausser den gezeigten.
async function checkStructure(bytes) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context } = doc;
  const seen = new Set();
  const stack = [context.trailerInfo.Root];
  while (stack.length > 0) {
    const object = stack.pop();
    if (object instanceof PDFRef) {
      if (seen.has(object)) continue;
      seen.add(object);
      const target = context.lookup(object);
      assert(target !== undefined, `Verweis ${object} ohne Ziel`);
      stack.push(target);
    } else if (object instanceof PDFArray) stack.push(...object.asArray());
    else if (object instanceof PDFDict) stack.push(...object.values());
    else if (object instanceof PDFStream) stack.push(object.dict);
  }
  const leaves = context.enumerateIndirectObjects()
    .filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page'));
  assertEqual(leaves.length, doc.getPageCount(), 'Seitenobjekte in der Datei');
  return doc;
}

test('Reihenfolge p3, p1, p2', async () => {
  const s = await store(null, 3);
  s.dispatch({ type: 'movePage', pageId: 'p3', toIndex: 0 });
  const { bytes, warnings } = await exportPdf(s.get());
  assertEqual([await titles(bytes), warnings], [['Seite 3', 'Seite 1', 'Seite 2'], []]);
  await checkStructure(bytes);
});

test('Gelöschte Seite ist weg, auch aus der Datei', async () => {
  const s = await store(null, 3);
  s.dispatch({ type: 'addElement', element: { id: 'n', pageId: 'p2', type: 'text', x: 60, y: 60, w: 200, text: '✓', size: 10, color: [0, 0, 0] } });
  s.dispatch({ type: 'removePage', pageId: 'p2' });
  const { bytes, warnings } = await exportPdf(s.get());
  assertEqual([await titles(bytes), warnings], [['Seite 1', 'Seite 3'], []]);
  await checkStructure(bytes);
});

test('Drehen addiert sich zur vorhandenen /Rotate', async () => {
  const plain = await store(null, 2);
  plain.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  const out = (await exportPdf(plain.get())).bytes;
  assertEqual(await rotations(out), [90, 0]);
  await withPage(out, 0, (page) => assertEqual(page.rotate, 90));
  const turned = await store(await makeRotatedPdf(), 1);
  turned.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  assertEqual(await rotations((await exportPdf(turned.get())).bytes), [180]);
  turned.dispatch({ type: 'rotatePage', pageId: 'p1', by: 180 });
  turned.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  assertEqual(await rotations((await exportPdf(turned.get())).bytes), [90]);
});

test('Angehängtes PDF nach p1: fünf Seiten, Element auf genau seiner Seite', async () => {
  const s = await store(null, 3);
  append(s, await makeTextPdf(2), 2, 'p1');
  const pageId = s.get().pages[2].id;
  s.dispatch({ type: 'addElement', element: { id: 'n', pageId, type: 'note', x: 100, y: 500, text: 'hier' } });
  const { bytes } = await exportPdf(s.get());
  assertEqual(await titles(bytes), ['Seite 1', 'Seite 1', 'Seite 2', 'Seite 2', 'Seite 3']);
  const counts = await Promise.all([0, 1, 2, 3, 4].map(async (i) => (await annotsOf(bytes, i)).length));
  assertEqual(counts, [0, 0, 1, 0, 0]);
  await checkStructure(bytes);
});

test('Formular: Seite 2 entfernt, Ort behält ein Widget und den Wert', async () => {
  const s = await store(await makeFormPdf(), 2);
  s.dispatch({ type: 'setFormValue', name: 'Ort', value: 'Basel' });
  s.dispatch({ type: 'removePage', pageId: 'p2' });
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await exportPdf(s.get(), { flatten });
    assertEqual(warnings, []);
    const doc = await checkStructure(bytes);
    if (flatten) {
      assert((await textItemsOf(bytes, 0)).some((item) => item.str === 'Basel'), 'Wert fehlt');
      continue;
    }
    assertEqual(doc.getForm().getTextField('Ort').acroField.getWidgets().length, 1);
    assertEqual(await fieldValue(bytes, 'Ort'), 'Basel');
  }
});

test('Formular: Seite 1 entfernt, ihre Felder gibt es nicht mehr', async () => {
  const s = await store(await makeFormPdf(), 2);
  s.dispatch({ type: 'setFormValue', name: 'Name', value: 'Muster ✓' });
  s.dispatch({ type: 'setFormValue', name: 'Ort', value: 'Bern' });
  s.dispatch({ type: 'removePage', pageId: 'p1' });
  const { bytes, warnings } = await exportPdf(s.get());
  assertEqual([warnings, await formNames(bytes)], [[], ['Ort']]);
  assertEqual(await fieldValue(bytes, 'Ort'), 'Bern');
  await checkStructure(bytes);
});

test('Dasselbe Dokument zweimal angehängt', async () => {
  const s = await store(null, 2);
  const other = await makeTextPdf(2);
  append(s, other, 2, 'p2', 'x1');
  append(s, other, 2, 'p2', 'x2');
  const { bytes } = await exportPdf(s.get());
  assertEqual(await titles(bytes), ['Seite 1', 'Seite 2', 'Seite 1', 'Seite 2', 'Seite 1', 'Seite 2']);
  await checkStructure(bytes);
});

test('Angehängtes Formular wird Seiteninhalt; Felder des Hauptdokuments bleiben', async () => {
  const s = await store(await makeFormPdf(), 2);
  const filled = (await exportPdf({ ...createState(await makeFormPdf(), 'b', 2), formValues: { Name: 'Fremd', Ort: 'Chur' } })).bytes;
  append(s, filled, 2, 'p2');
  s.dispatch({ type: 'setFormValue', name: 'Ort', value: 'Basel' });
  const { bytes, warnings } = await exportPdf(s.get());
  assertEqual([warnings, await fieldValue(bytes, 'Ort'), await fieldValue(bytes, 'Name')], [[], 'Basel', '']);
  assertEqual((await annotsOf(bytes, 2)).length, 0);
  const text = (await textItemsOf(bytes, 2)).map((item) => item.str);
  assert(text.includes('Fremd') && text.includes('Chur'), JSON.stringify(text));
  await checkStructure(bytes);
});

const outlineAndLinks = (bytes) => openPdf(bytes).then(async ({ pdf }) => {
  try {
    const outline = await pdf.getOutline();
    const pageOf = async (dest) => {
      const explicit = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
      return explicit?.[0] ? await pdf.getPageIndex(explicit[0]) + 1 : null;
    };
    let links = [];
    for (let n = 1; n <= pdf.numPages; n += 1) {
      const annots = await (await pdf.getPage(n)).getAnnotations();
      for (const annot of annots.filter((a) => a.subtype === 'Link')) links.push(await pageOf(annot.dest ?? null));
    }
    return { outline: outline?.map((o) => o.title) ?? [], links };
  } finally {
    await pdf.destroy();
  }
});

test('Lesezeichen bleiben beim Drehen und Anhängen, Verweise zeigen richtig', async () => {
  const s = await store(await makeLinkedPdf(), 3);
  s.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  append(s, await makeTextPdf(1), 1, 'p1');
  const { bytes } = await exportPdf(s.get());
  assertEqual(await outlineAndLinks(bytes), { outline: ['Kapitel zwei'], links: [4, 3] });
});

test('Umsortiert: Lesezeichen entfallen, Verweise auf der Seite folgen ihrem Ziel', async () => {
  const s = await store(await makeLinkedPdf(), 3);
  s.dispatch({ type: 'movePage', pageId: 'p3', toIndex: 0 });
  const { bytes } = await exportPdf(s.get());
  assertEqual(await outlineAndLinks(bytes), { outline: [], links: [1, 3] });
  await checkStructure(bytes);
});

test('Verweise auf gelöschte Seiten zeigen ins Leere; Verweise im angehängten PDF bleiben', async () => {
  const s = await store(await makeLinkedPdf(), 3);
  s.dispatch({ type: 'removePage', pageId: 'p3' });
  append(s, await makeLinkedPdf(), 3, 'p2');
  const { bytes } = await exportPdf(s.get());
  // Hauptdokument: Ziel Seite 3 weg, „zwei“ -> 2; angehängt (Seiten 3–5): 5 und 4.
  assertEqual((await outlineAndLinks(bytes)).links, [null, 2, 5, 4]);
  await checkStructure(bytes);
  const again = createStore(createState(await makeTextPdf(1), 'a', 1));
  append(again, await makeLinkedPdf(), 3, 'p1');
  again.dispatch({ type: 'removePage', pageId: again.get().pages[3].id });
  const out = (await exportPdf(again.get())).bytes;
  assertEqual((await outlineAndLinks(out)).links, [null, 3]);
  await checkStructure(out);
});

test('Geerbte Masse aus dem Seitenbaum bleiben beim Umsortieren', async () => {
  const doc = await PDFDocument.load(await makeTextPdf(2));
  const tree = doc.catalog.Pages();
  for (const page of doc.getPages()) page.node.delete(PDFName.of('MediaBox'));
  tree.set(PDFName.of('MediaBox'), doc.context.obj([0, 0, 500, 800]));
  tree.set(PDFName.of('Rotate'), doc.context.obj(90));
  const s = await store(await doc.save(), 2);
  s.dispatch({ type: 'movePage', pageId: 'p2', toIndex: 0 });
  append(s, await makeTextPdf(1), 1, 'p1');
  const { bytes } = await exportPdf(s.get());
  assertEqual(await rotations(bytes), [90, 90, 0]);
  const boxes = (await PDFDocument.load(bytes)).getPages().map((page) => page.getMediaBox().height);
  assertEqual(boxes, [800, 800, 842]);
});
