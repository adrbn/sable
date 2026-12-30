// Réseau d'abord, copie locale si le réseau manque : toujours à jour, et ouvrable hors ligne.
const CACHE = 'sable';
const SHELL = ['./', 'app.js', 'engine.js', 'plate.js', 'read.js', 'dots.js', 'find.js', 'seeker.js', 'vault.js', 'skin.js', 'video.js', 'manifest.webmanifest', 'icon-192.png'];
const FRESH = { cache: 'no-cache' }; // sinon GitHub Pages peut mêler anciens et nouveaux fichiers
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((f) => new Request(f, FRESH))))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  const key = u.pathname === '/' ? './' : e.request;
  e.respondWith(fetch(e.request, FRESH).then((r) => {
    if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then((c) => c.put(key, copy))); }
    return r;
  }).catch(() => caches.match(key).then((r) => r || Response.error())));
});
