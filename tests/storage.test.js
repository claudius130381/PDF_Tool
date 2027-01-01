import { test, assertEqual, assertThrows } from './runner.js';
import { useDatabase, listSignatures, saveSignature, deleteSignature } from '../js/storage.js';

// Eigene Datenbank: gemerkte Unterschriften der App bleiben unberührt.
const DB = 'pdfwerkzeug-test-storage';

const done = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

test('Unterschrift speichern, listen, löschen', async () => {
  await done(indexedDB.deleteDatabase(DB));
  useDatabase(DB);
  try {
    assertEqual(await listSignatures(), []);
    const record = { name: 'Unterschrift', strokes: [[[0, 0], [1, 1]]], color: [0, 0, 0], pen: 0.01, width: 250, height: 80 };
    const first = await saveSignature(record);
    const second = await saveSignature({ ...record, name: 'Kürzel' });
    const listed = await listSignatures();
    assertEqual(listed.map(({ id, name }) => [id, name]), [[first, 'Unterschrift'], [second, 'Kürzel']]);
    const { id, created, ...stored } = listed[0];
    assertEqual(stored, record);
    await deleteSignature(first);
    assertEqual((await listSignatures()).map((item) => item.id), [second]);

    const db = await done(indexedDB.open(DB));
    const layout = [db.version, [...db.objectStoreNames], db.transaction('signatures').objectStore('signatures').keyPath];
    db.close();
    assertEqual(layout, [1, ['draft', 'signatures'], 'id']);
  } finally {
    useDatabase('pdfwerkzeug');
    await done(indexedDB.deleteDatabase(DB));
  }
});

// Ersetzt indexedDB.open, solange body läuft.
async function withOpen(fake, body) {
  const real = IDBFactory.prototype.open;
  IDBFactory.prototype.open = fake;
  try {
    await body();
  } finally {
    IDBFactory.prototype.open = real;
  }
}

test('Blockiertes Öffnen wird abgelehnt', async () => {
  const fake = () => {
    const request = {};
    setTimeout(() => request.onblocked?.());
    return request;
  };
  await withOpen(fake, () => assertThrows(() => listSignatures(), 'blockiert'));
});

test('Öffnen ohne Antwort wird nach ein paar Sekunden abgelehnt', async () => {
  await withOpen(() => ({}), () => assertThrows(() => listSignatures(), 'antwortet nicht'));
});
