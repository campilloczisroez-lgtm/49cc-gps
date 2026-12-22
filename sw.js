/* Guarda la página y el mapa para que abra también sin cobertura. Cambia V al actualizar los ficheros. */
const V = 'gps49-1', F = ['./', 'worker.js', 'core.js', 'maplibre-gl.js', 'maplibre-gl.css', 'roads.json', 'places.json', 'base.json', 'icon.png'];
addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(F)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('gps49-') && x !== V).map(x => caches.delete(x)))).then(() => clients.claim())));
addEventListener('fetch', e => { if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; e.respondWith(e.request.mode === 'navigate' ? fetch(e.request).catch(() => caches.match('./')) : caches.match(e.request).then(r => r || fetch(e.request))); });
