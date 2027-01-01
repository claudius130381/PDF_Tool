// Speichern: Ablauf und das Blatt mit Dateiname und „Endgültig einbetten“.
//
// Speichern-Dialog und Teilen brauchen einen frischen Klick, der während eines
// langen Exports verfällt. Deshalb wird exportiert, sobald das Blatt offen ist,
// und der Klick auf „Speichern“ legt nur noch die fertigen Bytes ab.
import { exportPdf } from './export/index.js';
import { outputName, saveBytes, downloadBytes, savesBySharing } from './save.js';
import { MSG } from './messages.js';

const IO = { exportPdf, saveBytes, downloadBytes, savesBySharing };

// prepared: { state, flatten, bytes, warnings }. Ruft saveBytes noch im selben
// Aufruf, ohne vorheriges await. Liefert { result, warnings }; result ist
// zusätzlich 'stale', wenn sich das Dokument seit dem Export geändert hat.
// Nur wenn die Datei wirklich abgelegt wurde, gilt der Stand als gespeichert.
export async function performSave(store, prepared, io = IO) {
  const { state, bytes, warnings } = prepared;
  if (store.get() !== state) return { result: 'stale', warnings: [] };
  const result = await io.saveBytes(bytes, outputName(state.docs.d1.name));
  if (result === 'cancelled') return { result, warnings: [] };
  // Was während des Speicherns geändert wurde, steht nicht in der Datei.
  if (store.get() === state) store.dispatch({ type: 'markSaved' });
  return { result, warnings };
}

// dialog: das <dialog> aus index.html. onDone(texts) nach dem Speichern mit den
// anzusagenden Meldungen, onError(error) nach dem Schliessen.
export function createSaveSheet(dialog, { onDone, onError }, io = IO) {
  const part = (selector) => dialog.querySelector(selector);
  const confirm = part('#save-confirm');
  const flatten = part('#flatten');
  const status = part('#save-status');
  const instead = part('#save-download'); // wenn geteilt wird, sonst nur nach einer Verweigerung
  let store = null;
  let unsubscribe = () => {};
  let opening = 0; // zählt die Öffnungen des Blatts
  let job = 0; // nur der jüngste Export gilt
  let prepared = null;
  let busy = false;
  let sharing = false;

  function show(text, ready, refused = false) {
    status.textContent = text;
    instead.hidden = !refused && !sharing;
    instead.disabled = !ready;
    confirm.disabled = !ready;
    flatten.disabled = busy;
  }

  // Alles vergessen, was zum offenen Blatt gehört.
  function release() {
    unsubscribe();
    unsubscribe = () => {};
    job += 1;
    prepared = null;
  }

  function dismiss() {
    release();
    dialog.close();
  }

  async function prepare() {
    job += 1;
    const mine = job;
    const state = store.get();
    const options = { flatten: flatten.checked };
    prepared = null;
    show(MSG.PREPARING, false);
    try {
      const { bytes, warnings } = await io.exportPdf(state, options);
      if (mine !== job) return;
      prepared = { state, ...options, bytes, warnings };
      show('', true);
      if (dialog.ownerDocument.activeElement === dialog) confirm.focus();
    } catch (error) {
      if (mine !== job) return;
      dismiss();
      onError(error);
    }
  }

  // Legt die fertigen Bytes mit put (saveBytes oder downloadBytes) ab.
  async function deliver(put) {
    if (!prepared || prepared.state !== store.get() || prepared.flatten !== flatten.checked) {
      prepare();
      return;
    }
    const saving = store;
    const mine = opening;
    const name = outputName(prepared.state.docs.d1.name);
    const pending = performSave(saving, prepared, { saveBytes: put }); // sofort, noch im Klick
    busy = true;
    show('', false);
    try {
      const { result, warnings } = await pending;
      if (store !== saving) return; // inzwischen wurde ein anderes PDF geöffnet
      if (mine === opening) dismiss();
      if (result === 'cancelled' || result === 'stale') return;
      onDone(result === 'downloaded' ? [`${MSG.DOWNLOADED}${name}`, ...warnings] : warnings);
    } catch (error) {
      if (store !== saving) return;
      // Verweigert: Blatt und Bytes bleiben, der nächste Klick zählt neu.
      if (error.code === 'REFUSED') {
        if (mine === opening && prepared) show(MSG.TAP_AGAIN, true, true);
        return;
      }
      if (mine === opening) dismiss();
      onError(error);
    } finally {
      busy = false;
      flatten.disabled = false;
    }
  }

  confirm.addEventListener('click', () => deliver(io.saveBytes));
  instead.addEventListener('click', () => deliver(io.downloadBytes));

  flatten.addEventListener('change', prepare);
  part('#save-cancel').addEventListener('click', dismiss);
  // Auch Escape. Das Ereignis kommt verzögert: das Blatt kann wieder offen sein.
  dialog.addEventListener('close', () => { if (!dialog.open) release(); });

  return {
    open(next) {
      release();
      store = next;
      opening += 1;
      busy = false;
      sharing = io.savesBySharing();
      flatten.checked = false;
      part('#save-name').textContent = outputName(store.get().docs.d1.name);
      dialog.showModal();
      dialog.focus(); // sonst bekäme der Schalter den Fokusrahmen
      // markSaved nach dem Speichern darf keinen neuen Export auslösen.
      unsubscribe = store.subscribe((state) => {
        if (!busy && state !== prepared?.state) prepare();
      });
      prepare();
    },
    close() {
      store = null;
      dismiss();
    },
  };
}
