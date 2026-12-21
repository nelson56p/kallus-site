/* Kallus service worker. App shell is network-first and revalidates with the server (cache: 'no-cache'), so a stale HTTP-cached app.js can never be paired with a newer index.html. Token links and other origins are never cached. */
const CACHE = 'kallus-live-v109';
const TOKEN_PATH = /^\/(c|p|auth)(\/|$)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./', './index.html', './app.js?v=d72639b9d2', './app.css?v=d8fa48b3e8', './vendor/qrcode.mjs?v=e3793ea824', './places.mjs?v=65969f86e3'])).then(() => self.skipWaiting()));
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
  // Media redirects (/api/m) and other API calls go straight to the network (v71).
  if (url.pathname.startsWith('/api/')) return;
  // Foreman and passport links carry the secret in the path. Do not cache them or serve a stale copy offline.
  if (TOKEN_PATH.test(url.pathname)) return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  }).catch(() => caches.match(req).then((r) => r || caches.match('./index.html'))));
});
