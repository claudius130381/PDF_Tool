// Datenmodell der App: reiner Zustand, Aktionen und Rückgängig/Wiederholen.
// Zustände werden nie verändert, jede Aktion liefert neue Objekte. Die Bytes
// von Dokumenten und Bildern werden dabei nie kopiert.

const HISTORY_LIMIT = 100;

let idCounter = 0;

// Auch über ein Neuladen hinweg eindeutig (gespeicherte Zwischenstände).
export function newId(prefix) {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

function newPage(id, docId, srcIndex) {
  return { id, docId, srcIndex, addRotation: 0 };
}

export function createState(bytes, name, pageCount) {
  return {
    docs: { d1: { bytes, name } },
    pages: Array.from({ length: pageCount }, (_, i) => newPage(`p${i + 1}`, 'd1', i)),
    elements: [],
    formValues: {},
    images: {},
    dirty: false,
  };
}

function codedError(code, message) {
  return Object.assign(new Error(`${code}: ${message}`), { code });
}

function pageIndex(state, pageId) {
  const index = state.pages.findIndex((page) => page.id === pageId);
  if (index < 0) throw codedError('UNKNOWN_PAGE', `Seite ${pageId} gibt es nicht`);
  return index;
}

function withScale(state, pageId, scale) {
  const index = pageIndex(state, pageId);
  return state.pages.with(index, { ...state.pages[index], scale: { ...scale } });
}

const hasElement = (state, id) => state.elements.some((el) => el.id === id);

// Je Aktionstyp: (state, action) -> geänderte Felder, oder null, wenn nichts zu tun ist.
const REDUCERS = {
  addElement: (state, { element }) => ({ elements: [...state.elements, element] }),

  updateElement: (state, { id, patch }) => (hasElement(state, id)
    ? { elements: state.elements.map((el) => (el.id === id ? { ...el, ...patch } : el)) }
    : null),

  removeElement: (state, { id }) => (hasElement(state, id)
    ? { elements: state.elements.filter((el) => el.id !== id) }
    : null),

  setFormValue: (state, { name, value }) => ({ formValues: { ...state.formValues, [name]: value } }),

  addImage: (state, { id, image }) => ({ images: { ...state.images, [id]: image } }),

  rotatePage: (state, { pageId, by }) => {
    const index = pageIndex(state, pageId);
    const page = state.pages[index];
    const addRotation = (page.addRotation + by + 360) % 360;
    return { pages: state.pages.with(index, { ...page, addRotation }) };
  },

  // Massstab der Seite: { ratio, calibrated }. Schon gesetzte Masse behalten ihren.
  setPageScale: (state, { pageId, scale }) => ({ pages: withScale(state, pageId, scale) }),

  // Wie setPageScale, dazu übernehmen ihn die Masse der Seite, die mit dem
  // bisherigen Massstab der Seite gemessen sind.
  correctPageScale: (state, { pageId, scale }) => {
    const before = state.pages[pageIndex(state, pageId)].scale;
    const follows = (el) => el.pageId === pageId && el.type === 'measure'
      && before !== undefined && el.scale?.ratio === before.ratio;
    return {
      pages: withScale(state, pageId, scale),
      elements: state.elements.map((el) => (follows(el) ? { ...el, scale: { ...scale } } : el)),
    };
  },

  removePage: (state, { pageId }) => {
    const index = pageIndex(state, pageId);
    if (state.pages.length === 1) {
      throw codedError('LAST_PAGE', 'Die letzte Seite kann nicht gelöscht werden');
    }
    return {
      pages: state.pages.toSpliced(index, 1),
      elements: state.elements.filter((el) => el.pageId !== pageId),
    };
  },

  // toIndex ist die Position der Seite nach dem Verschieben.
  movePage: (state, { pageId, toIndex }) => {
    const index = pageIndex(state, pageId);
    if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= state.pages.length) {
      throw codedError('BAD_INDEX', `Zielposition ${toIndex} gibt es nicht`);
    }
    const rest = state.pages.toSpliced(index, 1);
    return { pages: rest.toSpliced(toIndex, 0, state.pages[index]) };
  },

  appendDoc: (state, { docId, bytes, name, pageCount, afterPageId }) => {
    if (Object.hasOwn(state.docs, docId)) {
      throw codedError('DUPLICATE_DOC', `Dokument ${docId} gibt es schon`);
    }
    const at = pageIndex(state, afterPageId) + 1;
    const added = Array.from({ length: pageCount }, (_, i) => newPage(newId('p'), docId, i));
    return {
      docs: { ...state.docs, [docId]: { bytes, name } },
      pages: state.pages.toSpliced(at, 0, ...added),
    };
  },
};

// Aufeinanderfolgende Aktionen mit gleichem action.coalesceKey bilden einen
// einzigen Rückgängig-Schritt (Ziehen, Tippen).
export function createStore(initialState) {
  let state = initialState;
  let past = [];
  let future = [];
  let lastKey = null;
  const listeners = new Set();

  const publish = (next) => {
    state = next;
    for (const listener of [...listeners]) listener(state);
  };

  return {
    get: () => state,

    dispatch(action) {
      // Speichern ist kein Rückgängig-Schritt und lässt redo bestehen.
      if (action.type === 'markSaved') {
        lastKey = null;
        publish({ ...state, dirty: false });
        return;
      }
      if (!Object.hasOwn(REDUCERS, action.type)) {
        throw codedError('UNKNOWN_ACTION', `Aktion ${action.type} gibt es nicht`);
      }
      const changes = REDUCERS[action.type](state, action);
      if (changes === null) return;
      const next = { ...state, ...changes, dirty: true };
      const key = action.coalesceKey ?? null;
      if (key === null || key !== lastKey) {
        past.push(state);
        if (past.length > HISTORY_LIMIT) past.shift();
      }
      future = [];
      lastKey = key;
      publish(next);
    },

    undo() {
      if (past.length === 0) return;
      future.push(state);
      lastKey = null;
      publish({ ...past.pop(), dirty: true });
    },

    redo() {
      if (future.length === 0) return;
      past.push(state);
      lastKey = null;
      publish({ ...future.pop(), dirty: true });
    },

    // Gehört das Dokument zum Stand oder kann es mit undo/redo zurückkommen?
    holdsDoc: (docId) => [state, ...past, ...future].some(({ docs }) => Object.hasOwn(docs, docId)),

    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,

    // Gibt die Funktion zum Abmelden zurück.
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
