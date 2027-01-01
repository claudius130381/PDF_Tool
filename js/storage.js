// Was auf diesem Gerät bleibt (IndexedDB): gemerkte Unterschriften, später der
// Zwischenstand (Store „draft“). Nichts davon verlässt den Browser.

import { newId } from './model.js';

const VERSION = 1;
const OPEN_TIMEOUT = 4000; // ms; Safari lässt das Öffnen manchmal ohne jede Antwort
let database = 'pdfwerkzeug';
let lastCreated = 0; // auch zwei in derselben Millisekunde behalten ihre Reihenfolge

// Nur für Tests: sie dürfen die gemerkten Unterschriften nicht anfassen.
export function useDatabase(name) {
  database = name;
}

const open = () => new Promise((resolve, reject) => {
  const request = indexedDB.open(database, VERSION);
  let givenUp = false;
  let timer = 0;
  const giveUp = (error) => {
    givenUp = true;
    clearTimeout(timer);
    reject(error);
  };
  timer = setTimeout(() => giveUp(new Error('Speicher antwortet nicht')), OPEN_TIMEOUT);
  request.onupgradeneeded = () => {
    request.result.createObjectStore('signatures', { keyPath: 'id' });
    request.result.createObjectStore('draft');
  };
  request.onsuccess = () => {
    clearTimeout(timer);
    if (givenUp) request.result.close(); // kam zu spät
    else resolve(request.result);
  };
  request.onerror = () => giveUp(request.error);
  request.onblocked = () => giveUp(new Error('Speicher ist blockiert'));
});

// Eine Anfrage in eigener Transaktion; fertig erst, wenn diese abgeschlossen ist.
// Die Verbindung bleibt nicht offen. signal bricht ab, ohne dass etwas bleibt.
async function signatures(mode, ask, signal) {
  const db = await open();
  let cancel = null;
  try {
    signal?.throwIfAborted();
    const transaction = db.transaction('signatures', mode);
    const request = ask(transaction.objectStore('signatures'));
    cancel = () => transaction.abort();
    signal?.addEventListener('abort', cancel);
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    return request.result;
  } finally {
    signal?.removeEventListener('abort', cancel);
    db.close();
  }
}

// Älteste zuerst.
export async function listSignatures() {
  const all = await signatures('readonly', (store) => store.getAll());
  return all.sort((a, b) => a.created - b.created);
}

// record: { name, strokes, color, pen, width, height }, siehe ink.js. Liefert die id.
export async function saveSignature(record, signal) {
  const id = newId('u'); // anders als randomUUID auch ohne https
  lastCreated = Math.max(Date.now(), lastCreated + 1);
  await signatures('readwrite', (store) => store.add({ ...record, id, created: lastCreated }), signal);
  return id;
}

export async function deleteSignature(id) {
  await signatures('readwrite', (store) => store.delete(id));
}
