// Cielo Mobile · guarda la página en el aparato para abrirla sin señal. Solo cubre esta carpeta.
// La página: red primero (con plazo) y, sin señal, lo guardado. Leaflet: guardado (versión fija).
// Teselas del mapa y fotos: guardadas al verlas, con tope. Nada de Supabase pasa por aquí (son POST o fotos públicas).
const VERSION = 'cielo-v2-9';
const PAGINA = ['./', 'index.html', 'estilos.css', 'red.js', 'app.js', 'reparto.js', 'config.js', 'cuba.json',
  'manifest.webmanifest', 'icono.svg', 'icono-180.png'];
const LEAFLET = ['https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];
const TOPE = { 'cielo-teselas': 2500, 'cielo-fotos': 400 };

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(VERSION);
    await Promise.all([...PAGINA, ...LEAFLET].map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => undefined)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('cielo-v') && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function recortar(nombre) {
  const c = await caches.open(nombre);
  const ks = await c.keys();
  for (let i = 0; i < ks.length - TOPE[nombre]; i++) await c.delete(ks[i]);
}

async function guardadoPrimero(req, nombre) {
  const c = await caches.open(nombre);
  const hit = await c.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') {
    await c.put(req, r.clone());
    if (TOPE[nombre]) recortar(nombre).catch(() => undefined);
  }
  return r;
}

async function redPrimero(req) {
  const c = await caches.open(VERSION);
  try {
    const r = await Promise.race([fetch(req), new Promise((_, mal) => setTimeout(() => mal(new Error('plazo')), 4000))]);
    if (r.ok) await c.put(req, r.clone());
    return r;
  } catch {
    return (await c.match(req, { ignoreSearch: true })) || (await c.match('index.html')) || Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname === 'tile.openstreetmap.org') return e.respondWith(guardadoPrimero(req, 'cielo-teselas'));
  if (u.pathname.includes('/storage/v1/object/public/cielo-fotos/')) return e.respondWith(guardadoPrimero(req, 'cielo-fotos'));
  if (u.hostname === 'unpkg.com' && u.pathname.startsWith('/leaflet@1.9.4/')) return e.respondWith(guardadoPrimero(req, VERSION));
  if (u.origin === self.location.origin && u.pathname.startsWith(new URL('./', self.location).pathname)) {
    e.respondWith(redPrimero(req));
  }
});
