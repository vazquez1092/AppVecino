const CACHE_NAME = 'infojunin-core-v27';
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
  './src/services/dondeComerService.js',
  './src/services/estadiaService.js',
  './src/services/transporteService.js',
  './src/services/bus3dMapService.js',
  './src/services/busNotificationService.js',
  './src/services/incidenciasService.js',
  './src/services/noticiasService.js',
  './icons/icon-192.svg',
  './icons/icon-512.svg',
  './icons/radios/mitre.svg',
  './icons/radios/la100.svg',
  './icons/radios/aspen.svg',
  './icons/radios/cadena3.svg'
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
  // Ignorar peticiones externas, audio streaming o endpoints dinámicos /api/
  const url = new URL(event.request.url);
  if (
    url.origin !== self.location.origin ||
    url.pathname.startsWith('/api/') ||
    event.request.destination === 'audio'
  ) {
    return;
  }

  const isNav = event.request.mode === 'navigate';

  // Estrategia Cache-First para assets estáticos locales (ignorando query en navegaciones como ?modo=rapido)
  event.respondWith(
    caches.match(event.request, isNav ? { ignoreSearch: true } : undefined).then((cachedResponse) => {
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

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification?.data?.url || './index.html?tab=transporte';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.focus();
          client.postMessage({ type: 'OPEN_TAB', tab: 'transporte' });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
