import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-lan-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('LAN 访问必须显式 opt-in：默认回环不发布任何地址；0.0.0.0 才在管理员总览提供可扫码的私有 IPv4 HTTP URL', async () => {
  let gw = createGateway({ dataDir: path.join(TMP, 'loopback'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`;
  let ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.deepEqual(ov.lan, { enabled: false, urls: [] });
  await gw.close();
  gw = createGateway({ dataDir: path.join(TMP, 'lan'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  addr = await gw.listen(0, '0.0.0.0'); base = `http://127.0.0.1:${addr.port}`;
  try {
    ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
    assert.equal(ov.lan.enabled, true);
    assert.ok(Array.isArray(ov.lan.urls));
    for (const u of ov.lan.urls) {
      assert.match(u, new RegExp(`^http://(?:10(?:\\.\\d+){3}|192\\.168\\.\\d+\\.\\d+|172\\.(?:1[6-9]|2\\d|3[01])\\.\\d+\\.\\d+):${addr.port}/$`));
    }
    // 回环控制台保持可用且仍受管理密钥保护；LAN 模式不会要求远程用户具备管理密钥才能登录聊天。
    assert.equal((await fetch(base + '/admin')).status, 200);
    assert.equal((await fetch(base + '/api/admin/overview')).status, 401);
  } finally { await gw.close(); }
});
