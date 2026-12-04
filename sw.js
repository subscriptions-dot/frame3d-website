/* Frame3D site service worker: after the first visit the site opens from this device.
   GitHub Pages lets browsers keep files for 10 minutes only; after that every file was asked for again.
   - pages (HTML): from the network, so a new version shows at once; from here when offline or slow (2.5 s)
   - scripts and styles with ?v=: kept as they are (a new build has a new ?v=); old builds are dropped
   - pictures and models: shown from here at once, refreshed in the background
   - three.js, GSAP, fonts from their CDNs: versioned, kept */
const VER = '20261204103821', CACHE = 'f3d-site';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  const c = await caches.open(CACHE);
  for (const r of await c.keys()){ const v = new URL(r.url).searchParams.get('v'); if (v && v !== VER && new URL(r.url).origin === location.origin) await c.delete(r); }
  await self.clients.claim();
})()));
const CDN = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;
async function put(req, res){ if (res && (res.ok || res.type === 'opaque')){ const c = await caches.open(CACHE); await c.put(req, res.clone()); } return res; }
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url), same = url.origin === location.origin;
  if (!same && !CDN.test(req.url)) return;
  if (req.mode === 'navigate'){
    e.respondWith((async () => {
      const net = fetch(req).then(r => put(req, r));
      const slow = new Promise(r => setTimeout(r, 2500));
      try { const r = await Promise.race([net, slow.then(() => caches.match(req, { ignoreSearch: true }))]); if (r) return r; return await net; }
      catch { return (await caches.match(req, { ignoreSearch: true })) || (await caches.match('./')) || Response.error(); }
    })());
    return;
  }
  if (!same || url.searchParams.has('v')){   // versioned: the cached copy is the right one
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(n => put(req, n))));
    return;
  }
  // pictures, models and other unversioned files: from here at once, refreshed in the background
  e.respondWith(caches.match(req).then(r => {
    const n = fetch(req).then(x => put(req, x)).catch(() => r);
    if (r){ e.waitUntil(n); return r; }
    return n;
  }));
});
