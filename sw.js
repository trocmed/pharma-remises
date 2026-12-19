// Service worker : met en cache l'application pour qu'elle s'ouvre hors connexion.
const CACHE = "remises-v2-proto";
const FICHIERS = ["./", "index.html", "css/styles.css", "js/app.js", "js/calc.js", "data/nomenclature.json", "manifest.webmanifest"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FICHIERS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((cles) => Promise.all(cles.filter((c) => c !== CACHE).map((c) => caches.delete(c)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  e.respondWith(
    caches.match(e.request).then((r) => r || fetch(e.request).catch(() => caches.match("index.html")))
  );
});
