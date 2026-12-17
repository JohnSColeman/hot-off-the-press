// Service worker: makes Hot Off The Press! work offline.
const CACHE = "hotpress-v30";
const P2P_PATH = new URL("./p2p/", self.registration.scope).pathname;
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./icons/icon.svg",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/icon-maskable-512.png", "./icons/apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  // Only remove this edition's old caches: the own-phone edition (/p2p/) and any other app on this
  // site share the same cache storage, and must not be wiped.
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => /^hotpress-v\d+$/.test(k) && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Web fonts: cache on first use so the game keeps its look offline.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open(CACHE).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // The own-phone edition under ./p2p/ has its own service worker: leave its requests alone.
  if (url.pathname.startsWith(P2P_PATH)) return;
  // App files: network first (so updates arrive), fall back to cache when offline.
  // "no-cache" makes the browser check with the server every time, so a new release is never hidden
  // behind a stale HTTP cache.
  // (A navigation request cannot be re-sent with options, so fetch its URL instead.)
  e.respondWith(fetch(req.url, {cache: "no-cache", credentials: "same-origin"}).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return r;
  }).catch(() => caches.match(req, {ignoreSearch: true}).then(r => r || caches.match("./index.html"))));
});
