// Service worker: de app opent ook zonder (goed) bereik, bijvoorbeeld op de padelbaan.
// App-bestanden: eerst het netwerk (zodat updates direct binnenkomen), bij geen verbinding de bewaarde versie.
// Firebase-bibliotheken en lettertypes: eerst de bewaarde versie (die veranderen niet).
const CACHE = "padel-main-2026-12-18b";
const CORE = ["./", "./index.html", "./app.js", "./i18n.js", "./style.css", "./firebase-config.js",
  "./manifest.webmanifest", "./privacy.html", "./handleiding.html", "./icon-192.png", "./icon-512.png", "./apple-touch-icon.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const withTimeout = (p, ms) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout")), ms); p.then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); }); });

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  const sameScope = url.origin === location.origin && url.pathname.startsWith(new URL(self.registration.scope).pathname);
  const stable = url.hostname === "www.gstatic.com" && url.pathname.startsWith("/firebasejs/")
    || url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
  if (sameScope) {
    e.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        // pagina's (html) altijd bij de server nagaan, niet uit de browsercache; bestanden met ?v= mogen uit de cache
        const page = req.mode === "navigate" || /\.html$|\/$/.test(url.pathname);
        const res = await withTimeout(page ? fetch(req.url, { cache: "no-cache", credentials: "same-origin" }) : fetch(req), page ? 4000 : 8000);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: true })
          || (req.mode === "navigate" ? await cache.match("./index.html") : null);
        if (hit) return hit;
        throw err;
      }
    })());
  } else if (stable) {
    e.respondWith(caches.open(CACHE).then(async cache => {
      const hit = await cache.match(req); if (hit) return hit;
      const res = await fetch(req); if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
      return res;
    }));
  }
});
