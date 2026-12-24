/* PIANO LIVE – service worker « cache d'abord ».
   Le code est mis en cache à l'installation de chaque version (nom de cache = version) puis servi tout de suite
   depuis l'appareil : l'application s'ouvre vite et marche hors ligne (le micro et les fichiers MIDI n'ont pas
   besoin du réseau). Une nouvelle version = un nouveau nom de cache : penser à changer CACHE à chaque version. */
const CACHE = 'piano-live-v0.11';
const CODE = [
  './', './index.html', './manifest.webmanifest',
  './src/app.js', './src/yin.js', './src/midi.js', './src/piano.js', './src/precise.js', './src/transcribe.js', './src/learn.js',
  './vendor/basic-pitch/model.json', './vendor/basic-pitch/group1-shard1of1.bin',
  './assets/fonts/outfit-latin-500-normal.woff2',
  './assets/icon-192.png', './assets/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CODE.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  const nav = req.mode === 'navigate';
  e.respondWith(
    caches.open(CACHE)
      .then((c) => c.match(nav ? './index.html' : req, { ignoreSearch: nav }))
      .then((hit) => hit || fetch(req))
  );
});
