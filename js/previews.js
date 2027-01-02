// Bildschirmfassungen der Fotos auf den Seiten: verkleinert, erst erzeugt, wenn
// die Seite des Fotos in die Nähe des sichtbaren Ausschnitts kommt, und wieder
// freigegeben, wenn sie weit weg ist. Immer nur eines zur Zeit.
// Beobachtet wird die Seite, nicht das Foto: Safari meldet ein gedrehtes
// SVG-<image> nie als sichtbar.
import { previewImage } from './images.js';

const MAX_SIDE = 1600; // px

// root: der scrollende Bereich; getImage(imageId) -> Foto oder undefined.
export function createPreviews(root, getImage) {
  const wanted = new Map(); // <image> -> { imageId, page }
  const onPage = new Map(); // Seite -> ihre <image>
  const near = new Set(); // Seiten in der Nähe des Sichtbaren
  const shown = new Map(); // imageId -> { nodes, url }, was gerade in der Nähe ist
  let queue = Promise.resolve();

  async function load(imageId, entry) {
    const image = shown.get(imageId) === entry && getImage(imageId);
    if (!image?.bytes) return;
    const { bytes, mime } = await previewImage(image, MAX_SIDE);
    if (shown.get(imageId) !== entry) return; // inzwischen weit weg
    entry.url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    for (const node of entry.nodes) node.setAttribute('href', entry.url);
  }

  function enter(node) {
    const { imageId } = wanted.get(node);
    let entry = shown.get(imageId);
    if (!entry) {
      entry = { nodes: new Set(), url: null };
      shown.set(imageId, entry);
      const mine = entry;
      queue = queue.then(() => load(imageId, mine)).catch((error) => console.warn(error));
    }
    entry.nodes.add(node);
    if (entry.url) node.setAttribute('href', entry.url);
  }

  function leave(node) {
    const { imageId } = wanted.get(node);
    const entry = shown.get(imageId);
    node.removeAttribute('href');
    if (!entry?.nodes.delete(node) || entry.nodes.size > 0) return;
    if (entry.url) URL.revokeObjectURL(entry.url);
    shown.delete(imageId);
  }

  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (!onPage.has(target)) continue;
      if (isIntersecting) near.add(target);
      else near.delete(target);
      for (const node of onPage.get(target)) (isIntersecting ? enter : leave)(node);
    }
  }, { root, rootMargin: '100% 0px' });

  function forget(node) {
    const { page } = wanted.get(node);
    leave(node);
    wanted.delete(node);
    onPage.get(page).delete(node);
    if (onPage.get(page).size > 0) return;
    onPage.delete(page);
    near.delete(page);
    observer.unobserve(page);
  }

  return {
    // Hält href des SVG-<image> aktuell, solange page (das Element seiner Seite)
    // in der Nähe ist. Bei jedem Zeichnen aufrufen: die Seite kann wechseln.
    watch(node, imageId, page) {
      if (wanted.get(node)?.page === page) return;
      if (wanted.has(node)) forget(node);
      wanted.set(node, { imageId, page });
      if (!onPage.has(page)) {
        onPage.set(page, new Set());
        observer.observe(page);
      }
      onPage.get(page).add(node);
      if (near.has(page)) enter(node);
    },

    // Das Foto gibt es nicht mehr.
    unwatch(node) {
      if (wanted.has(node)) forget(node);
    },

    destroy() {
      observer.disconnect();
      for (const { url } of shown.values()) if (url) URL.revokeObjectURL(url);
      shown.clear();
    },
  };
}
