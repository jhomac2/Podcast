// Guarda la app en el celular/PC para que funcione sin internet.
const CACHE = 'podcast-animado-v1';
const FILES = ['./', 'index.html', 'styles.css', 'db.js', 'core.js', 'scene.js', 'recorder.js', 'exporter.js', 'app.js',
  'mp4-muxer.js', 'lamejs.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Primero responde con lo guardado (rápido y sin internet) y, si hay internet, actualiza en segundo plano.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const hit = await cache.match(req, { ignoreSearch: true });
    const net = fetch(req).then(res => { if (res && res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(net); return hit; }
    const res = await net;
    return res || (await cache.match('index.html')) || new Response('Sin conexión', { status: 503 });
  }));
});
