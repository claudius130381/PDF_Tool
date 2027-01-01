// Bildschirmfassungen der Fotos auf den Seiten: verkleinert, erst erzeugt, wenn
// das Foto in die Nähe des sichtbaren Ausschnitts kommt, und wieder freigegeben,
// wenn es weit weg ist. Immer nur eines zur Zeit.
import { previewImage } from './images.js';

const MAX_SIDE = 1600; // px

// root: der scrollende Bereich; getImage(imageId) -> Foto oder undefined.
export function createPreviews(root, getImage) {
  const wanted = new WeakMap(); // <image> -> imageId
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
    const imageId = wanted.get(node);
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
    const imageId = wanted.get(node);
    const entry = shown.get(imageId);
    node.removeAttribute('href');
    if (!entry?.nodes.delete(node) || entry.nodes.size > 0) return;
    if (entry.url) URL.revokeObjectURL(entry.url);
    shown.delete(imageId);
  }

  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) (isIntersecting ? enter : leave)(target);
  }, { root, rootMargin: '100% 0px' });

  return {
    // Hält href des SVG-<image> aktuell; einmal je Knoten.
    watch(node, imageId) {
      wanted.set(node, imageId);
      observer.observe(node);
    },

    destroy() {
      observer.disconnect();
      for (const { url } of shown.values()) if (url) URL.revokeObjectURL(url);
      shown.clear();
    },
  };
}
