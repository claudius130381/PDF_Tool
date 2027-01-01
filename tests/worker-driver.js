// Der echte sw.js in einer nachgebauten Umgebung, und Dateien der App am Cache vorbei.
export const ROOT = new URL('../', import.meta.url);
export const load = (path) => fetch(new URL(path, ROOT), { cache: 'no-store' });
export const text = async (path) => (await load(path)).text();
export const source = await text('sw.js');

// code: der Text von sw.js. base: Adresse der App. online: Pfad -> Antwort des Netzes; fehlt sie, ist es offline.
export function worker({ base = 'https://example.test/PDF_Tool/', online = {}, code = source } = {}) {
  const listeners = {};
  const stores = new Map();
  const asked = [];
  const calls = [];
  const key = (request) => (typeof request === 'string' ? request : request.url ?? request.href);
  const scope = {
    location: new URL('sw.js', base),
    addEventListener: (type, listener) => { listeners[type] = listener; },
    skipWaiting: () => { calls.push('skipWaiting'); },
  };
  const caches = {
    async open(name) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name);
      return { addAll: async (requests) => { for (const r of requests) { asked.push(r); store.set(key(r), `Cache: ${key(r)}`); } } };
    },
    match: async (request, { cacheName }) => stores.get(cacheName)?.get(key(request)),
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const net = async (request) => {
    calls.push(`Netz: ${key(request)}`);
    const path = key(request).slice(base.length);
    if (!(path in online)) throw new TypeError('offline');
    return online[path];
  };
  class FakeRequest {
    constructor(url, init) { Object.assign(this, { url: String(url), ...init }); }
  }
  const { VERSION, PRECACHE, CACHE } = new Function('self', 'caches', 'fetch', 'Request', `${code}\nreturn { VERSION, PRECACHE, CACHE };`)(
    scope, caches, net, FakeRequest,
  );
  const fire = async (type, init = {}) => {
    let waiting = null;
    listeners[type]({ ...init, waitUntil: (p) => { waiting = p; }, respondWith: (p) => { waiting = p; } });
    return waiting === null ? 'nicht zuständig' : waiting;
  };
  const get = (path, init = {}) => fire('fetch', {
    request: { url: new URL(path, base).href, method: 'GET', mode: 'cors', ...init },
  });
  return { VERSION, PRECACHE, CACHE, stores, asked, calls, fire, get, base };
}
