// Zwischenstand: sichert von selbst und bietet den letzten Stand beim Start an.
//
// Nur ein Tab hält den Zwischenstand (claimDraft). Ein zweiter sichert, löscht
// und bietet nichts an. Gehalten wird er nur, solange ein Dokument offen ist oder
// ein Angebot wartet: ein vergessener Tab auf der Startseite stört keinen. Solange
// ein gefundener Stand nicht wiederhergestellt oder verworfen ist, wird er nicht
// überschrieben.
import { saveDraft, loadDraft, draftInfo, clearDraft, claimDraft, releaseDraft } from './storage.js';
import { damaged, draftSizes } from './draftformat.js';
import { openPdf } from './viewer.js';
import { MSG } from './messages.js';

const DELAY = 2000; // ms nach der letzten Änderung
const SOON = 300; // ms, wenn grosse Daten dazukamen: im Hintergrund bliebe dafür kaum Zeit
const MAX_WAIT = 15_000; // ms nach der ersten ungesicherten Änderung
const RETRY = 30_000; // ms nach einem gescheiterten Sichern
// Ab so vielen neuen Byte kostet jeder Versuch spürbar Speicher und Zeit: scheitert
// er, wird er nicht endlos wiederholt.
const HEAVY = 20e6;
const TRIES = 3; // so oft, wenn nicht der Platz fehlt (das kann vorübergehen)
const backoff = (failures) => Math.min(1000 * 2 ** (failures - 1), RETRY);

const dateTime = new Intl.DateTimeFormat('de-CH', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

// Nur was pdf.js selbst für ungültig erklärt oder pdf-lib nicht lesen kann, ist
// sicher verloren. Alles andere (Speicher knapp: RangeError, Worker nicht geladen)
// kann beim nächsten Mal gelingen.
const isInvalid = ({ code, cause }) => (code === 'NOT_PDF' && cause?.name === 'InvalidPDFException')
  || (code === 'UNSAVABLE' && cause?.name !== 'RangeError');

// { state, pdfs: Map docId -> Ergebnis von openPdf, dropped } (dropped wie bei
// loadDraft). Fotoseiten werden aus den vollen Fotos angezeigt: ihre kleinere
// Bildschirmfassung ist nicht gesichert.
// Wirft mit code 'DRAFT_DAMAGED', wenn ein neuer Versuch sicher nichts nützt.
export async function openDraft() {
  const draft = await loadDraft();
  if (!draft) throw damaged('verschwunden');
  const { state, dropped } = draft;
  const pdfs = new Map();
  try {
    for (const [docId, { bytes }] of Object.entries(state.docs)) {
      pdfs.set(docId, await openPdf(bytes, { keepSource: docId === 'd1' }));
    }
    if (state.pages.some(({ docId, srcIndex }) => !(srcIndex < pdfs.get(docId).pageCount))) throw damaged('Seite fehlt');
    return { state, pdfs, dropped };
  } catch (error) {
    for (const { pdf } of pdfs.values()) pdf.destroy();
    throw isInvalid(error) ? damaged(error) : error;
  }
}

// root: das Band aus index.html. commit() übernimmt offene Eingaben,
// onNotice(text) zeigt eine Mitteilung, onRestore() stellt mit openDraft wieder her.
// Liefert:
//   ready              erfüllt nach dem ersten Versuch, einen Zwischenstand zu finden
//   offered()          wartet einer auf die Entscheidung des Benutzers?
//   watch(store, { restored })  ab jetzt dieses Dokument sichern
//   release()          es ist kein Dokument mehr offen
//   flush()            sofort sichern
export function createDrafts(root, { commit, onNotice, onRestore }) {
  const part = (selector) => root.querySelector(selector);
  const told = new Set();
  let store = null;
  let unsubscribe = () => {};
  let stored = null; // der zuletzt gesicherte Zustand; null: von diesem Dokument nichts
  let owner = false;
  let elsewhere = false; // hält ihn ein anderer Tab?
  let checked = false; // wissen wir, was schon gespeichert war? Gilt nur, solange owner gilt
  let misses = 0; // gescheiterte Versuche, das herauszufinden
  let claimTimer = 0;
  let uncleared = 0; // gescheiterte Versuche zu löschen
  let clearTimer = 0;
  let offer = null; // { name, savedAt, damaged, failed }
  let failing = false;
  let heavy = null; // zuletzt gescheitertes grosses Sichern: { key, left: Versuche übrig }
  let timer = 0;
  let due = 0; // wann timer abläuft
  let since = null; // Zeitpunkt der ersten ungesicherten Änderung

  const unsaved = () => Boolean(store?.get().dirty) && store.get() !== stored;

  const blobsOf = (state) => [...draftSizes(state).keys()].join();

  // Aussichtslos, bis andere Dokumente oder Bilder zu sichern sind.
  const hopeless = () => heavy?.left === 0 && blobsOf(store.get()) === heavy.key;

  // Merkt sich nach einem gescheiterten Sichern, ob sich ein weiteres lohnt.
  function remember(state, full) {
    const present = stored ? draftSizes(stored) : new Map();
    let size = 0;
    for (const [key, bytes] of draftSizes(state)) if (!present.has(key)) size += bytes;
    const key = blobsOf(state);
    const left = heavy?.key === key ? heavy.left : TRIES;
    heavy = size > HEAVY ? { key, left: full ? 0 : left - 1 } : null;
  }

  // --- Eines nach dem andern ---

  const wanted = new Set();
  let running = null;

  async function work() {
    for (;;) {
      const job = [claim, clear, save].find((one) => wanted.delete(one));
      if (!job) break;
      await job().catch((error) => console.warn(error));
    }
    if (owner && !store && !offer && uncleared === 0) {
      // Nichts zu schützen. Bis zum nächsten Dokument kann ein anderer Tab etwas
      // hinterlassen: danach ist neu nachzusehen.
      owner = false;
      checked = false;
      releaseDraft();
    }
    running = null;
  }

  function wake(job) {
    wanted.add(job);
    running ??= work();
    return running;
  }

  function tell(text) {
    if (told.has(text)) return;
    told.add(text);
    onNotice(text);
  }

  // --- Das Band: das Angebot und was gilt, solange es gilt ---

  function render() {
    const notes = [];
    if (elsewhere) notes.push(MSG.DRAFT_OTHER_TAB);
    if (offer?.failed) notes.push(MSG.DRAFT_NOT_READ);
    if (offer && store) notes.push(MSG.DRAFT_WAITING);
    const note = notes.join(' ');
    // Unverändertes nicht neu setzen, sonst liest es der Screenreader wieder vor.
    if (part('#draft-note').textContent !== note) part('#draft-note').textContent = note;
    part('#draft-offer').hidden = !offer;
    part('#draft-text').textContent = offer && (offer.damaged
      ? MSG.DRAFT_DAMAGED : MSG.DRAFT_FOUND(dateTime.format(offer.savedAt)));
    part('#draft-name').textContent = offer?.name ?? '';
    part('#draft-actions').hidden = !offer;
    part('#draft-restore').hidden = Boolean(offer?.damaged);
    root.hidden = !offer && notes.length === 0;
  }

  // Gehört der Zwischenstand diesem Tab, und was hinterliess ein früherer? Gelingt
  // das nicht, wird es in wachsenden Abständen wiederholt.
  async function claim() {
    if (checked) return;
    clearTimeout(claimTimer);
    let problem = null;
    try {
      owner ||= await claimDraft();
      elsewhere = !owner;
      if (owner) {
        offer = await draftInfo();
        checked = true;
        misses = 0;
      }
    } catch (error) {
      console.warn(error);
      problem = unsaved() ? MSG.DRAFT_UNAVAILABLE : MSG.DRAFT_NOT_CHECKED;
    }
    render();
    if (checked) {
      if (unsaved() && !offer) wake(save);
      return;
    }
    misses += 1;
    if (problem && (misses > 1 || unsaved())) tell(problem);
    claimTimer = setTimeout(() => wake(claim), backoff(misses));
  }

  part('#draft-restore').addEventListener('click', async () => {
    const buttons = root.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    try {
      await onRestore();
    } catch (error) {
      console.warn(error);
      if (offer) offer = { ...offer, ...(error.code === 'DRAFT_DAMAGED' ? { damaged: true, failed: false } : { failed: true }) };
      render();
    }
    for (const button of buttons) button.disabled = false;
  });

  part('#draft-discard').addEventListener('click', () => {
    offer = null;
    render();
    wake(clear);
    if (unsaved()) schedule();
  });

  // --- Sichern und löschen ---

  // Löscht, was zu keinem ungespeicherten Dokument mehr gehört.
  async function clear() {
    clearTimeout(clearTimer);
    if (!checked || offer || stored) {
      uncleared = 0;
      return;
    }
    try {
      await clearDraft();
      uncleared = 0;
    } catch (error) {
      console.warn(error);
      uncleared += 1;
      clearTimer = setTimeout(() => wake(clear), backoff(uncleared));
    }
  }

  async function save() {
    if (!checked || !unsaved() || offer || hopeless()) return;
    const saving = store;
    const state = saving.get();
    let problem = null;
    try {
      if (!await saveDraft(state)) problem = MSG.DRAFT_FAILED;
    } catch (error) {
      console.warn(error);
      problem = MSG.DRAFT_UNAVAILABLE;
    }
    // Inzwischen gespeichert oder ein anderes Dokument: das Löschen wartet schon.
    if (store !== saving || !saving.get().dirty) return;
    failing = problem !== null;
    if (failing) {
      tell(problem);
      remember(state, problem === MSG.DRAFT_FAILED);
    } else {
      stored = state;
      heavy = null;
    }
    if (!unsaved()) return;
    stop();
    schedule();
  }

  function stop() {
    clearTimeout(timer);
    timer = 0;
    since = null;
  }

  function flush() {
    stop();
    if (uncleared > 0) wake(clear);
    if (unsaved() && !offer) wake(checked ? save : claim);
    return running;
  }

  // Nach einem Fehler seltener. Weitere Änderungen schieben weder das noch das
  // Sichern neuer Dokumente und Fotos hinaus.
  function schedule() {
    if (hopeless()) return;
    const now = performance.now();
    const state = store.get();
    if (heavy?.left === 0) {
      heavy = null; // anderes zu sichern als damals: von vorn
      failing = false;
    }
    since ??= now;
    const large = state.docs !== stored?.docs || state.images !== stored?.images;
    let at = Math.min(now + DELAY, since + MAX_WAIT);
    if (large) at = now + SOON;
    if (failing) at = now + RETRY;
    if (timer && (large || failing)) at = Math.min(at, due);
    clearTimeout(timer);
    due = at;
    timer = setTimeout(flush, at - now);
  }

  const leave = () => {
    try {
      commit();
    } finally {
      flush();
    }
  };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') leave();
    else if (!checked) wake(claim);
  });
  window.addEventListener('pagehide', leave);

  // Vom bisherigen Dokument ist nichts mehr zu sichern.
  function detach() {
    unsubscribe();
    unsubscribe = () => {};
    stop();
    store = null;
    stored = null;
    failing = false;
    heavy = null;
    render();
  }

  return {
    ready: wake(claim),
    offered: () => offer !== null,
    flush,

    release() {
      detach();
      if (offer) return;
      // Liegt noch ein Stand da, obwohl sein Dokument zu ist (das nächste liess
      // sich nicht anzeigen), wird er wieder angeboten.
      checked = false;
      wake(claim);
    },

    watch(opened, { restored = false } = {}) {
      detach();
      store = opened;
      stored = restored ? store.get() : null;
      offer = null;
      render();
      if (!checked) wake(claim);
      if (!restored) wake(clear);
      unsubscribe = store.subscribe((state) => {
        if (state.dirty) {
          schedule();
          return;
        }
        stop(); // gespeichert
        stored = null;
        wake(clear);
      });
    },
  };
}
