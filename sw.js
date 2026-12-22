/* Guarda la página y el mapa para que abra también sin cobertura. Cambia V al actualizar los ficheros. */
const V = 'gps49-2', F = ['./', 'worker.js?v=2', 'core.js?v=2', 'maplibre-gl.js?v=2', 'maplibre-gl.css?v=2', 'roads.json?v=2', 'places.json?v=2', 'base.json?v=2', 'icon.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(F)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('gps49-') && x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => { if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; e.respondWith(e.request.mode === 'navigate' ? fetch(e.request).catch(() => caches.match('./')) : caches.match(e.request).then(r => r || fetch(e.request))); });
