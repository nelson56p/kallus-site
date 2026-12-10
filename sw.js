/* Kallus service worker. App shell is network-first. Token links and other origins are never cached. */
const CACHE = 'kallus-live-v5';
const TOKEN_PATH = /^\/(c|p)(\/|$)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './app.js', './app.css'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Supabase REST, Auth, Storage, and Realtime stay on the network. Never write them to Cache Storage.
  if (url.origin !== location.origin) return;
  // Foreman and passport links carry the secret in the path. Do not cache them or serve a stale copy offline.
  if (TOKEN_PATH.test(url.pathname)) return;
  e.respondWith(fetch(req).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))));
});
