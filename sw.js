// Garde l'app disponible sans réseau (en mer). Changer VERSION à chaque mise à jour.
const VERSION = 'carnet-v8';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'db.js', 'defaults.js', 'map.js', 'sync.js', 'config.js', 'vendor/supabase/supabase.js', 'stats.js', 'conditions.js', 'outings.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== TILE_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Fonds de carte : on garde les tuiles déjà vues pour pouvoir consulter la carte en mer.
const TILE_HOSTS = ['tile.openstreetmap.org', 'tiles.openseamap.org', 'server.arcgisonline.com'];
const TILE_CACHE = 'carnet-tiles';
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !TILE_HOSTS.includes(url.hostname)) return;
  e.respondWith(caches.open(TILE_CACHE).then(async c => {
    const hit = await c.match(e.request);
    if (hit) return hit;
    const res = await fetch(e.request);
    if (res.ok || res.type === 'opaque') c.put(e.request, res.clone());
    return res;
  }));
});

// Réseau d'abord (pour récupérer les mises à jour), cache si pas de réseau.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone();
    caches.open(VERSION).then(c => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
