// Was auf diesem Gerät bleibt (IndexedDB): gemerkte Unterschriften und der
// Zwischenstand (Store „draft“). Nichts davon verlässt den Browser.

import { newId } from './model.js';
import { packDraft, unpackDraft, describeDraft } from './draftformat.js';

const VERSION = 1;
const OPEN_TIMEOUT = 4000; // ms; Safari lässt das Öffnen manchmal ohne jede Antwort
const TIMEOUT = 10_000; // ms für eine Transaktion ohne grosse Daten
const READ_TIMEOUT = 120_000; // ms für einen ganzen Zwischenstand
const BYTES_PER_MS = 1000; // so langsam darf das Schreiben höchstens sein
const CLAIM_TIMEOUT = 1000; // ms; beim Neuladen gibt die alte Seite erst frei
const CURRENT = 'current'; // Schlüssel des Zwischenstands, siehe draftformat.js
let database = 'pdfwerkzeug';
let lastCreated = 0; // auch zwei in derselben Millisekunde behalten ihre Reihenfolge

// Nur für Tests: sie dürfen nicht anfassen, was die App gemerkt hat.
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

// Eine Transaktion; fertig erst, wenn sie abgeschlossen ist. Die Verbindung bleibt
// nicht offen. signal bricht ab, ohne dass etwas bleibt. ask(store, { abort, allow }) liefert
// die Anfrage, deren Ergebnis zählt; abort(error) macht alles rückgängig. Dauert es
// länger als limit, wird abgebrochen; allow(ms) setzt die Grenze neu.
async function inStore(name, mode, ask, { signal, limit = TIMEOUT } = {}) {
  const db = await open();
  let cancel = null;
  let timer = 0;
  try {
    signal?.throwIfAborted();
    const transaction = db.transaction(name, mode);
    let failure = null;
    let giveUp;
    const late = new Promise((resolve, reject) => { giveUp = reject; });
    const abort = (error) => {
      failure = error;
      transaction.abort();
    };
    const allow = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        giveUp(new Error('Speicher antwortet nicht')); // auch wenn onabort ausbleibt
        try {
          transaction.abort();
        } catch (error) {
          console.warn(error); // eben doch noch fertig geworden
        }
      }, ms);
    };
    allow(limit);
    const request = ask(transaction.objectStore(name), { abort, allow });
    cancel = () => transaction.abort();
    signal?.addEventListener('abort', cancel);
    await Promise.race([late, new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(failure ?? transaction.error);
    })]);
    return request.result;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    db.close();
  }
}

const signatures = (...args) => inStore('signatures', ...args);

// Älteste zuerst.
export async function listSignatures() {
  const all = await signatures('readonly', (store) => store.getAll());
  return all.sort((a, b) => a.created - b.created);
}

// record: { name, strokes, color, pen, width, height }, siehe ink.js. Liefert die id.
export async function saveSignature(record, signal) {
  const id = newId('u'); // anders als randomUUID auch ohne https
  lastCreated = Math.max(Date.now(), lastCreated + 1);
  await signatures('readwrite', (store) => store.add({ ...record, id, created: lastCreated }), { signal });
  return id;
}

export async function deleteSignature(id) {
  await signatures('readwrite', (store) => store.delete(id));
}

// --- Zwischenstand ---

let letGo = null; // gibt die Sperre frei, solange dieser Tab sie hält

// Gehört der Zwischenstand diesem Tab? Wenn ja, bis releaseDraft() oder bis er
// zugeht: der Browser gibt die Sperre dann von selbst frei, auch nach einem
// Absturz. Ohne Web Locks (nur
// über https vorhanden) gilt jeder Tab als der einzige.
export const claimDraft = () => new Promise((resolve) => {
  if (!navigator.locks) {
    resolve(true);
    return;
  }
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), CLAIM_TIMEOUT);
  navigator.locks.request(`${database}-draft`, { signal: giveUp.signal }, () => {
    clearTimeout(timer);
    resolve(true);
    return new Promise((release) => { letGo = release; });
  }).catch((error) => resolve(error.name !== 'AbortError'));
});

export function releaseDraft() {
  letGo?.();
  letGo = null;
}

// Ganz oder gar nicht: In einer Transaktion kommen neue grosse Daten dazu, was
// nichts mehr braucht, verschwindet, und der Eintrag wird ersetzt. false, wenn der
// Speicher nicht reicht; andere Fehler werden geworfen.
export async function saveDraft(state) {
  const { record, blobs } = packDraft(state);
  try {
    await inStore('draft', 'readwrite', (store, { abort, allow }) => {
      const keys = store.getAllKeys();
      keys.onsuccess = () => {
        const present = new Set(keys.result);
        try {
          for (const key of present) if (key !== CURRENT && !blobs.has(key)) store.delete(key);
          let size = 0;
          for (const [key, bytesOf] of blobs) {
            if (present.has(key)) continue;
            const bytes = bytesOf();
            size += bytes.length;
            store.put(bytes, key);
          }
          allow(TIMEOUT + size / BYTES_PER_MS);
          store.put({ ...record, savedAt: Date.now() }, CURRENT);
        } catch (error) {
          abort(error);
        }
      };
      return keys;
    });
    return true;
  } catch (error) {
    if (error?.name === 'QuotaExceededError') return false;
    throw error;
  }
}

// { state, savedAt, dropped } oder null; dropped: so viele Elemente waren unlesbar
// und fehlen. Wirft mit code 'DRAFT_DAMAGED'.
export async function loadDraft() {
  let keys;
  const values = await inStore('draft', 'readonly', (store) => {
    keys = store.getAllKeys();
    return store.getAll();
  }, { limit: READ_TIMEOUT });
  const entries = new Map(keys.result.map((key, i) => [key, values[i]]));
  if (!entries.has(CURRENT)) return null;
  const record = entries.get(CURRENT);
  return { ...unpackDraft(record, entries), savedAt: record.savedAt };
}

// Ohne die grossen Daten zu lesen: { name, savedAt, damaged } oder null.
export async function draftInfo() {
  const record = await inStore('draft', 'readonly', (store) => store.get(CURRENT));
  return record === undefined ? null : describeDraft(record);
}

export async function clearDraft() {
  await inStore('draft', 'readwrite', (store) => store.clear());
}
