/* Kallus service worker v111.
 * - Content-hashed (?v=...) and vendored static assets are cache-first (instant 0ms cold launch).
 * - HTML shell uses network-with-fast-cache-fallback (450ms race) + background refresh so iOS PWA never stalls.
 * - Supabase, /api/*, and token paths (/c/*, /p/*, /auth/*) always bypass Cache Storage.
 */
const CACHE = 'kallus-live-v112';
const TOKEN_PATH = /^\/(c|p|auth)(\/|$)/;
const IMMUTABLE_EXT = /\.(?:png|webp|jpg|jpeg|svg|ico|woff2?)$/i;
const PRECACHE = [
  './',
  './index.html',
  './app.js?v=cfa1b1552d',
  './app.css?v=6daad4adad',
  './vendor/supabase-js.mjs',
  './vendor/qrcode.mjs?v=e3793ea824',
  './places.mjs?v=65969f86e3',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (TOKEN_PATH.test(url.pathname)) return;
  const isHashed = url.searchParams.has('v') || url.pathname.startsWith('/vendor/') || IMMUTABLE_EXT.test(url.pathname);
  if (isHashed) {
    e.respondWith(caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      });
    }));
    return;
  }
  e.respondWith((async () => {
    const cached = (await caches.match(req)) || (req.mode === 'navigate' ? await caches.match('./index.html') : null);
    const netP = fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    });
    if (!cached) return netP.catch(() => caches.match('./index.html'));
    const timeoutP = new Promise((resolve) => setTimeout(() => resolve(null), 450));
    const winner = await Promise.race([netP.catch(() => null), timeoutP]);
    return winner || cached;
  })());
});
