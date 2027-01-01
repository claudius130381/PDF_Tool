// Service Worker anmelden und melden, wenn eine neue Version bereitliegt.
import { MSG } from './messages.js';

const CHECK_EVERY = 60 * 60 * 1000; // ms; die App bleibt auf dem iPhone oft tagelang offen
const PATIENCE = 3000; // ms, so lange darf die neue Version zum Übernehmen brauchen

// Nur https oder der eigene Rechner. Die Testseiten zeigen die App in einem
// Rahmen ohne eigene Adresse (about:srcdoc): dort wird nie angemeldet.
export function canRegister({ protocol, hostname }) {
  return protocol === 'https:' || (protocol === 'http:' && /^(localhost|127\.0\.0\.1|.+\.localhost)$/.test(hostname));
}

// Die neue Version wartet, bis der Benutzer neu lädt oder die App ganz schliesst.
// agree(): darf jetzt neu geladen werden? root: das Band aus index.html.
export function watchUpdates(root, { registration, container, agree, reload, patience = PATIENCE }) {
  const part = (selector) => root.querySelector(selector);
  let reloading = false;
  let controlled = Boolean(container.controller);

  function show() {
    if (reloading) return;
    part('#update-text').textContent = MSG.UPDATE_READY;
    root.hidden = false;
  }
  // Ohne aktive Version ist es die erste Installation.
  const check = () => {
    if (registration.waiting && registration.active) show();
  };
  const follow = (worker) => worker?.addEventListener('statechange', () => {
    if (worker.state === 'installed') check();
  });
  follow(registration.installing);
  registration.addEventListener('updatefound', () => follow(registration.installing));
  // Ein anderer Tab hat die neue Version übernommen: hier läuft noch die alte.
  container.addEventListener('controllerchange', () => {
    if (controlled) show();
    controlled = true;
  });
  check();

  // Erst wenn die neue Version übernommen hat, liefert das Neuladen sie aus.
  const takeOver = (worker) => new Promise((resolve) => {
    worker.addEventListener('statechange', () => {
      if (worker.state === 'activated' || worker.state === 'redundant') resolve();
    });
    setTimeout(resolve, patience);
    worker.postMessage('SKIP_WAITING');
  });

  part('#update-later').addEventListener('click', () => { root.hidden = true; });
  part('#update-reload').addEventListener('click', async () => {
    const button = part('#update-reload');
    button.disabled = true;
    try {
      if (!await agree()) return;
      reloading = true;
      if (registration.waiting) await takeOver(registration.waiting);
      reload();
    } finally {
      reloading = false;
      button.disabled = false;
    }
  });
}

// Ohne Service Worker läuft die App genauso, nur nicht offline.
export async function startOffline(root, { agree }) {
  const container = navigator.serviceWorker;
  if (!container || !canRegister(window.location)) return;
  let registration;
  try {
    registration = await container.register(new URL('../sw.js', import.meta.url), { updateViaCache: 'none' });
  } catch (error) {
    console.warn(error);
    return;
  }
  watchUpdates(root, { registration, container, agree, reload: () => window.location.reload() });
  let checked = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - checked < CHECK_EVERY) return;
    checked = Date.now();
    registration.update().catch(() => {}); // offline
  });
}
