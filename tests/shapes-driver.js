// Bedient die App für die Tests von Formen und Bemerkungen; Seiten sind leeres A4.
import { openInApp, pointer, until } from './app-driver.js';
import { makeTransform } from '../js/coords.js';
import { PDFDocument, PDFName, degrees } from '../vendor/pdf-lib/pdf-lib.esm.min.js';

export async function blankPdf(rotation = 0) {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]).setRotation(degrees(rotation));
  return doc.save();
}

// Die gespeicherten Anmerkungen als { subtype, L, Rect, InkList, Contents, … }.
export async function savedAnnots(bytes) {
  const doc = await PDFDocument.load(bytes);
  const annots = doc.getPage(0).node.Annots();
  const plain = (value) => {
    if (value?.asArray) return value.asArray().map(plain);
    if (value?.asNumber) return value.asNumber();
    if (value?.decodeText) return value.decodeText();
    return value;
  };
  return Array.from({ length: annots?.size() ?? 0 }, (_, i) => {
    const dict = annots.lookup(i);
    const result = {};
    for (const key of ['Subtype', 'Rect', 'L', 'LE', 'C', 'InkList', 'Contents', 'T']) {
      result[key] = plain(dict.lookup(PDFName.of(key)));
    }
    result.width = dict.lookup(PDFName.of('BS'))?.lookup(PDFName.of('W'))?.asNumber();
    return result;
  });
}

export function driver(app, { pointerType = 'mouse', rotation = 0 } = {}) {
  const { doc, win } = app;
  const $ = (selector) => doc.querySelector(selector);
  const all = (selector) => [...doc.querySelectorAll(selector)];
  const pageBox = () => $('.page').getBoundingClientRect();
  const transform = () => {
    const box = pageBox();
    const size = rotation % 180 ? 842 : 595;
    return makeTransform({ box: [0, 0, 595, 842], rotation, scale: box.width / size });
  };
  const a = {
    ...app, $, all, pageBox,
    hand: pointer(app, { pointerType }),
    scale: () => transform().scale,
    // PDF-Punkt -> Fensterkoordinaten.
    at(x, y) {
      const box = pageBox();
      const [sx, sy] = transform().toScreen([x, y]);
      return [box.left + sx, box.top + sy];
    },
    tool: (name) => $(`[data-tool="${name}"]`).click(),
    option: (label) => $(`.tool-options [aria-label="${label}"]`).click(),
    elements: () => all('.overlay .element'),
    selected: () => $('.overlay .selection') !== null,
    draw(from, to, init = {}) {
      if (!init.shiftKey) return a.hand.drag(a.at(...from), a.at(...to));
      const target = doc.elementFromPoint(...a.at(...from));
      const send = (type, at) => target.dispatchEvent(new win.PointerEvent(type, {
        bubbles: true, clientX: at[0], clientY: at[1], pointerType, pointerId: 1, isPrimary: true,
        button: type === 'pointermove' ? -1 : 0, ...init,
      }));
      send('pointerdown', a.at(...from));
      send('pointermove', a.at(...to));
      send('pointerup', a.at(...to));
      return a.hand;
    },
    async save({ flatten = false } = {}) {
      let saved = null;
      win.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (data) => { saved = data; }, close: async () => {} }) });
      $('#save').click();
      if (flatten) $('#flatten').click();
      await until(() => !$('#save-confirm').disabled, 'vorbereitet');
      $('#save-confirm').click();
      await until(() => !$('#save-sheet').open, 'Blatt zu');
      return new Uint8Array(saved);
    },
    annots: async () => savedAnnots(await a.save()),
    undo: () => $('#undo').click(),
    canUndo: () => !$('#undo').disabled,
  };
  return a;
}

export async function inApp(body, { width = 1000, height = 1700, rotation = 0, ...options } = {}) {
  const app = await openInApp(await blankPdf(rotation), { width, height });
  try {
    await body(driver(app, { rotation, ...options }));
  } finally {
    app.remove();
  }
}
