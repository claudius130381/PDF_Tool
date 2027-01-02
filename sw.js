// Service Worker: hält die Programmdateien für den Betrieb ohne Internet bereit.
// Er kennt nur die Dateien der Liste. Dokumente, Fotos und Unterschriften kommen
// hier nie vorbei, und fremde Adressen werden nie angefragt.
//
// VERSION und PRECACHE schreibt tools/release.py. Nicht von Hand ändern.
const VERSION = 40;
const PRECACHE = {
  'css/app.css': 'sha256-YZ0Ti9v70EK6giUdaMj83sXQGX9xGzA0u5a5iUOe3l8=',
  'icons/apple-touch-icon.png': 'sha256-IWXx5b786Ir80Gcc5tKubs9omaIkTvVOBYIsANGH3tE=',
  'icons/icon-192.png': 'sha256-kxy0/gM3vKFJ7Fh3WmxAVaGZNJA3M2zsf7gFw4yWpY8=',
  'icons/icon-512.png': 'sha256-4YHuWdv8BHZAJBY4QIl0JvswGG+0zoeOEKy+hTMEBzM=',
  'icons/icon-maskable-512.png': 'sha256-YuCHLXTfFE3fHwPbG8gj1saJr26zLfMm281ZkBLgBh0=',
  'icons/logo.svg': 'sha256-1S5Hi0/DdfDfbUz1FTG8xp38YUZkevzGD7/p+4/v75E=',
  'index.html': 'sha256-4topfW6WjX6Z5hYUzFyPLZRzZhvoUq3r177GNfSt0Bo=',
  'js/append.js': 'sha256-V8UMqsCsDEN8+jxfyIqV/lAsSdK1iR9siQv37PGCqJc=',
  'js/cloudlabel.js': 'sha256-hKrAhlutDD3PitVX3kn0tiUtrLyvd+kbFnzxPCoVeWw=',
  'js/cloudpath.js': 'sha256-OckeKa/IPH/tq3OF/3KDpMPDHJhED29z+iedsIXwxXY=',
  'js/coords.js': 'sha256-nnT9AMW/XBJ7PW8F44XjBD7TjTjwrvq+9cDxBdj2Gs4=',
  'js/draft.js': 'sha256-U7KAYjq8GZdtky9q3SXq1iOw/R3YxHY7+1JlqTujM8Y=',
  'js/draftformat.js': 'sha256-i/I/g6vdHmc1gm9xL5eZOtssnzrRmpyaENaqmc3sIok=',
  'js/exif.js': 'sha256-OXNBFsciDtRdQXgUsu+AuDFFkmqOuHEXa7vlC2lsIvE=',
  'js/export/content.js': 'sha256-48/uBp3xk3JQNdJiFBU95RE3l6y8OsRlGsbXZdUB464=',
  'js/export/elements.js': 'sha256-h7ypHUp/3TRDgZWR+MTtT3QoKiorCPeIPNMNTtoX1f4=',
  'js/export/font.js': 'sha256-0LP0A0zrdxMTiP7DIpiyx+XlgCurlTbLXm72UNxhUe8=',
  'js/export/forms.js': 'sha256-6TNzRQ2MNnFlHHvj9VMBiU8ijxnE8ZMCAso3tztjXts=',
  'js/export/images.js': 'sha256-EbdgSsfmKVUWNxajHMHoQ45nuRVb6DBLUyYrbD/Gy6A=',
  'js/export/index.js': 'sha256-LWMeTmLnQ72rfRdnCt25KUajKE2vxD+FLUthOIwl/ls=',
  'js/export/isolate.js': 'sha256-bnnDqzbC7gWjbHx5DGa77YS9deH37GWvace6eFmUwg4=',
  'js/export/measure.js': 'sha256-jl/zC8BkLts6y2LkvXxckSC8dKG1rW2OTxcEyvrqnXE=',
  'js/export/pages.js': 'sha256-Wz8UnR+LH1NhMPd9VgC9Owl4Zz+ZC1ce8fYDmhCKTmk=',
  'js/export/pdfops.js': 'sha256-ZCvGHeBWFWsz5NIHodvSJcP/LyX4cRzxiFqU2/1q6Uo=',
  'js/export/prune.js': 'sha256-MIkcEj1H2bioymM7Z9BDKECpRQzfSVLDidHJ5uzfaK4=',
  'js/export/roundtrip.js': 'sha256-rrY7OwsDkE4rUlNwUUFXca6xtGoIZUW4+NeKuEnSP2Q=',
  'js/forms.js': 'sha256-t6Tle+egQM+Ke4QymDCVpXBy8EO1Y+wIWsVi8DtJImM=',
  'js/geometry.js': 'sha256-CIZgV55HSSMmpSabvztGOAG4LafxnTvbDUZ8ovk3xNo=',
  'js/history.js': 'sha256-Gup0/l2l5832v2ea2VDnlgPVeM9Wr1Tyn7TAWK4ovzk=',
  'js/hit.js': 'sha256-PPPkAVSq0MlpY1wtXxK0KigCcVJ3zmpZJbI5Jp4svKw=',
  'js/images.js': 'sha256-SLxXOgsthK3BbgaZB6mUqw0XaxwVLlxdpd2eks0+c/c=',
  'js/ink.js': 'sha256-aNRcIsmyzR/Z0aXyXf1xFipOulesr1DJ76mRyLr4BeQ=',
  'js/loupe.js': 'sha256-hGTTrge1GkIh8bGPSEwTpB24cFcBknYTGkDJDCjbDAk=',
  'js/main.js': 'sha256-zCJ2Sf45pcZZiO2Kzt3vG6NqJ1V/SLW2YX4LB48DbB4=',
  'js/measure.js': 'sha256-inDcHlJP6/GSM66LZTlEM2GyQ2I71UTnH3dykq7xIXo=',
  'js/messages.js': 'sha256-ZPqMLSwuG6Myl1kOsrDq/zHtcFvql80QIWjXpaqXx7I=',
  'js/model.js': 'sha256-7tUOD850giZBpwx41BuX1v7uX5HHPU3kevicXbDuw58=',
  'js/offline.js': 'sha256-uGkh5l56wdrWc/fnb8sDPDRCgQp0Rbprhh/+WunhuVw=',
  'js/overlay.js': 'sha256-0FJeoy5lkvm05O9PctpfTLWKyOG7g0Jz6ofqZ8EKFs8=',
  'js/pagespanel.js': 'sha256-eS3uhH12m+R8JpGK/A24lbR5aexsCLmjLHmRAfqun1k=',
  'js/photopages.js': 'sha256-aWTpdIydhZZLBzth/ZCdCBtalwIpo5kp2oMrj4izZ1I=',
  'js/photosheet.js': 'sha256-KmiGIeISyK2sTffQPJKsaWIcdZ7WKGcLEKUnkqJerdw=',
  'js/place.js': 'sha256-kWdHNLdLkPpgAOwTwAOW9FNlIbKR8GuOQ0IMkUCvvhM=',
  'js/planlines.js': 'sha256-Sip/joNhwo7s7SnunDuOz27q4tRYgJS/v8BJF5VXEXs=',
  'js/pointpick.js': 'sha256-6Plf4BzreCv85F4o1tJDl4ADLTI2LuTmRqu1v7Uo19U=',
  'js/previews.js': 'sha256-NvOQsicyoekZvQV4yLiDpniF3ov3qHOox6GX18ER+MM=',
  'js/renderplan.js': 'sha256-fv8smUlkVLVSjYfJ4V2hqSVMaH20j/N1IGlh8ZKr9LI=',
  'js/save.js': 'sha256-WM5i3GlLQBiEdsWoxg4WMk+B0FUnzMO54HTg1Pcb2M0=',
  'js/savesheet.js': 'sha256-JZZDthnq/tWHGjLq1hkt6OzsZQvk7Gup739CEw+Qcx8=',
  'js/scalesheet.js': 'sha256-w1edvOgpbhjjZei+OFth+rXH7rD+1StItSTiIlTroUc=',
  'js/sigphoto.js': 'sha256-9ovZFPqo/mQHKmLCv9BsrXgdNBkDfOXmXO1FoggqwzE=',
  'js/snap.js': 'sha256-2m5pBWSe3iXDsHufg2bY4tgyTTt3yg2CRC958T2ooto=',
  'js/storage.js': 'sha256-z1xFyWu5rsGHJdEfIr2GKwlSZ9xUJlWE6EwxogZCTKU=',
  'js/svg.js': 'sha256-bNucFjPuCnBmiZ4aO+Mh31/gw/hXR5pXNsN3bA7ReAk=',
  'js/textgeometry.js': 'sha256-M8LcUjQtZgmviBIMhuzJ5pVTzL75PmC4hjBaH/zWcgY=',
  'js/toolbar.js': 'sha256-UgI4zj9UpY4yv9J6L7fgaQmHD2bUa4JRO8UAxgFN3JM=',
  'js/tools/cloud.js': 'sha256-JUZSWUKI4qPsZts+qrD0DZC07neIHmO5w4OWMm1oSU8=',
  'js/tools/markup.js': 'sha256-6/0ZOklgcrAHDkbnjlY26f0hw9z59FN8huH4H17Xhpo=',
  'js/tools/measure.js': 'sha256-uKKhPCVS9gU8bhO+0MY/VivHqQgQ0QRJk/1woduALX0=',
  'js/tools/note.js': 'sha256-27+/XMi8SYYEd86zTzTYz33nYqmKIA69/oT1yuXAeM0=',
  'js/tools/photo.js': 'sha256-fskPlb+jmEvKSXr/HBX0Gv1VeVmTmGnHNhmEzDmFUmw=',
  'js/tools/shapes.js': 'sha256-rHVn9gaGRZQ/saOiIStM9WSXOmh2rJPyFKkupGlvrMM=',
  'js/tools/signature.js': 'sha256-kYbbNt4vhg9vNcC2pRFnoSkbqwjtJm/wxsZbQhrMONw=',
  'js/tools/text.js': 'sha256-sy9H87TLPglCh1Jh/CAxB+Gg7iM5DzUCWIHXqq09DHI=',
  'js/turn.js': 'sha256-6o9u6phrsOW/cm5SfK3Lxp1s/YEXC792iEmzBGVpstg=',
  'js/viewer.js': 'sha256-rXtvTNiiFujS5yhO899/Sf4sVpoyj3zdMIpfCHeI8qE=',
  'manifest.webmanifest': 'sha256-levvBaHsY+/sSt3rlAYdDrRfJ4hfgq0/YHY9q2RAsRA=',
  'vendor/pdf-lib/pdf-lib.esm.min.js': 'sha256-csBS2XtNXZ+mzb3LetcJ8D1N2xEiOQyzr+uk2IZR2Wk=',
  'vendor/pdfjs/pdf.min.mjs': 'sha256-ROxvARAn7nd5E4a2bBSHal/CniC/BDPAfGcm//chK3I=',
  'vendor/pdfjs/pdf.worker.min.mjs': 'sha256-vYiAUXiibHKduMAQeltjDLkA7AcPTYx1KaPkVTCv1B0=',
};

const PREFIX = 'pdfwerkzeug-'; // dieselbe Adresse kann noch andere Apps haben
// Kurze Prüfsumme der Liste (FNV-1a): Andere Dateien kommen nie in den Cache, aus
// dem die laufende Version liest, auch wenn VERSION einmal gleich bleibt.
const LIST_HASH = [...JSON.stringify(PRECACHE)]
  .reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0, 0x811c9dc5).toString(16);
const CACHE = `${PREFIX}v${VERSION}-${LIST_HASH}`;
const ROOT = new URL('./', self.location.href);
// Beim Entwickeln zuerst das Netz, sonst sähe man dort Änderungen nicht.
const NETWORK_FIRST = ['localhost', '127.0.0.1'].includes(ROOT.hostname);

const addressOf = (path) => new URL(path, ROOT).href;

// Ganz oder gar nicht: Fehlt eine Datei oder ist sie nicht von dieser Version
// (integrity), bleibt die alte Version, und der Browser versucht es später wieder.
self.addEventListener('install', (event) => {
  const requests = Object.entries(PRECACHE)
    .map(([path, integrity]) => new Request(addressOf(path), { cache: 'no-cache', integrity }));
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(requests)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((names) => Promise.all(names
    .filter((name) => name.startsWith(PREFIX) && name !== CACHE)
    .map((name) => caches.delete(name)))));
});

// Kommt von js/offline.js, wenn der Benutzer „Neu laden“ gewählt hat.
self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

// Der Pfad in PRECACHE oder null.
function fileFor({ method, mode, url }) {
  const { origin, pathname, search } = new URL(url);
  if (method !== 'GET' || origin !== ROOT.origin || !pathname.startsWith(ROOT.pathname)) return null;
  if (search && mode !== 'navigate') return null;
  const path = pathname.slice(ROOT.pathname.length) || 'index.html';
  return Object.hasOwn(PRECACHE, path) ? path : null;
}

async function respond(request, path) {
  const cached = () => caches.match(addressOf(path), { cacheName: CACHE, ignoreVary: true });
  if (!NETWORK_FIRST) return await cached() ?? fetch(request);
  try {
    return await fetch(request, { cache: 'no-cache' });
  } catch (error) {
    const response = await cached();
    if (!response) throw error;
    return response;
  }
}

// Was nicht in der Liste steht, geht unverändert seinen Weg.
self.addEventListener('fetch', (event) => {
  const path = fileFor(event.request);
  if (path) event.respondWith(respond(event.request, path));
});
