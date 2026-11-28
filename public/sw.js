// Service worker: la app abre rápido y funciona aunque la señal sea mala.
// Los datos (/api) siempre se piden en línea.
const CACHE = 'segemat-v3';
const SHELL = ['/', '/app.css', '/app.js', '/pdf.js', '/ver', '/manifest.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/logo-600.jpg', '/icons/favicon.png',
  '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css', '/vendor/jspdf.umd.min.js', '/vendor/jspdf.plugin.autotable.min.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  if (url.origin !== location.origin) return;
  // Red primero (para recibir actualizaciones), y si no hay red, la copia guardada
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || (e.request.mode === 'navigate' ? caches.match('/') : undefined)))
  );
});
