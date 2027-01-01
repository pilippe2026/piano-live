/* PIANO LIVE – service worker « cache d'abord ».
   Le code est mis en cache à l'installation de chaque version (nom de cache = version) puis servi tout de suite
   depuis l'appareil : l'application s'ouvre vite et marche hors ligne (le micro et les fichiers MIDI n'ont pas
   besoin du réseau). Une nouvelle version = un nouveau nom de cache : penser à changer CACHE à chaque version. */
const CACHE = 'piano-live-v0.26';
// Moteur de reconnaissance (environ 35 Mo en tout), écoute en direct (20 Mo) et gravure des partitions (8 Mo) : gardé d'une version à l'autre, chargé à la première
// analyse. Changer ce nom seulement si un fichier de vendor/ort, vendor/transkun, vendor/onsets-frames ou vendor/verovio change.
const ENGINE = 'piano-live-moteur-1';
// Sons par défaut du piano (10,8 Mo) et de la guitare (2 Mo) : téléchargés à l'installation, gardés d'une version à l'autre.
// Les autres sons le sont quand on les choisit.
const SOUND = 'piano-live-son-1';
const SAMPLES = ['p', 'f', 'm', 'pp', 'ff'].flatMap((l) => Array.from({ length: 30 }, (_, i) => `./vendor/piano/${l}${21 + i * 3}.mp3`))
  .concat(Array.from({ length: 23 }, (_, i) => `./vendor/piano/r${21 + i * 3}.mp3`))
  .concat(Array.from({ length: 49 }, (_, i) => `./vendor/sounds/acier/f${40 + i}.mp3`));
const CODE = [
  './', './index.html', './manifest.webmanifest',
  './src/app.js', './src/names.js', './src/version.js', './src/midi.js', './src/piano.js', './src/worlds.js', './src/sound.js', './src/tab.js', './src/guitar.js', './src/store.js', './src/family.js', './src/folders.js', './src/pdf.js', './src/rhythm.js', './src/score.js', './src/score-worker.js', './src/transcribe.js',
  './src/engine.js', './src/ai-worker.js', './src/practice.js', './src/follow.js', './src/live.js', './src/live-engine.js', './src/live-worker.js',
  './assets/fonts/outfit-latin-500-normal.woff2',
  './assets/icon-192.png', './assets/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(Promise.all([
    caches.open(CACHE).then((c) => c.addAll(CODE.map((u) => new Request(u, { cache: 'reload' })))),
    // Un son manquant n'empêche pas l'installation : il sera chargé au premier besoin.
    caches.open(SOUND).then((c) => Promise.all(SAMPLES.map(async (u) => (await c.match(u)) || c.add(u).catch(() => {})))),
  ]));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.open(SOUND) // guitares des versions 0.21 à 0.25, remplacées
      .then(async (c) => Promise.all((await c.keys()).filter((r) => /\/vendor\/(guitar|sounds\/folk|sounds\/classique)\//.test(r.url)).map((r) => c.delete(r))))
      .then(() => caches.keys())
      .then((keys) => Promise.all(keys.filter((k) => ![CACHE, ENGINE, SOUND].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  if (req.cache === 'reload') return; // reprise des fichiers par src/version.js : toujours le réseau
  const kept = url.pathname.match(/\/vendor\/(ort|transkun|onsets-frames|verovio|piano|sounds)\//)?.[1];
  if (kept) {
    e.respondWith(caches.open(kept === 'piano' || kept === 'sounds' ? SOUND : ENGINE).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return isolate(hit);
      const res = await fetch(req);
      if (res.ok) e.waitUntil(c.put(req, res.clone()).catch(() => {}));
      return isolate(res);
    }));
    return;
  }
  const nav = req.mode === 'navigate';
  e.respondWith(
    caches.open(CACHE)
      .then((c) => c.match(nav ? './index.html' : req, { ignoreSearch: nav }))
      .then((hit) => hit || fetch(req))
      .then(isolate)
  );
});

// Ces en-têtes, que GitHub Pages ne sait pas envoyer, autorisent le calcul sur plusieurs
// cœurs : l'analyse est environ trois fois plus rapide.
function isolate(res) {
  if (!res.ok || res.type === 'opaque') return res;
  const headers = new Headers(res.headers);
  headers.delete('content-encoding'); headers.delete('content-length'); // le corps est déjà décompressé
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}
