// Seiten, deren Inhalt „q“ und „Q“ nicht paart: Geschriebenes liegt trotzdem dort,
// wo es am Bildschirm lag.
import { test, assertEqual, assertClose } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { unpaired } from '../js/export/isolate.js';
import { createState } from '../js/model.js';
import { makeFormPdf } from './fixtures.js';
import { renderPage, textItemsOf } from './pdf-reader.js';
import { PDFDocument, PDFName } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const bytes = (...parts) => Uint8Array.from(parts.flatMap((part) => (
  typeof part === 'string' ? [...part].map((char) => char.charCodeAt(0)) : part)));
const count = (...streams) => {
  const { missing, extra } = unpaired(streams.map((stream) => bytes(...[stream].flat())));
  return [missing, extra];
};

test('unpaired: zählt nur wirkliche q und Q', () => {
  assertEqual(count(''), [0, 0]);
  assertEqual(count('q 1 0 0 1 5 5 cm Q'), [0, 0]);
  assertEqual(count('q q 1 w Q'), [1, 0]);
  assertEqual(count('q\nq', 'Q\n', ' q'), [2, 0]); // über mehrere Ströme
  assertEqual(count('Q Q q'), [1, 2]);
  assertEqual(count('q Q Q'), [0, 1]);
  assertEqual(count('(q \\) q (q) q) Tj <71> Tj /q gs /Q Do % q q\nq'), [1, 0]);
  assertEqual(count('/GS<</q 1/A(q)>>BDC[(q)-2(Q)]TJ q'), [1, 0]);
  assertEqual(count('q[1 2]0 d Q'), [0, 0]);
});

test('unpaired: Daten eines eingebetteten Bilds zählen nicht', () => {
  const image = (...data) => ['q BI /W 2 /H 2 /BPC 8 /CS /G ID ', data, '\nEI Q'];
  assertEqual(count(image([32, 113, 32, 113, 32])), [0, 0]); // „ q q “
  // Ein „EI“ mitten in den Bilddaten beendet sie nicht.
  assertEqual(count(image([32, 69, 73, 32, 113, 32, 200, 1, 255, 113, 32])), [0, 0]);
});

// A4 mit diesem Inhalt als einzigem Strom je Eintrag.
async function pageWith(...streams) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const refs = streams.map((text) => doc.context.register(doc.context.flateStream(text)));
  page.node.set(PDFName.of('Contents'), refs.length === 1 ? refs[0] : doc.context.obj(refs));
  return doc.save();
}

const INK = {
  mime: 'application/x-ink', strokes: [[[0.01, 0.02], [0.01, 0.98], [0.99, 0.98]]],
  color: [0, 0, 0], pen: 0.02, width: 200, height: 100,
};
const signature = { id: 's', pageId: 'p1', type: 'signature', rect: [100, 100, 300, 200], imageId: 'i1' };
const box = { id: 'r', pageId: 'p1', type: 'rect', rect: [350, 500, 450, 600], color: [0, 0, 0], width: 2 };
const SHIFT = '0.5 0 0 0.5 40 30 cm';

for (const [what, ...streams] of [
  ['ein q zu viel', `${SHIFT} q`],
  ['drei q zu viel, auf zwei Ströme verteilt', `q q ${SHIFT}`, 'q 1 0 0 1 9 9 cm'],
  ['ein Q zu viel', `Q ${SHIFT}`],
  ['zwei Q zu viel', `q Q Q Q ${SHIFT}`],
]) {
  test(`${what}: Unterschrift und Eingebettetes liegen richtig`, async () => {
    const state = { ...createState(await pageWith(...streams), 'a.pdf', 1), elements: [signature, box], images: { i1: INK } };
    const view = await renderPage((await exportPdf(state, { flatten: true })).bytes, 0);
    const area = ({ left, top, width, height }) => [left, top, left + width, top + height];
    assertClose(area(view.box([0, 0, 320, 842])), [100, 642, 300, 742], 1.5);
    assertClose(area(view.box([320, 0, 595, 842])), [349, 241, 451, 343], 1.5);
  });
}

test('Formularfeld eingebettet auf einer Seite mit offenem q: liegt im Feld', async () => {
  const doc = await PDFDocument.load(await makeFormPdf());
  const { node } = doc.getPage(0);
  node.normalize();
  node.Contents().push(doc.context.register(doc.context.flateStream(`${SHIFT} q`)));
  const src = await doc.save({ updateFieldAppearances: false });
  const at = async (data) => (await textItemsOf(data, 0)).find(({ str }) => str === 'Müller').transform.slice(4);
  const filled = async (data) => (
    await exportPdf({ ...createState(data, 'a.pdf', 2), formValues: { Name: 'Müller' } }, { flatten: true })).bytes;
  assertClose(await at(await filled(src)), await at(await filled(await makeFormPdf())), 0.1);
});

test('Gepaarter Inhalt bekommt nichts dazu', async () => {
  const state = { ...createState(await pageWith('q 1 0 0 1 5 5 cm Q'), 'a.pdf', 1), elements: [signature], images: { i1: INK } };
  const doc = await PDFDocument.load((await exportPdf(state)).bytes);
  assertEqual(doc.getPage(0).node.Contents().size(), 4); // q, Inhalt, Q, Unterschrift
});
