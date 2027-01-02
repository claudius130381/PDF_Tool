// Zwischenstand im Speicher, mit eigener Datenbank.
import { test, assert, assertEqual, assertThrows } from './runner.js';
import { dropDatabase } from './app-driver.js';
import { makeTextPdf, makePhoto, afterStart, gpsSegment, includesBytes, GPS_BYTES } from './fixtures.js';
import {
  useDatabase, saveDraft, loadDraft, draftInfo, clearDraft, claimDraft, releaseDraft, listSignatures, saveSignature,
} from '../js/storage.js';
import { createState, createStore } from '../js/model.js';
import { packDraft, unpackDraft } from '../js/draftformat.js';
import { previewImage, prepareImage } from '../js/images.js';
import { readImageHeader } from '../js/exif.js';
import { exportPdf } from '../js/export/index.js';

const DB = 'pdfwerkzeug-test-draft';

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Arbeitet direkt auf dem Store „draft“.
async function raw(work, mode = 'readwrite') {
  const db = await done(indexedDB.open(DB));
  try {
    return await done(work(db.transaction('draft', mode).objectStore('draft')));
  } finally {
    db.close();
  }
}
const keys = () => raw((store) => store.getAllKeys(), 'readonly');

function draftTest(name, body) {
  test(name, async () => {
    await dropDatabase(DB);
    useDatabase(DB);
    try {
      await body();
    } finally {
      useDatabase('pdfwerkzeug');
      await dropDatabase(DB);
    }
  });
}

// Ersetzt put aller Stores, solange body läuft.
async function withPut(fake, body) {
  const real = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function put(...args) { return fake.call(this, real, ...args); };
  try {
    return await body();
  } finally {
    IDBObjectStore.prototype.put = real;
  }
}

// Alle Elementtypen, zwei Dokumente, gedrehte, verschobene und gelöschte Seiten.
async function richStore() {
  const store = createStore(createState(await makeTextPdf(3), 'Plan.pdf', 3));
  store.dispatch({ type: 'appendDoc', docId: 'pdf-x', bytes: await makeTextPdf(2), name: 'b.pdf', pageCount: 2, afterPageId: 'p1' });
  store.dispatch({ type: 'rotatePage', pageId: 'p1', by: 90 });
  store.dispatch({ type: 'removePage', pageId: 'p2' });
  store.dispatch({ type: 'movePage', pageId: 'p3', toIndex: 0 });
  store.dispatch({ type: 'setFormValue', name: 'Name', value: 'Zoë ✓' });
  store.dispatch({ type: 'setFormValue', name: 'Ja', value: true });
  const photo = { bytes: await makePhoto(60, 40), mime: 'image/jpeg', width: 60, height: 40 };
  store.dispatch({ type: 'addImage', id: 'img-1', image: photo });
  const strokes = [[[0, 0], [0.5, 1], [1, 0]]];
  const ink = { mime: 'application/x-ink', strokes, color: [0, 0, 0], pen: 0.01, width: 200, height: 80 };
  store.dispatch({ type: 'addImage', id: 'ink-1', image: ink });
  const [black, rect] = [[0, 0, 0], [100, 100, 200, 180]];
  const quads = [[100, 120, 200, 120, 100, 100, 200, 100]];
  const elements = [
    { type: 'text', x: 50, y: 700, w: 200, text: 'Grüezi\nzwei', size: 12, color: black, rotation: 90 },
    { type: 'mark', x: 50, y: 600, size: 14, kind: 'check', color: black, rotation: 90 },
    { type: 'highlight', quads, color: [1, 0.92, 0.23] },
    { type: 'underline', quads, color: black },
    { type: 'strike', quads, color: black },
    { type: 'note', x: 30, y: 30, text: 'Notiz' },
    { type: 'line', x1: 1, y1: 2, x2: 90, y2: 80, arrow: true, color: black, width: 2 },
    { type: 'rect', rect, color: black, width: 1 },
    { type: 'ellipse', rect, color: black, width: 1 },
    { type: 'ink', points: [[10, 10], [20, 30], [40, 5]], color: black, width: 2 },
    { type: 'cloud', rect, color: [0.85, 0, 0], width: 1, label: { x: 210, y: 180, text: 'neu', size: 10 }, rotation: 0 },
    { type: 'signature', rect, imageId: 'ink-1', rotation: 0 },
    { type: 'image', rect, imageId: 'img-1', rotation: 0 },
    {
      type: 'measure', kind: 'distance', points: [[10, 10], [200, 10]], offset: 5, scale: { ratio: 100, calibrated: false },
      unit: 'm', decimals: 2, color: black, width: 1, size: 10,
    },
  ];
  elements.forEach((el, i) => store.dispatch({ type: 'addElement', element: { id: `el-${i}`, pageId: 'p1', ...el } }));
  return store;
}

const simple = async (pages = 1) => ({ ...createState(await makeTextPdf(pages), 'a.pdf', pages), dirty: true });
const text = { id: 'el-1', pageId: 'p1', type: 'text', x: 50, y: 700, w: 100, text: 'eins', size: 12, color: [0, 0, 0] };
const distance = {
  id: 'el-3', pageId: 'p1', type: 'measure', kind: 'distance', points: [[10, 10], [200, 10]], offset: 0,
  scale: { ratio: 100, calibrated: false }, unit: 'm', decimals: 2, color: [0, 0, 0], width: 1, size: 10,
};

draftTest('Sichern und laden: gleicher Stand, bytegleiche Dokumente', async () => {
  const state = (await richStore()).get();
  const before = Date.now();
  assertEqual(await saveDraft(state), true);
  const { state: loaded, savedAt } = await loadDraft();
  assert(savedAt >= before && savedAt <= Date.now(), 'Zeitpunkt');
  assertEqual(loaded, state);
  assert(loaded.docs.d1.bytes instanceof Uint8Array, 'keine Uint8Array');
  assertEqual(await draftInfo(), { name: 'Plan.pdf', savedAt, damaged: false });
});

draftTest('Nach clearDraft ist nichts mehr da', async () => {
  assertEqual([await loadDraft(), await draftInfo()], [null, null]);
  await saveDraft(await simple());
  await clearDraft();
  assertEqual([await loadDraft(), await draftInfo(), await keys()], [null, null, []]);
});

draftTest('Ein zweites Sichern ersetzt das erste, auch das eines anderen PDFs', async () => {
  await saveDraft(await simple(1));
  const second = { ...await simple(2), formValues: { Ort: 'Chur' } };
  await saveDraft(second);
  assertEqual((await loadDraft()).state, second);
  assertEqual((await keys()).length, 2);
});

draftTest('Zu wenig Speicher: false, kein Wurf, der vorige Zwischenstand bleibt', async () => {
  const first = await simple();
  await saveDraft(first);
  const full = () => { throw new DOMException('voll', 'QuotaExceededError'); };
  assertEqual(await withPut(full, async () => saveDraft(await simple(2))), false);
  assertEqual((await loadDraft()).state, first);
  // Auch wenn erst der letzte Eintrag nicht mehr passt.
  const late = function late(real, value, key) { return key === 'current' ? full() : real.call(this, value, key); };
  assertEqual(await withPut(late, async () => saveDraft(await simple(2))), false);
  assertEqual([(await loadDraft()).state, (await keys()).length], [first, 2]);
});

draftTest('Andere Speicherfehler werden geworfen', async () => {
  const broken = () => { throw new DOMException('kaputt', 'UnknownError'); };
  await assertThrows(async () => withPut(broken, async () => saveDraft(await simple())), 'kaputt');
});

draftTest('Grosse Daten werden nur einmal geschrieben, Unbenutztes verschwindet', async () => {
  const store = await richStore();
  const written = [];
  const log = function log(real, value, key) { written.push(key === 'current' ? key : 'blob'); return real.call(this, value, key); };
  await withPut(log, async () => {
    await saveDraft(store.get());
    assertEqual(written.splice(0), ['blob', 'blob', 'blob', 'current']); // zwei PDFs, ein Foto
    store.dispatch({ type: 'setFormValue', name: 'Name', value: 'neu' });
    await saveDraft(store.get());
    assertEqual(written.splice(0), ['current']);
    // Nach dem Laden ebenso.
    const { state } = await loadDraft();
    await saveDraft({ ...state, formValues: {} });
    assertEqual(written.splice(0), ['current']);
  });
  const [first, second] = store.get().pages.filter(({ docId }) => docId === 'pdf-x').map(({ id }) => id);
  for (const pageId of [first, second]) store.dispatch({ type: 'removePage', pageId });
  for (const id of ['el-11', 'el-12']) store.dispatch({ type: 'removeElement', id });
  assertEqual(Object.keys(store.get().images), ['img-1', 'ink-1']);
  await saveDraft(store.get());
  const { state } = await loadDraft();
  assertEqual([Object.keys(state.docs), Object.keys(state.images), (await keys()).length], [['d1'], [], 2]);
  // Rückgängig bringt das angehängte PDF wieder mit.
  for (let i = 0; i < 4; i += 1) store.undo();
  await saveDraft(store.get());
  assertEqual((await loadDraft()).state, store.get());
});

draftTest('Original-Foto: ohne Aufnahmeort gesichert, aufrecht und gleich im Export', async () => {
  const jpeg = afterStart(await makePhoto(60, 40), gpsSegment(6));
  const image = await prepareImage(new File([jpeg], 'f.jpg', { type: 'image/jpeg' }), 'original');
  assertEqual([image.orientation, image.width, image.height, includesBytes(image.bytes, GPS_BYTES)], [6, 40, 60, true]);
  const state = {
    ...await simple(),
    images: { 'img-1': image },
    elements: [{ id: 'el-1', pageId: 'p1', type: 'image', rect: [0, 0, 40, 60], imageId: 'img-1', rotation: 0 }],
  };
  await saveDraft(state);
  const stored = await raw((store) => store.getAll(), 'readonly');
  assertEqual(stored.filter((value) => value instanceof Uint8Array && includesBytes(value, GPS_BYTES)).length, 0);
  const loaded = (await loadDraft()).state;
  const photo = loaded.images['img-1'];
  assertEqual([photo.orientation, readImageHeader(photo.bytes).orientation], [6, 6]);
  // Die Bildschirmfassung dreht nach den Angaben in der Datei.
  const [was, now] = [await previewImage(image, 50), await previewImage(photo, 50)];
  assertEqual([now.width, now.height, now.bytes], [was.width, was.height, was.bytes]);
  assertEqual((await exportPdf(loaded)).bytes, (await exportPdf(state)).bytes);
});

draftTest('Beschädigt oder unbekanntes Format: Fehler mit Code, Verwerfen geht', async () => {
  const good = { ...await simple(), elements: [text] };
  const damages = {
    'Dokument fehlt': async () => {
      const blob = (await keys()).find((key) => key !== 'current');
      await raw((store) => store.delete(blob));
    },
    Formatnummer: (record) => raw((store) => store.put({ ...record, schema: 99 }, 'current')),
    'Seite ohne Dokument': (record) => raw((store) => store.put({ ...record, pages: [{ id: 'p1', docId: 'weg', srcIndex: 0, addRotation: 0 }] }, 'current')),
    'keine Seiten': (record) => raw((store) => store.put({ ...record, pages: [] }, 'current')),
    Unsinn: () => raw((store) => store.put('Unsinn', 'current')),
    'keine Elementliste': (record) => raw((store) => store.put({ ...record, elements: 7 }, 'current')),
    Leeres: () => raw((store) => store.put(null, 'current')),
    Zeitpunkt: ({ savedAt, ...record }) => raw((store) => store.put(record, 'current')),
  };
  for (const [name, damage] of Object.entries(damages)) {
    await saveDraft(good);
    await damage(await raw((store) => store.get('current'), 'readonly'));
    let code = null;
    await loadDraft().catch((error) => { code = error.code; });
    assertEqual(code, 'DRAFT_DAMAGED', name);
    if (['Formatnummer', 'Unsinn', 'Leeres', 'Zeitpunkt'].includes(name)) assertEqual((await draftInfo()).damaged, true, name);
    await clearDraft();
    assertEqual(await loadDraft(), null, name);
  }
});

draftTest('Was sich nicht prüfen lässt, fällt einzeln weg, der Rest bleibt', async () => {
  const photo = { bytes: await makePhoto(60, 40), mime: 'image/jpeg', width: 60, height: 40 };
  const placed = { id: 'el-2', pageId: 'p1', type: 'image', rect: [0, 0, 60, 40], imageId: 'img-1' };
  const good = { ...await simple(), formValues: { Ort: 'Chur' }, elements: [text, placed, distance], images: { 'img-1': photo } };
  const bad = {
    'Leuchtstift ohne Fläche': { id: 'h', pageId: 'p1', type: 'highlight', color: [1, 1, 0] },
    'Wolke ohne Beschriftung': { id: 'c', pageId: 'p1', type: 'cloud', rect: [0, 0, 9, 9], color: [1, 0, 0], width: 1 },
    'unbekanntes Element': { ...text, id: 'n', type: 'neu' },
    'Mass ohne Punkte': { ...distance, id: 'm', points: undefined },
    'Mass mit kaputtem Massstab': { ...distance, id: 'm', scale: { ratio: 0, calibrated: false } },
    'Mass mit unbekannter Einheit': { ...distance, id: 'm', unit: 'km' },
    'Strecke ohne Massstab': { ...distance, id: 'm', scale: undefined },
    'Strecke mit einem Punkt': { ...distance, id: 'm', points: [[10, 10]] },
    'Strecke mit drei Punkten': { ...distance, id: 'm', points: [[10, 10], [200, 10], [200, 90]] },
    'Seite gibt es nicht': { ...text, id: 's', pageId: 'p9' },
    'Bild gibt es nicht': { ...placed, id: 'b', imageId: 'weg' },
    nichts: null,
  };
  for (const [name, element] of Object.entries(bad)) {
    await saveDraft(good);
    const record = await raw((store) => store.get('current'), 'readonly');
    await raw((store) => store.put({ ...record, elements: [element, ...record.elements] }, 'current'));
    const { state, dropped } = await loadDraft();
    assertEqual([state, dropped], [good, 1], name);
  }
  // Fehlen die Daten eines Bilds oder seine Angaben, fällt weg, was es zeigt.
  for (const change of [
    async ({ images }) => raw((store) => store.delete(images['img-1'].blob)),
    async (record) => raw((store) => store.put({ ...record, images: { 'img-1': { ...record.images['img-1'], width: 'breit' } } }, 'current')),
  ]) {
    await saveDraft(good);
    await change(await raw((store) => store.get('current'), 'readonly'));
    const { state, dropped } = await loadDraft();
    assertEqual([state.elements, state.images, dropped], [[text, distance], {}, 1]);
    await clearDraft();
  }
  await saveDraft(good);
  assertEqual((await loadDraft()).dropped, 0);
});

draftTest('Die Datenbank von vor dem Zwischenstand behält ihre Unterschriften', async () => {
  // Angelegt wie von der bisherigen App.
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('signatures', { keyPath: 'id' });
    request.result.createObjectStore('draft');
  };
  const db = await done(request);
  const record = { id: 'u-alt', created: 1, name: 'Unterschrift', strokes: [[[0, 0], [1, 1]]], color: [0, 0, 0], pen: 0.01, width: 250, height: 80 };
  await done(db.transaction('signatures', 'readwrite').objectStore('signatures').add(record));
  db.close();
  await saveDraft(await simple());
  assertEqual(await listSignatures(), [record]);
  const { id: _, created, ...fresh } = record;
  await saveSignature(fresh);
  await clearDraft();
  assertEqual((await listSignatures()).length, 2);
});

draftTest('Nur ein Tab hält den Zwischenstand', async () => {
  assertEqual(await claimDraft(), true);
  assertEqual(await claimDraft(), false);
  releaseDraft();
  assertEqual(await claimDraft(), true);
  releaseDraft();
  releaseDraft(); // ohne Wirkung
});

draftTest('Eine hängende Transaktion wird abgebrochen, danach geht es weiter', async () => {
  await saveDraft(await simple());
  const { get } = IDBObjectStore.prototype;
  // Hält die Transaktion mit immer neuen Anfragen offen.
  let hanging = true;
  IDBObjectStore.prototype.get = function endless(key) {
    const spin = () => { if (hanging) get.call(this, key).onsuccess = spin; };
    spin();
    return get.call(this, key);
  };
  const realTimeout = window.setTimeout;
  window.setTimeout = (fn, ms, ...rest) => realTimeout(fn, ms > 5000 ? 300 : ms, ...rest);
  try {
    await assertThrows(() => draftInfo(), 'antwortet nicht');
  } finally {
    window.setTimeout = realTimeout;
    IDBObjectStore.prototype.get = get;
    hanging = false;
  }
  assertEqual((await draftInfo()).name, 'a.pdf');
  await saveSignature({ name: 'U', strokes: [], color: [0, 0, 0], pen: 0.01, width: 1, height: 1 });
  assertEqual((await listSignatures()).length, 1);
});

test('Entwurf behält den Massstab der Seite', async () => {
  const store = createStore(createState(await makeTextPdf(2), 'Plan.pdf', 2));
  store.dispatch({ type: 'setPageScale', pageId: 'p2', scale: { ratio: 98.7, calibrated: true } });
  const { record, blobs } = packDraft(store.get());
  assertEqual(record.pages[1].scale, { ratio: 98.7, calibrated: true });
  // Wie aus dem Speicher: mit Zeitpunkt, ohne gemeinsame Objekte.
  const stored = JSON.parse(JSON.stringify({ ...record, savedAt: 1 }));
  const loaded = new Map([...blobs].map(([key, read]) => [key, read()]));
  const { state, dropped } = unpackDraft(stored, loaded);
  assertEqual(dropped, 0);
  assertEqual(state.pages, store.get().pages);
  assert(!Object.hasOwn(state.pages[0], 'scale'), 'Seite ohne Massstab bleibt ohne');
});

test('Entwurf: ein kaputter Massstab wird weggelassen, die Seite bleibt', async () => {
  const store = createStore(createState(await makeTextPdf(2), 'Plan.pdf', 2));
  store.dispatch({ type: 'setPageScale', pageId: 'p1', scale: { ratio: 50, calibrated: false } });
  const { record, blobs } = packDraft(store.get());
  const loaded = new Map([...blobs].map(([key, read]) => [key, read()]));
  const broken = [
    { ratio: 0, calibrated: false }, { ratio: -100, calibrated: false }, { ratio: '100', calibrated: false },
    { ratio: null, calibrated: true }, { ratio: 100 }, { ratio: 100, calibrated: 'ja' }, { calibrated: false },
    'x', 100, null, [], {},
  ];
  for (const scale of broken) {
    const stored = JSON.parse(JSON.stringify({ ...record, savedAt: 1 }));
    stored.pages[1].scale = scale;
    const { state, dropped } = unpackDraft(stored, loaded);
    assertEqual(dropped, 0);
    assertEqual([state.pages.length, state.pages[0].scale], [2, { ratio: 50, calibrated: false }], JSON.stringify(scale));
    assert(!Object.hasOwn(state.pages[1], 'scale'), `kaputter Massstab bleibt: ${JSON.stringify(scale)}`);
    assertEqual(state.pages[1], { id: 'p2', docId: 'd1', srcIndex: 0 + 1, addRotation: 0 });
  }
});
