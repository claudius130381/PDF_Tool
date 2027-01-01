// Zwischenstand: sichert von selbst und bietet den letzten Stand beim Start an.
//
// Nur ein Tab hält den Zwischenstand (claimDraft). Ein zweiter sichert, löscht
// und bietet nichts an. Solange ein gefundener Stand nicht wiederhergestellt oder
// verworfen ist, wird er nicht überschrieben.
import { saveDraft, loadDraft, draftInfo, clearDraft, claimDraft } from './storage.js';
import { damaged } from './draftformat.js';
import { openPdf } from './viewer.js';
import { MSG } from './messages.js';

const DELAY = 2000; // ms nach der letzten Änderung
const RETRY = 30_000; // ms nach einem Fehler

const dateTime = new Intl.DateTimeFormat('de-CH', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// { state, pdfs: Map docId -> Ergebnis von openPdf }. Fotoseiten werden aus den
// vollen Fotos angezeigt: ihre kleinere Bildschirmfassung ist nicht gesichert.
export async function openDraft() {
  const draft = await loadDraft();
  if (!draft) throw damaged('verschwunden');
  const { state } = draft;
  const pdfs = new Map();
  try {
    for (const [docId, { bytes }] of Object.entries(state.docs)) pdfs.set(docId, await openPdf(bytes));
    if (state.pages.some(({ docId, srcIndex }) => !(srcIndex < pdfs.get(docId).pageCount))) throw new Error('Seite fehlt');
    return { state, pdfs };
  } catch (error) {
    for (const { pdf } of pdfs.values()) pdf.destroy();
    throw damaged(error);
  }
}

// root: das Band aus index.html. commit() übernimmt offene Eingaben,
// onNotice(text) zeigt eine Mitteilung, onRestore() stellt mit openDraft wieder her.
// Liefert:
//   ready              erfüllt, sobald klar ist, ob es einen Zwischenstand gibt
//   offered()          wartet einer auf die Entscheidung des Benutzers?
//   watch(store, { restored })  ab jetzt dieses Dokument sichern
//   flush()            sofort sichern
export function createDrafts(root, { commit, onNotice, onRestore }) {
  const part = (selector) => root.querySelector(selector);
  const told = new Set();
  let store = null;
  let unsubscribe = () => {};
  let stored = null; // der zuletzt gesicherte Zustand
  let owner = false;
  let checked = false; // wissen wir, was schon gespeichert war?
  let offer = null;
  let failing = false;
  let timer = 0;

  // --- Eines nach dem andern; was wartet, wird vom Neueren ersetzt ---

  let next = null;
  let running = null;

  async function work() {
    while (next) {
      const job = next;
      next = null;
      await job().catch((error) => console.warn(error));
    }
    running = null;
  }

  function enqueue(job) {
    next = job;
    running ??= work();
    return running;
  }

  function tell(text) {
    if (told.has(text)) return;
    told.add(text);
    onNotice(text);
  }

  // --- Das Angebot ---

  function showOffer(info) {
    offer = info;
    root.hidden = !info;
    if (!info) return;
    part('#draft-text').textContent = info.damaged
      ? MSG.DRAFT_DAMAGED : MSG.DRAFT_FOUND(dateTime.format(info.savedAt));
    part('#draft-name').textContent = info.name;
    part('#draft-restore').hidden = info.damaged;
  }

  // Gehört der Zwischenstand diesem Tab? Zeigt dabei an, was ein früherer hinterliess.
  async function claim() {
    if (checked) return true;
    owner ||= await claimDraft();
    if (!owner) return false;
    const info = await draftInfo();
    checked = true;
    if (info) showOffer(info);
    return true;
  }

  part('#draft-restore').addEventListener('click', async () => {
    const buttons = root.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
      await onRestore();
    } catch (error) {
      console.warn(error);
      if (error.code === 'DRAFT_DAMAGED') {
        if (offer) showOffer({ ...offer, damaged: true });
      } else {
        onNotice(MSG.DRAFT_NOT_READ);
      }
    }
    for (const button of buttons) button.disabled = false;
  });

  part('#draft-discard').addEventListener('click', () => {
    showOffer(null);
    enqueue(clear);
    failing = false; // was offen ist, jetzt ohne Aufschub sichern
    if (unsaved()) schedule();
  });

  // --- Sichern und löschen ---

  const unsaved = () => Boolean(store?.get().dirty) && store.get() !== stored;

  async function clear() {
    if (checked && !offer) await clearDraft();
  }

  async function save() {
    if (!unsaved() || offer) return;
    let problem = null;
    try {
      if (!await claim()) problem = MSG.DRAFT_OTHER_TAB;
      else if (offer) return; // eben erst gefunden
      else {
        const state = store.get();
        if (await saveDraft(state)) stored = state;
        else problem = MSG.DRAFT_FAILED;
      }
    } catch (error) {
      console.warn(error);
      problem = MSG.DRAFT_UNAVAILABLE;
    }
    failing = problem !== null;
    if (!failing) return;
    tell(problem);
    schedule();
  }

  function stop() {
    clearTimeout(timer);
    timer = 0;
  }

  function flush() {
    stop();
    return unsaved() && !offer ? enqueue(save) : running;
  }

  // Nach einem Fehler seltener, und weitere Änderungen schieben es nicht hinaus.
  function schedule() {
    if (failing && timer) return;
    stop();
    timer = setTimeout(flush, failing ? RETRY : DELAY);
  }

  const leave = () => {
    commit();
    flush();
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave();
  });
  window.addEventListener('pagehide', leave);

  return {
    ready: enqueue(claim),
    offered: () => offer !== null,
    flush,

    watch(opened, { restored = false } = {}) {
      unsubscribe();
      stop();
      store = opened;
      stored = restored ? store.get() : null;
      showOffer(null);
      if (!restored) enqueue(clear);
      unsubscribe = store.subscribe((state) => {
        if (state.dirty) {
          schedule();
          return;
        }
        stop(); // gespeichert
        enqueue(clear);
      });
    },
  };
}
