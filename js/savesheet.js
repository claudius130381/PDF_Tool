// Speichern: Ablauf und das Blatt mit Dateiname und „Endgültig einbetten“.
import { exportPdf } from './export/index.js';
import { outputName, saveBytes } from './save.js';

// Liefert { result, warnings }. Nur wenn die Datei wirklich abgelegt wurde,
// gilt der exportierte Stand als gespeichert. Fehler werden weitergereicht.
// wanted() sagt nach dem Export, ob noch gespeichert werden soll.
export async function performSave(store, { flatten = false, wanted = () => true } = {}, io = { exportPdf, saveBytes }) {
  const state = store.get();
  const { bytes, warnings } = await io.exportPdf(state, { flatten });
  if (!wanted()) return { result: 'cancelled', warnings: [] };
  const result = await io.saveBytes(bytes, outputName(state.docs.d1.name));
  if (result === 'cancelled') return { result, warnings: [] };
  // Was während des Speicherns geändert wurde, steht nicht in der Datei.
  if (store.get() === state) store.dispatch({ type: 'markSaved' });
  return { result, warnings };
}

// dialog: das <dialog> aus index.html. onDone(warnings) und onError(error)
// werden nach dem Schliessen gerufen.
export function createSaveSheet(dialog, { onDone, onError }) {
  const part = (selector) => dialog.querySelector(selector);
  const confirm = part('#save-confirm');
  const flatten = part('#flatten');
  let store = null;
  let attempt = 0; // zählt die Öffnungen des Blatts

  part('#save-cancel').addEventListener('click', () => dialog.close());

  confirm.addEventListener('click', async () => {
    const saving = store;
    const mine = attempt;
    // Abbrechen oder Escape während des Exports.
    const wanted = () => dialog.open && mine === attempt;
    confirm.disabled = true;
    try {
      const { result, warnings } = await performSave(saving, { flatten: flatten.checked, wanted });
      if (store !== saving) return; // inzwischen wurde ein anderes PDF geöffnet
      if (mine === attempt) dialog.close();
      if (result !== 'cancelled') onDone(warnings);
    } catch (error) {
      if (store !== saving) return;
      if (mine === attempt) dialog.close();
      onError(error);
    } finally {
      if (mine === attempt) confirm.disabled = false;
    }
  });

  return {
    open(next) {
      store = next;
      attempt += 1;
      confirm.disabled = false;
      flatten.checked = false;
      part('#save-name').textContent = outputName(store.get().docs.d1.name);
      dialog.showModal();
    },
    close() {
      store = null;
      dialog.close();
    },
  };
}
