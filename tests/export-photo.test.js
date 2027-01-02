// Fotos und angehängte Fotoseiten im gespeicherten PDF.
import { test, assert, assertEqual } from './runner.js';
import { exportPdf } from '../js/export/index.js';
import { createState, createStore } from '../js/model.js';
import { buildPhotoPagesPdf } from '../js/photopages.js';
import { prepareImage } from '../js/images.js';
import { openPdf } from '../js/viewer.js';
import { MSG } from '../js/messages.js';
import {
  makeTextPdf, makeRotatedPdf, makeFormPdf, makePhoto, withExif, afterStart, gpsSegment, withPngExif, animated,
  includesBytes, GPS_BYTES,
} from './fixtures.js';
import { annotsOf, textItemsOf, withPage } from './pdf-reader.js';
import { imagesIn, colorsOn } from './photo-reader.js';
import { PDFDocument, PDFName, PDFNumber } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

const jpegFile = (bytes) => new File([bytes], 'a.jpg', { type: 'image/jpeg' });

async function stateWith(image, { bytes, pages = 1, rect = [100, 100, 300, 250] } = {}) {
  const state = createState(bytes ?? await makeTextPdf(pages), 'a.pdf', pages);
  const element = { id: 'el-1', pageId: 'p1', type: 'image', rect, imageId: 'i1' };
  return { ...state, elements: [element], images: { i1: image } };
}

async function withPhotoPages(items, perPage, { bytes, pages = 2, afterPageId = 'p1' } = {}) {
  const store = createStore(createState(bytes ?? await makeTextPdf(pages), 'a.pdf', pages));
  const built = await buildPhotoPagesPdf(items, perPage);
  store.dispatch({ type: 'appendDoc', docId: 'f1', bytes: built.bytes, name: 'Fotos', pageCount: built.pageCount, afterPageId });
  return store;
}

test('Foto auf der Seite: fixiert im Inhalt, sonst Stempel-Anmerkung (eingebettet im Inhalt); aufrecht, auch gedreht', async () => {
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'original');
  for (const flatten of [false, true]) {
    for (const [bytes, rect] of [[await makeTextPdf(1), [100, 100, 300, 250]], [await makeRotatedPdf(), [100, 100, 250, 300]]]) {
      const before = (await annotsOf(bytes, 0)).length;
      for (const locked of [false, true]) {
        const state = await stateWith(image, { bytes, rect });
        state.elements = state.elements.map((el) => ({ ...el, locked }));
        const out = (await exportPdf(state, { flatten })).bytes;
        const annots = await annotsOf(out, 0);
        assertEqual(annots.length, before + (locked || flatten ? 0 : 1), `fixiert ${locked}, eingebettet ${flatten}`);
        if (!locked && !flatten) assertEqual(annots.at(-1).subtype, 'Stamp');
        assertEqual((await colorsOn(out, 0)).corners(rect), ['rot', 'grün', 'blau', 'gelb']);
      }
    }
  }
});

test('Original mit EXIF 6 auf der Seite: aufrecht, Pixel unverändert', async () => {
  const image = await prepareImage(jpegFile(withExif(await makePhoto(400, 300), 6)), 'original');
  const rect = [100, 100, 250, 300];
  const { bytes } = await exportPdf(await stateWith(image, { rect }));
  assertEqual((await colorsOn(bytes, 0)).corners(rect), ['blau', 'rot', 'gelb', 'grün']);
  const [stored] = await imagesIn(bytes);
  assertEqual([stored.width, stored.height, stored.filter], [400, 300, '/DCTDecode']);
});

test('Aufnahmeort und andere Metadaten stehen nicht im PDF, weder auf der Seite noch auf Fotoseiten', async () => {
  const raw = await makePhoto(400, 300);
  const jpeg = await prepareImage(jpegFile(afterStart(raw, gpsSegment(6))), 'original');
  assertEqual([jpeg.orientation, includesBytes(jpeg.bytes, GPS_BYTES)], [6, true]);
  const rect = [100, 100, 250, 300];
  const single = (await exportPdf(await stateWith(jpeg, { rect }))).bytes;
  assertEqual((await colorsOn(single, 0)).corners(rect), ['blau', 'rot', 'gelb', 'grün']);
  const paged = await withPhotoPages([{ image: jpeg }], 1);
  const pages = (await exportPdf(paged.get())).bytes;
  for (const bytes of [single, pages, paged.get().docs.f1.bytes]) {
    const [stored] = await imagesIn(bytes);
    assertEqual([stored.bytes.length, stored.width, stored.height], [raw.length, 400, 300]);
    for (const part of ['Exif', GPS_BYTES]) assertEqual([includesBytes(stored.bytes, part), includesBytes(bytes, part)], [false, false]);
  }
});

test('PNG-Originale: animiert und mit eXIf-Ausrichtung kommen richtig in die Datei', async () => {
  const raw = await makePhoto(400, 300, { type: 'image/png', alpha: true });
  const pngFile = (bytes) => new File([bytes], 'a.png', { type: 'image/png' });
  for (const [bytes, rect, corners] of [
    [animated(raw), [100, 100, 300, 250], ['rot', 'grün', 'blau', 'gelb']],
    [withPngExif(raw, 6), [100, 100, 250, 300], ['blau', 'rot', 'gelb', 'grün']],
  ]) {
    const image = await prepareImage(pngFile(bytes), 'original');
    assertEqual(image.width / image.height, (rect[2] - rect[0]) / (rect[3] - rect[1]));
    const single = (await exportPdf(await stateWith(image, { rect }))).bytes;
    assertEqual((await colorsOn(single, 0)).corners(rect), corners);
    const paged = await exportPdf((await withPhotoPages([{ image }], 1)).get());
    assertEqual((await imagesIn(paged.bytes)).map(({ width, height }) => [width, height]), [[image.width, image.height]]);
  }
});

test('Dateigrösse folgt der Qualität', async () => {
  const file = jpegFile(await makePhoto(6000, 4000));
  const sizes = [];
  const dimensions = [];
  for (const quality of ['klein', 'mittel', 'original']) {
    const { bytes } = await exportPdf(await stateWith(await prepareImage(file, quality)));
    sizes.push(bytes.length);
    dimensions.push((await imagesIn(bytes)).map(({ width, height }) => `${width}×${height}`).join());
  }
  assertEqual(dimensions, ['1000×667', '2000×1333', '6000×4000']);
  assert(sizes[0] * 2 < sizes[1] && sizes[1] * 2 < sizes[2], `Grössen ${sizes}`);
});

test('Fotoseiten stehen hinter ihrer Seite und bleiben A4', async () => {
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'klein');
  const store = await withPhotoPages(Array(5).fill({ image }), 4);
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await exportPdf(store.get(), { flatten });
    assertEqual(warnings, []);
    const opened = await openPdf(bytes);
    const boxes = [0, 1, 2, 3].map((i) => opened.pageInfo(i).box.map(Math.round).join());
    assertEqual([opened.pageCount, boxes], [4, ['0,0,595,842', '0,0,595,842', '0,0,595,842', '0,0,595,842']]);
    await opened.pdf.destroy();
    const texts = await Promise.all([0, 1, 2, 3].map(async (i) => (await textItemsOf(bytes, i))[0]?.str ?? ''));
    assertEqual(texts, ['Seite 1 Zeile 1', '', '', 'Seite 2 Zeile 1']);
  }
});

test('Dasselbe Foto auf der Seite und in zwei Stapeln: einmal eingebettet', async () => {
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'original');
  const png = await prepareImage(new File([await makePhoto(200, 100, { type: 'image/png', alpha: true })], 'a.png'), 'original');
  const items = [{ image }, { image: png }];
  const store = await withPhotoPages(items, 2);
  const second = await buildPhotoPagesPdf(items, 2);
  store.dispatch({ type: 'appendDoc', docId: 'f2', bytes: second.bytes, name: 'Fotos', pageCount: 1, afterPageId: 'p2' });
  for (const [i, picture] of [image, { ...image, bytes: image.bytes.slice() }, png].entries()) {
    store.dispatch({ type: 'addImage', id: `i${i}`, image: picture });
    store.dispatch({ type: 'addElement', element: { id: `e${i}`, pageId: 'p1', type: 'image', rect: [50, 50 + i * 200, 250, 200 + i * 200], imageId: `i${i}` } });
  }
  const { bytes } = await exportPdf(store.get());
  assertEqual((await imagesIn(bytes)).map(({ width }) => width).sort(), [200, 400]);
  const first = await colorsOn(bytes, 0);
  for (const i of [0, 1]) assertEqual(first.corners([50, 50 + i * 200, 250, 200 + i * 200]), ['rot', 'grün', 'blau', 'gelb']);
  assertEqual(first.at([150, 525]), 'weiss'); // durchsichtige Mitte des PNG
  // Beide Stapel zeigen ihr Foto weiterhin.
  for (const page of [1, 3]) assertEqual((await colorsOn(bytes, page)).at([120, 780]), 'rot');
});

test('Elemente auf einer Fotoseite landen dort; eine Warnung für alle Texte', async () => {
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'klein');
  const store = await withPhotoPages([{ image }, { image }], 1);
  const pages = store.get().pages.filter((page) => page.docId === 'f1');
  for (const page of pages) {
    store.dispatch({ type: 'addElement', element: { id: `t-${page.id}`, pageId: page.id, type: 'text', x: 60, y: 60, w: 200, text: 'Mast ✓', size: 10, color: [0, 0, 0] } });
  }
  const { bytes, warnings } = await exportPdf(store.get());
  assertEqual(warnings, [MSG.CHAR_REPLACED]);
  const counts = await Promise.all([0, 1, 2, 3].map(async (i) => (await annotsOf(bytes, i)).length));
  assertEqual(counts, [0, 1, 1, 0]);
});

test('Geerbte Drehung des Hauptdokuments gilt nicht für Fotoseiten', async () => {
  const doc = await PDFDocument.load(await makeTextPdf(1));
  const tree = doc.catalog.Pages();
  tree.set(PDFName.of('Rotate'), PDFNumber.of(90));
  tree.set(PDFName.of('CropBox'), doc.context.obj([0, 0, 200, 200]));
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'klein');
  const store = await withPhotoPages([{ image }], 1, { bytes: await doc.save(), pages: 1 });
  const { bytes } = await exportPdf(store.get());
  const view = await withPage(bytes, 1, (page) => [page.rotate, ...page.view.map(Math.round)]);
  assertEqual(view, [0, 0, 0, 595, 842]);
});

test('Formular mit Fotoseiten: Werte bleiben, auch eingebettet', async () => {
  const image = await prepareImage(jpegFile(await makePhoto(400, 300)), 'klein');
  const store = await withPhotoPages([{ image }], 1, { bytes: await makeFormPdf() });
  store.dispatch({ type: 'setFormValue', name: 'Ort', value: 'Basel' });
  for (const flatten of [false, true]) {
    const { bytes, warnings } = await exportPdf(store.get(), { flatten });
    assertEqual([warnings, (await PDFDocument.load(bytes)).getPageCount()], [[], 3]);
    const last = flatten
      ? (await textItemsOf(bytes, 2)).map((item) => item.str)
      : (await annotsOf(bytes, 2)).map((annot) => annot.fieldValue);
    assert(last.includes('Basel'), JSON.stringify(last));
  }
});
