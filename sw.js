const CACHE_NAME = 'infojunin-core-v3';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './src/styles/main.css',
  './src/app.js',
  './src/api/supabaseClient.js',
  './src/services/storageService.js',
  './src/services/radiosService.js',
  './src/services/farmaciasService.js',
  './src/services/audioPlayerService.js',
  './src/services/telefonosService.js',
  './src/services/avisosService.js',
  './src/services/comerciosService.js',
  './src/services/climaService.js',
  './src/services/fronteraService.js',
  './icons/icon-192.svg',
  './icons/icon-512.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((err) => {
        console.warn('[SW] Algunos assets fallaron al precachear:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  // Ignorar peticiones de audio streaming o supabase rest
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || event.request.destination === 'audio') {
    return;
  }

  // Estrategia Cache-First para assets estáticos locales
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
          return networkResponse;
        }
        const responseToCache = networkResponse.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });
        return networkResponse;
      });
    }).catch(() => {
      // Fallback si no hay conexión y no está en caché
      return caches.match('./index.html');
    })
  );
});
