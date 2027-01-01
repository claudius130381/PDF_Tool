// Was auf diesem Gerät bleibt (IndexedDB): gemerkte Unterschriften, später der
// Zwischenstand (Store „draft“). Nichts davon verlässt den Browser.

import { newId } from './model.js';

const VERSION = 1;
let database = 'pdfwerkzeug';
let lastCreated = 0; // auch zwei in derselben Millisekunde behalten ihre Reihenfolge

// Nur für Tests: sie dürfen die gemerkten Unterschriften nicht anfassen.
export function useDatabase(name) {
  database = name;
}

const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(database, VERSION);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('signatures', { keyPath: 'id' });
    request.result.createObjectStore('draft');
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

// Eine Anfrage in eigener Transaktion; fertig erst, wenn diese abgeschlossen ist.
// Die Verbindung bleibt nicht offen.
async function signatures(mode, ask) {
  const db = await open();
  try {
    const transaction = db.transaction('signatures', mode);
    const request = ask(transaction.objectStore('signatures'));
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    return request.result;
  } finally {
    db.close();
  }
}

// Älteste zuerst.
export async function listSignatures() {
  const all = await signatures('readonly', (store) => store.getAll());
  return all.sort((a, b) => a.created - b.created);
}

// record: { name, strokes, color, pen, width, height }, siehe ink.js. Liefert die id.
export async function saveSignature(record) {
  const id = newId('u'); // anders als randomUUID auch ohne https
  lastCreated = Math.max(Date.now(), lastCreated + 1);
  await signatures('readwrite', (store) => store.add({ ...record, id, created: lastCreated }));
  return id;
}

export async function deleteSignature(id) {
  await signatures('readwrite', (store) => store.delete(id));
}
