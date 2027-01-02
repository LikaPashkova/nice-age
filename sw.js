const CACHE = 'nice-age-shell-v1';
const TIMEOUT_MS = 3500;

const PRECACHE = [
  './',
  'index.html',
  'config.js',
  'manifest.webmanifest',
  'css/app.css',
  'js/main.js',
  'js/core/ui.js',
  'js/core/platform.js',
  'js/core/access.js',
  'js/core/db.js',
  'js/core/progress.js',
  'js/core/course.js',
  'js/core/shop.js',
  'js/core/tiers.js',
  'js/core/praise.js',
  'js/core/log.js',
  'js/core/sync.js',
  'js/core/content.js',
  'js/core/dict.js',
  'js/engines/index.js',
  'js/engines/rules.js',
  'js/engines/anagram.js',
  'js/engines/memory.js',
  'js/engines/quiz.js',
  'js/screens/admin.js',
  'js/screens/shop.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'content/dict/uk.txt',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.allSettled(PRECACHE.map(async (path) => {
      const res = await fetch(path, { cache: 'no-cache' });
      if (res.ok) await cache.put(path, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('nice-age-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  const url = request.url;

  const fromNetwork = fetch(url, { cache: 'no-cache', credentials: 'same-origin' }).then((res) => {
    if (res && res.ok) cache.put(url, res.clone()).catch(() => {});
    return res;
  });

  const fromCache = async () => (await cache.match(url, { ignoreSearch: true }))
    || (request.mode === 'navigate' ? cache.match('index.html') : undefined);

  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), TIMEOUT_MS); });

  try {
    const first = await Promise.race([fromNetwork, slow]);
    if (first !== 'timeout') {
      if (first.ok) return first;
      return (await fromCache()) || first;
    }
    const cached = await fromCache();
    if (cached) {
      fromNetwork.catch(() => {});
      return cached;
    }
    return await fromNetwork;
  } catch (err) {
    const cached = await fromCache();
    if (cached) return cached;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(networkFirst(request));
});
