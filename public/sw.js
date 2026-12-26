/* 芙芙 PWA Service Worker：只缓存界面外壳，不缓存任何 /api/ 或 /admin/ 请求。
   电脑离线时，手机仍能从缓存打开应用并显示“请启动电脑”的提示。 */
const CACHE = 'jinshan-shell-v0.6.0-r1';
const PRECACHE = [
  '/',
  '/index.html',
  '/styles.css',
  '/app.js',
  '/notice.js',
  '/markdown.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/favicon-64.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('jinshan-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api' || url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put('/index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => (await caches.match('/index.html')) || (await caches.match('/')) || new Response('<!doctype html><meta charset="utf-8"><title>芙芙</title><p>电脑当前离线，请启动电脑端及 AI 配置。</p>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
    );
    return;
  }

  // 静态资源：优先使用已缓存的外壳，保证图标、脚本在离线时可用；同源在线时后台更新。
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
