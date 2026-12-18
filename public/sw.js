// Service worker: guarda la interfaz para que abra rápido y también sin conexión. Los datos (API) SIEMPRE van a la red.
// Sin conexión, la pantalla de checar guarda el registro en el celular con su hora y lo envía al volver la señal
// (registro alternativo); el servidor lo recibe marcado como "sin conexión".
const VERSION = 'asistencia-v1.8.0';
const VISTAS = ['bitacora', 'centros', 'checar', 'comun', 'configuracion', 'correcciones', 'cuenta', 'documentos', 'empleados',
  'historial', 'incidencias', 'login', 'mapa', 'reportes', 'setup', 'tablero', 'turnos'];
// Todos los módulos que carga app.js: si faltara uno, la aplicación no abriría sin conexión.
const ARCHIVOS = ['/', '/index.html', '/css/app.css', '/manifest.json', '/icons/icono.svg',
  '/vendor/leaflet/leaflet.css', '/vendor/leaflet/leaflet.js', '/vendor/inter/inter-latin-wght-normal.woff2',
  '/js/app.js', '/js/api.js', '/js/ui.js', '/js/identidad.js', '/js/pendientes.js', '/js/guia.js', ...VISTAS.map((v) => `/js/views/${v}.js`)];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Red primero; si no hay conexión, usa la copia guardada
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const copia = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copia)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('/index.html'))),
  );
});
