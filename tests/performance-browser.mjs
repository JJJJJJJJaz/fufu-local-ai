/** 真实 Chrome：模拟 6 秒高延迟网络，验证已安装 PWA 的导航由 Service Worker 缓存即时打开，而非等待公网首字节。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createGateway } from '../server.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';

const TMP = path.join(os.tmpdir(), `fufu-perf-browser-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
let gw, chrome;
try {
  gw = createGateway({ dataDir: path.join(TMP, 'data'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { log() {}, warn() {}, error() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  chrome = await launchChrome({ userDataDir: path.join(TMP, 'profile'), width: 390, height: 844, mobile: true, dpr: 2, colorScheme: 'light' });
  const session = chrome.session; const ph = makeHelpers(session); const ev = ph.evaluate;
  await ph.navigate(base + '/');
  await ph.waitFor(`!!document.getElementById('firstRunNotice')`, { label: 'first notice' });
  await ev(`document.querySelector('.first-run-accept').click()`);
  await ph.waitFor(`navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)`, { timeout: 15000, label: 'service worker activated' });
  // 第二次在线打开让新 SW 接管页面并完成预缓存；真实手机上安装/升级新 SW 时也有这一次联网。
  await session.send('Page.reload'); await ph.waitFor(`document.readyState === 'complete' && !!navigator.serviceWorker.controller && location.search === ''`, { timeout: 15000, label: 'controlled reload' });
  const cacheInfo = await ev(`(async () => { const keys = await caches.keys(); const c = await caches.open(keys.find(k => k.startsWith('jinshan-shell-'))); const r = await Promise.all(['/index.html', '/app.js', '/styles.css', '/vendor/qrcode.mjs'].map(async p => [p, !!(await c.match(p))])); return { keys, entries: Object.fromEntries(r), controlled: !!navigator.serviceWorker.controller }; })()`);
  assert.equal(cacheInfo.controlled, true); assert.ok(cacheInfo.entries['/index.html'] && cacheInfo.entries['/app.js'] && cacheInfo.entries['/styles.css'] && cacheInfo.entries['/vendor/qrcode.mjs'], '外壳与启动必需脚本/样式/二维码模块均在预缓存');
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 6000, downloadThroughput: 128 * 1024, uploadThroughput: 64 * 1024, connectionType: 'cellular3g' });
  const started = Date.now();
  await session.send('Page.navigate', { url: base + '/?slow=1' });
  await ph.waitFor(`location.search === '?slow=1' && document.readyState === 'complete' && !!document.getElementById('authView') && !document.getElementById('authView').hidden`, { timeout: 2900, interval: 25, label: 'cached shell paints before slow network' });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2900, `缓存外壳应在模拟6秒首字节等待之前显示，实际 ${elapsed}ms`);
  console.log(`  ✓ 模拟 6000ms 网络延迟：已缓存 PWA 外壳 ${elapsed}ms 内可交互（关键资源预缓存，导航后台更新）`);
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  console.log('手机 PWA 缓存优先启动验证通过：1 项');
} catch (err) { console.error('手机 PWA 缓存优先启动验证失败：', err?.stack || err); process.exitCode = 1; }
finally { try { if (chrome) await chrome.close(); } catch {} try { if (gw) await gw.close(); } catch {} try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} }
