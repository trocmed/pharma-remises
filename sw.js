// Service worker : l'application s'ouvre hors connexion, et reçoit les mises à jour dès qu'elle est en ligne.
// Stratégie « réseau d'abord » : la version en ligne est utilisée ; le cache sert seulement hors connexion.
const CACHE = "remises-v3-proto";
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
    fetch(e.request)
      .then((rep) => {
        const copie = rep.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copie));
        return rep;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});
