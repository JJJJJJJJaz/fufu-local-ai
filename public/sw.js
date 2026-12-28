/* 芙芙 PWA Service Worker：只缓存界面外壳，不缓存任何 /api/ 或 /admin/ 请求。
   电脑离线时，手机仍能从缓存打开应用并显示“请启动电脑”的提示。 */
const CACHE = 'jinshan-shell-v0.12.10-r1';
const PRECACHE = [
  '/',
  '/index.html',
'/styles.css',
'/minimal-composer.css',
  '/app.js',
  '/notice.js',
  '/markdown.js',
  '/vendor/qrcode.mjs',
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
    // 导航也先返回已缓存外壳：公网慢时立即显示界面，再在后台取新 HTML 更新缓存。
    // 首次安装没有缓存时才等待网络；API 请求从不缓存，仍需电脑在线并完成认证才能看聊天。
    const network = fetch(req).then(async (res) => {
      if (res && res.ok) {
        const cache = await caches.open(CACHE);
        await cache.put('/index.html', res.clone());
      }
      return res;
    }).catch(() => null);
    event.waitUntil(network);
    event.respondWith((async () => {
      const cached = await caches.match('/index.html');
      if (cached) return cached;
      const fresh = await network;
      if (fresh && fresh.ok) return fresh;
      return new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>芙芙</title><body style="background:#08111f;color:#eef8ff;font-family:sans-serif;padding:32px"><h2>芙芙</h2><p>第一次打开需要连接电脑；已有缓存时会立即显示界面。</p></body>', { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    })());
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
