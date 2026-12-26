import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderMarkdown } from '../public/markdown.js';
import { createGateway } from '../server.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-security-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('Markdown XSS 回归：原始 HTML/SVG/事件属性/javascript:/data: 全部转义，代码块与合法 HTTPS 链接保持正常', () => {
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)><circle/></svg>',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '[点我](javascript:alert(1))',
    '[点我](data:text/html,<script>alert(1)</script>)',
    '[点我](vbscript:msgbox(1))',
    '[x](https://example.com/" onmouseover="alert(1))',
    '**<img src=x onerror=alert(1)>**',
    '`<svg onload=alert(1)>`',
    '```html"><img src=x onerror=alert(1)>\n</code></pre><script>alert(1)</script>\n```',
    '# <img src=x onerror=alert(1)>',
    '> <a href="javascript:alert(1)">x</a>',
    '- <iframe src="javascript:alert(1)"></iframe>',
    '<math><mtext><img src=x onerror=alert(1)></mtext></math>',
    '<style>body{display:none}</style>',
    '<form action="https://evil.invalid"><input autofocus onfocus=alert(1)></form>'
  ];
  const allowedTags = new Set(['p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'div', 'span', 'button', 'h1', 'h2', 'h3', 'h4', 'hr', 'blockquote', 'ul', 'ol', 'li', 'a']);
  for (const payload of payloads) {
    const html = renderMarkdown(payload);
    const tags = [...html.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g)].map((m) => m[1].toLowerCase());
    for (const tag of tags) assert.ok(allowedTags.has(tag), `不应生成危险标签 <${tag}>：${payload}`);
    const actualTags = html.match(/<[^>]+>/g) || [];
    assert.ok(!actualTags.some((t) => /\son[a-z]+\s*=\s*["']?/i.test(t)), `不应存在真实事件属性：${payload}`);
    const hrefs = [...html.matchAll(/\bhref="([^"]*)"/g)].map((m) => m[1]);
    assert.ok(hrefs.every((h) => h.startsWith('https://') || h.startsWith('http://')), `只允许 http(s) href：${payload} → ${hrefs}`);
    // 只检查真实标签（&lt; 转义文本中出现 onerror= 是安全的文本，不是属性）。
    assert.ok(!/<\/?(img|svg|iframe|script|math|style|form|input|object|embed)\b/i.test(html), `不应输出危险标签：${payload}`);
    assert.ok(!/<[a-z][^>]*\s(?:style|srcdoc|onerror|onload|onclick|onfocus|onmouseover)\s*=/i.test(html), `不应输出危险属性：${payload}`);
  }
  assert.ok(renderMarkdown('<img src=x onerror=alert(1)>').includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(renderMarkdown('`<svg onload=alert(1)>`').includes('<code>&lt;svg onload=alert(1)&gt;</code>'));
  const safe = renderMarkdown('[官方仓库](https://github.com/JJJJJJJJaz/fufu-local-ai) **bold**');
  assert.ok(safe.includes('href="https://github.com/JJJJJJJJaz/fufu-local-ai"') && safe.includes('rel="noopener noreferrer"'));
  assert.ok(renderMarkdown('```js\nconst x = 1;\n```').includes('<code>const x = 1;</code>'));
});

test('安全响应头：页面有严格 CSP（禁止内联/外部脚本），admin API 拒绝无管理密钥请求', async () => {
  const gw = createGateway({ dataDir: path.join(TMP, 'headers'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    for (const p of ['/', '/admin']) {
      const res = await fetch(base + p); const csp = res.headers.get('content-security-policy') || '';
      assert.match(csp, /default-src 'self'/); assert.match(csp, /script-src 'self'/); assert.match(csp, /style-src 'self'/);
      assert.ok(!csp.includes("'unsafe-inline'") && !csp.includes("'unsafe-eval'"));
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    }
    for (const p of ['/api/admin/overview', '/api/admin/backups', '/api/admin/export', '/api/admin/accounts']) {
      assert.equal((await fetch(base + p)).status, 401, `${p} 必须要求管理密钥`);
      assert.equal((await fetch(base + p, { headers: { 'X-Admin-Token': 'wrong', Cookie: 'admin=true' } })).status, 401);
    }
  } finally { await gw.close(); }
});

test('远程访问门槛：默认管理员未改公开初始密码时，即使带正确管理密钥与风险确认也禁止开启 Funnel', async () => {
  const gw = createGateway({ dataDir: path.join(TMP, 'funnel-gate'), env: {}, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    const res = await fetch(base + '/api/admin/funnel', { method: 'POST', headers: { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'enable', acknowledgePublicRisk: true }) });
    assert.equal(res.status, 403);
    const data = await res.json(); assert.equal(data.error.type, 'default_admin_password_required'); assert.match(data.error.message, /修改管理员密码/);
    const ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
    assert.equal(ov.onboarding.defaultAdminPending, true);
  } finally { await gw.close(); }
});

test('登录限速双维度：账号桶忽略用户名变体，来源桶限制单 IP 遍历；仅回环可信反代解析 XFF 最右真实客户端而非左侧伪造值', async () => {
  const gw = createGateway({ dataDir: path.join(TMP, 'rate-limit'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const attempt = (username, extraHeaders = {}) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...extraHeaders }, body: JSON.stringify({ username, password: 'wrong-password-for-test', deviceName: 'security-test' }) });
  try {
    const variants = ['admin', 'Admin', ' ADMIN ', 'ａｄｍｉｎ', 'admin', 'Admin', 'admin', 'ADMIN', 'admin', ' admin', 'Admin', 'admin'];
    for (const name of variants) assert.equal((await attempt(name)).status, 401, `前12次账号失败仍应是401：${name}`);
    const blocked = await attempt('admin');
    assert.equal(blocked.status, 429); assert.equal((await blocked.json()).error.type, 'auth_rate_limited');
    // 账号桶是全局的：换一个来源 IP 也不能继续猜已被锁的账号。
    assert.equal((await attempt('admin', { 'X-Forwarded-For': '203.0.113.88' })).status, 429);
    const rawKeys = gw.store.db.prepare('SELECT key FROM rate_limits').all().map((r) => r.key);
    assert.ok(rawKeys.length >= 2 && rawKeys.every((k) => /^[a-f0-9]{64}$/.test(k)), '持久化限速只存带域哈希键，不存原始用户名/IP');
    // 直连回环的 127.0.0.1 来源桶：此前 12 次失败已计数，同一真实客户端继续遍历用户名，到第60次失败后开始拒绝。
    let firstSourceBlockedAt = null;
    for (let i = 0; i < 55; i++) {
      const res = await attempt(`unknown_user_${i}`);
      if (res.status === 429) { firstSourceBlockedAt = 12 + i + 1; assert.equal((await res.json()).error.type, 'auth_rate_limited'); break; }
      assert.equal(res.status, 401);
    }
    assert.equal(firstSourceBlockedAt, 61, '来源 IP 桶在第61次尝试开始拒绝，账号桶与来源桶相互独立');
    // 通过本机 Tailscale 反代（socket=回环）：XFF 最右侧是代理追加的真实客户端。不同真实客户端互不拖累；
    // 攻击者在左侧伪造 1.1.1.1 仍按最右 203.0.113.50 计数，账号桶仍独立。
    for (let i = 0; i < 60; i++) assert.equal((await attempt(`proxy_user_${i}`, { 'X-Forwarded-For': '1.1.1.1, 203.0.113.50' })).status, 401, `真实客户端失败 ${i + 1}`);
    assert.equal((await attempt('proxy_user_over', { 'X-Forwarded-For': '203.0.113.50' })).status, 429, '同一最右真实客户端超限');
    assert.equal((await attempt('proxy_user_over', { 'X-Forwarded-For': '8.8.8.8, 203.0.113.50' })).status, 429, '左侧伪造不能换桶');
    assert.equal((await attempt('another_real_client', { 'X-Forwarded-For': '203.0.113.51' })).status, 401, '另一个真实客户端不共享同一代理桶');
  } finally { await gw.close(); }
});
