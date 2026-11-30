const CACHE = 'sillon-v2';
const CORE = ['/', '/api/catalog', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/icon-maskable.png',
  '/art/vinyle.webp', '/fonts/barlow.woff2', '/fonts/barlow-italic.woff2', '/fonts/dm-sans.woff2', '/fonts/plex-mono.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith('sillon-') && key !== CACHE)
    .map((key) => caches.delete(key)))).then(() => self.clients.claim()));
});

function asset(url) {
  return url.origin === self.location.origin && (/^\/(?:_next\/static|art|fonts)\//.test(url.pathname) || /^\/icon-/.test(url.pathname));
}

self.addEventListener('message', (event) => {
  if (event.data?.type !== 'CACHE_ASSETS' || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls.flatMap((value) => {
    try { const url = new URL(value); return asset(url) ? [url.href] : []; } catch { return []; }
  });
  event.waitUntil(caches.open(CACHE).then((cache) => Promise.allSettled(urls.map((url) => cache.add(url)))));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const page = request.mode === 'navigate' && url.pathname === '/';
  const data = url.pathname === '/api/catalog' || /^\/api\/releases\/[^/]+(?:\/cover)?$/.test(url.pathname);
  if (!page && !data && !asset(url)) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = page ? '/' : request;
    if (!page && !data) {
      const cached = await cache.match(key);
      if (cached) return cached;
    }
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(key, response.clone());
      return response;
    } catch {
      return (await cache.match(key)) || Response.error();
    }
  })());
});
