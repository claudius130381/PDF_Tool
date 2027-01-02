// Fotos: Auswahl, ein Foto auf der Seite und ganze Fotoseiten.
import { newId } from '../model.js';
import { svg } from '../svg.js';
import { openPdf } from '../viewer.js';
import { boundsOf } from '../export/pdfops.js';
import { fitRect } from '../coords.js';
import { turnOf, turnBox, turnAttribute } from '../turn.js';
import { prepareImages, previewImage } from '../images.js';
import { buildPhotoPagesPdf, captionElement, gridCells } from '../photopages.js';
import { createPreviews } from '../previews.js';
import { createPhotoSheet } from '../photosheet.js';
import { MSG } from '../messages.js';
import { stampFor } from '../forms.js';

const PLACE_WIDTH = 240; // pt
// Längste Seite der Fotos in der Bildschirmfassung der Fotoseiten, je Raster.
const SCREEN_SIDE = { 1: 2000, 2: 2000, 4: 1000, 6: 1000 };

// root: der scrollende Bereich; dialog, library, camera: Blatt und Dateifelder
// aus index.html. addDocument(docId, opened) meldet, womit Seiten eines neuen
// Dokuments angezeigt werden (wie openPdf), vor der Aktion appendDoc.
// onDone(text): fertig oder abgebrochen; text nennt unlesbare Dateien.
// fields: wie readFields; die mit kind 'photo' sind Fotorahmen des Formulars.
// Liefert { options, open(), setOption(key), intoFrame(field), destroy() }.
export function createPhotoTool({ viewer, store, overlay, root, dialog, library, camera, fields = [], addDocument, onDone }) {
  const previews = createPreviews(root, (imageId) => store.get().images[imageId]);
  const nodes = new Map(); // id des Elements -> sein <image>; so flackert beim Ziehen nichts

  function picture(el) {
    if (!nodes.has(el.id)) nodes.set(el.id, svg('image'));
    const node = nodes.get(el.id);
    previews.watch(node, el.imageId, viewer.pageElement(el.pageId));
    return node;
  }

  // Gelöschte Fotos geben ihre Bildschirmfassung frei.
  const stopWatching = store.subscribe(({ elements }) => {
    if (nodes.size === 0) return;
    const alive = new Set(elements.map((el) => el.id));
    for (const [id, node] of nodes) {
      if (alive.has(id)) continue;
      previews.unwatch(node);
      nodes.delete(id);
    }
  });

  // Das Foto ist aufrecht und wird wie im Export eingepasst (Vorgabe von SVG).
  overlay.registerDrawer('image', (el, transform) => {
    const area = transform.rectToScreen(el.rect);
    const { left: x, top: y, width, height } = area;
    const node = picture(el);
    const turn = turnOf(el, transform);
    const centre = [x + width / 2, y + height / 2];
    const frame = turnBox(area, turn, centre);
    const place = { x: frame.left, y: frame.top, width: frame.width, height: frame.height };
    for (const [key, value] of Object.entries(place)) node.setAttribute(key, value);
    node.setAttribute('transform', turnAttribute(turn, centre));
    return svg('g', { class: 'photo' },
      svg('rect', { class: 'bounds', x, y, width, height }),
      svg('rect', { class: 'hit', x, y, width, height }),
      node,
      svg('rect', { class: 'photo-blank', x, y, width, height }));
  }, { lockable: true });

  // 240 pt breit um die Mitte des Sichtbaren, aber ganz auf der Seite.
  function placeOnPage(image) {
    const { pageId, center: [x, y] } = viewer.currentPlace();
    const transform = viewer.transformFor(pageId);
    const wanted = PLACE_WIDTH * transform.scale;
    const tall = wanted * (image.height / image.width);
    const shrink = Math.min(1, transform.width / wanted, transform.height / tall);
    const [width, height] = [wanted * shrink, tall * shrink];
    const left = Math.max(0, Math.min(x - width / 2, transform.width - width));
    const top = Math.max(0, Math.min(y - height / 2, transform.height - height));
    const rect = boundsOf([transform.toPdf([left, top]), transform.toPdf([left + width, top + height])]);
    const coalesceKey = newId('photo'); // Bild und Element sind ein Rückgängig-Schritt
    const imageId = newId('img');
    const element = { id: newId('el'), pageId, type: 'image', rect, imageId, rotation: transform.rotation };
    store.dispatch({ type: 'addImage', id: imageId, image, coalesceKey });
    store.dispatch({ type: 'addElement', element, coalesceKey });
    return element.id;
  }

  // Was pdf.js für die Fotoseiten bekommt: dieselben Seiten mit verkleinerten
  // Fotos. Mit den Originalen würde es sie in voller Grösse dekodieren.
  async function screenVersion(images, perPage, full, { signal, steps }) {
    const small = [];
    for (const [i, image] of images.entries()) {
      steps(1)(i, images.length);
      small.push(await previewImage(image, SCREEN_SIDE[perPage]));
      signal.throwIfAborted();
    }
    if (small.every((image, i) => image === images[i])) return full;
    return (await buildPhotoPagesPdf(small.map((image) => ({ image })), perPage, { signal, step: steps(2) })).bytes;
  }

  // Die Fotos stehen im PDF der Fotoseiten, die Bildunterschriften als freie
  // Texte darüber: so bleiben sie änderbar.
  async function addPages(images, captions, perPage, { signal, step }) {
    // Drei Durchgänge: Seiten, kleinere Fotos, Bildschirmfassung.
    const steps = (pass) => (done, total) => step(MSG.PHOTO_PAGES, pass * total + done, 3 * total);
    const items = images.map((image) => ({ image }));
    const { bytes, pageCount } = await buildPhotoPagesPdf(items, perPage, { signal, step: steps(0) });
    signal.throwIfAborted();
    const opened = await openPdf(await screenVersion(images, perPage, bytes, { signal, steps }));
    if (signal.aborted) {
      opened.pdf.destroy();
      throw signal.reason;
    }
    const docId = newId('photos');
    const coalesceKey = newId('photo'); // alles zusammen ist ein Rückgängig-Schritt
    addDocument(docId, opened);
    const { pageId: afterPageId } = viewer.currentPlace();
    store.dispatch({ type: 'appendDoc', docId, bytes, name: 'Fotos', pageCount, afterPageId, coalesceKey });
    const pages = store.get().pages.filter((page) => page.docId === docId);
    const cells = gridCells(perPage);
    images.forEach((image, i) => {
      if (!captions[i]) return;
      const pageId = pages[Math.floor(i / perPage)].id;
      // Die Fotoseiten sind aufrecht gebaut.
      const element = { id: newId('el'), pageId, rotation: 0, ...captionElement(cells[i % perPage], image, captions[i]) };
      store.dispatch({ type: 'addElement', element, coalesceKey });
    });
    viewer.scrollToPage(pages[0].id);
  }

  let placed = null; // eben auf die Seite gesetztes Foto
  let frame = null; // angetippter Fotorahmen: die Auswahl füllt ihn und die folgenden
  let leftover = 0; // Fotos, für die kein Rahmen mehr frei war

  // Der Rahmen und die danach, soweit ihre Seite noch da ist.
  function framesFrom(field) {
    const all = fields.filter((one) => one.kind === 'photo');
    const { pages } = store.get();
    return all.slice(all.indexOf(field)).map((one) => (
      { field: one, rect: one.rect, pageId: pages.find((page) => page.docId === 'd1' && page.srcIndex === one.pageIndex)?.id }
    )).filter(({ pageId }) => pageId);
  }

  // Leert den Rahmen: das Foto darin und der Zeitstempel dazu.
  function clearFrame(field, coalesceKey) {
    const state = store.get();
    const inside = state.elements.filter((el) => el.frame === field.name);
    for (const { id } of inside) store.dispatch({ type: 'removeElement', id, coalesceKey });
    const stamped = inside.length > 0 && fields.some((one) => one.name === field.stamp && one.kind === 'text' && !one.readOnly);
    if (stamped && (state.formValues[field.stamp] ?? '') !== '') {
      store.dispatch({ type: 'setFormValue', name: field.stamp, value: '', coalesceKey });
    }
  }

  // Je Rahmen ein Foto, ganz sichtbar und in der Mitte, samt Zeitstempel im
  // Feld dazu, wenn das Formular eines hat. Das Foto ist an den Rahmen gebunden
  // (frame) und ersetzt, was darin lag. Ein Rückgängig-Schritt.
  function placeInFrames(images, frames) {
    const coalesceKey = newId('photo');
    return images.map((image, i) => {
      const { pageId, rect: box, field } = frames[i];
      const transform = viewer.transformFor(pageId);
      const { left, top, width, height } = transform.rectToScreen(box);
      const [x0, y0, x1, y1] = fitRect(image.width, image.height, [left, top, left + width, top + height]);
      const rect = boundsOf([transform.toPdf([x0, y0]), transform.toPdf([x1, y1])]);
      const imageId = newId('img');
      const element = { id: newId('el'), pageId, type: 'image', rect, imageId, rotation: transform.rotation, frame: field.name };
      clearFrame(field, coalesceKey);
      store.dispatch({ type: 'addImage', id: imageId, image, coalesceKey });
      store.dispatch({ type: 'addElement', element, coalesceKey });
      const stamp = stampFor(field, fields, store.get().formValues);
      if (stamp) store.dispatch({ type: 'setFormValue', ...stamp, coalesceKey });
      return element.id;
    });
  }

  async function insert({ files, captions, quality, target, perPage }, job) {
    const progress = (done, total) => job.step(MSG.PHOTO_STEP(Math.min(done + 1, total), total), done, total);
    const { images, failed } = await prepareImages(files, quality, progress, job);
    job.signal.throwIfAborted();
    const skipped = new Set(failed.map(({ index }) => index));
    if (images.length > 0) {
      if (target === 'frames') {
        const frames = framesFrom(frame);
        leftover = Math.max(0, images.length - frames.length);
        placeInFrames(images.slice(0, frames.length), frames);
      } else if (target === 'page') placed = placeOnPage(images[0]);
      else await addPages(images, captions.filter((_, i) => !skipped.has(i)), perPage, job);
    }
    return failed.map(({ name }) => name);
  }

  const sheet = createPhotoSheet(dialog, {
    insert,
    onClose(text) {
      // mit der Hand lässt sich ein frei gesetztes Foto gleich verschieben
      onDone([text, leftover > 0 && MSG.PHOTO_NO_FRAME(leftover)].filter(Boolean).join(' '));
      if (placed) overlay.select(placed);
      placed = null;
      frame = null;
      leftover = 0;
    },
  });

  const listening = new AbortController();
  const { signal } = listening;
  for (const input of [library, camera]) {
    input.addEventListener('change', () => {
      const files = [...input.files];
      input.value = ''; // dasselbe Foto soll erneut wählbar sein
      sheet.add(files, { framed: Boolean(frame) });
    }, { signal });
  }
  // Gefüllter Rahmen: ersetzen oder entfernen.
  const frameSheet = dialog.ownerDocument.querySelector('#frame-sheet');
  let filled = null;
  frameSheet.querySelector('#frame-cancel').addEventListener('click', () => frameSheet.close(), { signal });
  frameSheet.querySelector('#frame-remove').addEventListener('click', () => {
    clearFrame(filled, newId('photo'));
    frameSheet.close();
  }, { signal });
  frameSheet.querySelector('#frame-replace').addEventListener('click', () => {
    frameSheet.close();
    frame = filled;
    library.click();
  }, { signal });
  dialog.querySelector('#photo-add').addEventListener('click', () => library.click(), { signal });
  dialog.querySelector('#photo-capture').addEventListener('click', () => camera.click(), { signal });

  return {
    options: {},
    open() { // braucht einen frischen Klick
      frame = null;
      library.click();
    },
    setOption(key) {
      frame = null;
      (key === 'capture' ? camera : library).click();
    },
    // Fotos wählen, die diesen Rahmen und die folgenden füllen.
    // Ist er schon gefüllt: fragen, ob ersetzen oder entfernen.
    intoFrame(field) {
      if (store.get().elements.some((el) => el.frame === field.name)) {
        filled = field;
        frameSheet.showModal();
        return;
      }
      frame = field;
      library.click();
    },
    destroy() {
      listening.abort();
      stopWatching();
      if (frameSheet.open) frameSheet.close();
      sheet.destroy();
      previews.destroy();
    },
  };
}
