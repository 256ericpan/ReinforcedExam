/* ReinforcedExam 强化考试智能体 · 周测本 — network-first phone shell with an offline fallback. */
const CACHE = 'shifen-phone-v1';
const SHELL = [
  './phone.html',
  './manifest.webmanifest',
  './index.html',
  './src/styles.css',
  './src/phone.css',
  './src/phone.js',
  './src/phone-sticky.js',
  './src/phone-core.js',
  './src/ai.js',
  './src/core.js',
  './src/state.js',
  './src/data.js',
  './src/merge.js',
  './src/views.js',
  './src/app.js',
  './data/weekly-keywords.json',
  './data/curriculum-graph.json',
  './assets/favicon.svg',
  './assets/phone-icon-192.png',
  './assets/phone-icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(request))
        || (request.mode === 'navigate' ? caches.match('./phone.html') : Response.error())),
  );
});
