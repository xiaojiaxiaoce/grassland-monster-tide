// 草原怪潮 — Service Worker：网络优先 + 缓存兜底（离线时仍能打开已玩过的版本）
const CACHE = 'grassland-v2';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const r = e.request;
  if (r.method !== 'GET') return;
  e.respondWith(
    fetch(r).then((res) => {
      if (res && res.status === 200) { const c = res.clone(); caches.open(CACHE).then((k) => k.put(r, c)).catch(() => {}); }
      return res;
    }).catch(() => caches.match(r))
  );
});
