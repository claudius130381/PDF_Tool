// Rückgängig/Wiederholen in der Oberfläche und die Warnung beim Schliessen.

// Verbindet die beiden Knöpfe; die zurückgegebene Funktion wechselt den Speicher.
export function bindHistory({ undo, redo }) {
  let store = null;
  let unsubscribe = () => {};
  const update = () => {
    undo.disabled = !store?.canUndo();
    redo.disabled = !store?.canRedo();
  };
  undo.addEventListener('click', () => store?.undo());
  redo.addEventListener('click', () => store?.redo());
  update();
  return (next) => {
    unsubscribe();
    store = next;
    unsubscribe = store.subscribe(update);
    update();
  };
}

// Cmd+Z und Umschalt+Cmd+Z (auch mit Ctrl).
export function historyShortcut(event, store) {
  if (!store || !(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'z') return;
  if (event.target.closest?.('input, textarea, select, dialog, [contenteditable]')) return;
  event.preventDefault();
  if (event.shiftKey) store.redo();
  else store.undo();
}

// Für beforeunload.
export function warnWhenDirty(event, store) {
  if (!store?.get().dirty) return;
  event.preventDefault();
  event.returnValue = ''; // ältere Browser
}
