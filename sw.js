/* Kallus service worker v146.
 * - Content-hashed (?v=...) and vendored static assets are cache-first (instant 0ms cold launch).
 * - HTML shell uses network-with-fast-cache-fallback (450ms race) + background refresh so iOS PWA never stalls.
 * - Supabase, /api/*, and token paths (/c/*, /p/*, /auth/*) always bypass Cache Storage.
 */
const CACHE = 'kallus-live-v146';
const TOKEN_PATH = /^\/(c|p|auth)(\/|$)/;
const IMMUTABLE_EXT = /\.(?:png|webp|jpg|jpeg|svg|ico|woff2?)$/i;
const PRECACHE = [
  './',
  './index.html',
  './licensing-rules.js?v=45f75e360d',
  './app.js?v=6de4bbeb56',
  './app.css?v=cfcdcbc393',
  './vendor/supabase-js.mjs',
  './vendor/qrcode.mjs?v=e3793ea824',
  './places.mjs?v=65969f86e3',
  // v134: self-hosted brand fonts, so offline / installed-app launches keep the same typography
  './fonts/inter-latin-wght-normal.woff2',
  './fonts/lora-latin-wght-normal.woff2',
  './fonts/lora-latin-wght-italic.woff2',
  './fonts/ibm-plex-mono-latin-400-normal.woff2',
  './fonts/ibm-plex-mono-latin-500-normal.woff2',
  './fonts/ibm-plex-mono-latin-700-normal.woff2',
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

// v123: Web Push. Payload is JSON { title, body, url, tag } from the kallus-push Edge Function.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { try { d = { body: e.data.text() }; } catch { d = {}; } }
  const title = (d && d.title) || 'Kallus';
  const url = (d && typeof d.url === 'string' && d.url.startsWith('/')) ? d.url : '/#/notifications';
  e.waitUntil(self.registration.showNotification(title, {
    body: (d && d.body) || 'You have a new notification on Kallus',
    icon: '/icon-192.png',
    badge: '/favicon-32.png',
    tag: (d && d.tag) || undefined,
    renotify: !!(d && d.tag),
    data: { url },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const path = (e.notification.data && e.notification.data.url) || '/#/notifications';
  const target = new URL(path, self.location.origin);
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const mine = wins.filter((c) => { try { return new URL(c.url).origin === self.location.origin; } catch { return false; } });
    const c = mine.find((w) => w.focused) || mine[0];
    if (c) {
      try { await c.focus(); } catch {}
      // Hash-only navigation keeps the running app state; tell the page, and fall back to navigate().
      try { c.postMessage({ type: 'kallus-push-open', url: target.href }); } catch {}
      if ('navigate' in c && new URL(c.url).pathname !== target.pathname) { try { await c.navigate(target.href); } catch {} }
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});
self.addEventListener('pushsubscriptionchange', (e) => {
  e.waitUntil((async () => {
    try {
      const old = e.oldSubscription || null;
      const key = (e.newSubscription && e.newSubscription.options && e.newSubscription.options.applicationServerKey)
        || (old && old.options && old.options.applicationServerKey) || null;
      let sub = e.newSubscription || null;
      if (!sub && key) sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of wins) c.postMessage({ type: 'kallus-push-resub', old: old ? old.endpoint : null, subscription: sub ? sub.toJSON() : null });
    } catch {}
  })());
});
