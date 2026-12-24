// Keeps a copy of the app on the phone so it opens instantly and works with no signal.
// After changing any file below, bump the number so phones pick up the new version.
const VERSION = 'scratch-map-1';
const FILES = [
  './', 'style.css', 'core.js', 'map.js', 'app.js', 'manifest.webmanifest',
  'data/units.json', 'data/lo.json', 'data/hi.json', 'data/lines.json', 'data/places.csv', 'data/towns.csv', 'data/flags.webp',
  'fonts/barlow-latin-400-normal.woff2', 'fonts/barlow-latin-600-normal.woff2', 'fonts/barlow-latin-700-normal.woff2',
  'fonts/barlow-latin-ext-400-normal.woff2', 'fonts/barlow-latin-ext-600-normal.woff2', 'fonts/barlow-latin-ext-700-normal.woff2',
  'fonts/barlow-condensed-latin-500-normal.woff2', 'fonts/barlow-condensed-latin-600-normal.woff2',
  'fonts/barlow-condensed-latin-ext-500-normal.woff2', 'fonts/barlow-condensed-latin-ext-600-normal.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION)
    .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// Other apps on the same github.io address have caches of their own, so only clear out old copies of this one
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('scratch-map-') && key !== VERSION).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || !event.request.url.startsWith(self.registration.scope)) return;
  event.respondWith(caches.open(VERSION).then(async cache => {
    const file = event.request.mode === 'navigate' ? './' : event.request;
    const kept = await cache.match(file, { ignoreSearch: true });
    if (kept) return kept;
    const fresh = await fetch(event.request);
    if (fresh.ok) await cache.put(file, fresh.clone());   // puts back anything that went missing
    return fresh;
  }));
});
