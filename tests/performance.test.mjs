import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-performance-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('手机启动性能：/api/me 一次返回账号、模型、TOTP 状态与助手预设；静态文本 gzip 显著减小传输，图片不误压缩，Vary 正确', async () => {
  const dataDir = path.join(TMP, 'data');
  const gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    const reg = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123456', deviceName: 'performance-test' }) }).then((r) => r.json());
    const me = await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${reg.token}` } }).then((r) => r.json());
    assert.equal(me.account.username, 'admin'); assert.equal(me.models.length >= 1, true); assert.equal(me.capabilities.totpEnabled, false);
    assert.equal(me.assistants.length, 6); assert.equal(me.assistants[0].id, 'general'); assert.ok(me.assistants.every((a) => a.name && a.emoji && a.suggestions.length === 3 && a.prompt === undefined));
    for (const asset of ['/app.js', '/styles.css', '/']) {
      const rawHead = await fetch(base + asset, { headers: { 'Accept-Encoding': 'identity' } }); const raw = Buffer.from(await rawHead.arrayBuffer());
      assert.equal(rawHead.headers.get('content-encoding'), null); assert.equal(rawHead.headers.get('vary'), null);
      const gzHead = await fetch(base + asset, { headers: { 'Accept-Encoding': 'gzip' } });
      assert.equal(gzHead.headers.get('content-encoding'), 'gzip'); assert.match(gzHead.headers.get('vary') || '', /Accept-Encoding/i);
      const decoded = Buffer.from(await gzHead.arrayBuffer()); // Node fetch 自动解压；校验解压后的内容与未压缩一致。
      assert.equal(decoded.length, raw.length); assert.ok(decoded.equals(raw), `${asset} gzip 解压内容应与原文一致`);
      const compressedLength = Number(gzHead.headers.get('content-length'));
      assert.ok(compressedLength < raw.length * 0.55, `${asset} gzip 后应明显小于原始大小：${compressedLength}/${raw.length}`);
      if (asset !== '/') console.log(`  ${asset}: ${raw.length} → ${compressedLength} bytes gzip (${(100 - compressedLength / raw.length * 100).toFixed(1)}% saved)`);
    }
    const png = await fetch(base + '/icons/icon-192.png', { headers: { 'Accept-Encoding': 'gzip' } });
    assert.equal(png.status, 200); assert.equal(png.headers.get('content-encoding'), null, '已是压缩格式的图片不重复 gzip');
    const head = await fetch(base + '/app.js', { method: 'HEAD', headers: { 'Accept-Encoding': 'gzip', 'If-None-Match': '"x"' } });
    assert.equal(head.status, 200); assert.equal(head.headers.get('content-encoding'), 'gzip'); assert.ok(Number(head.headers.get('content-length')) > 1000);
  } finally { await gw.close(); }
});
