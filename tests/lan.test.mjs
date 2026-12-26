import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createGateway } from '../server.mjs';
import { hashPassword } from '../src/account.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-lan-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const isPrivate = (ip) => /^10\./.test(ip) || /^192\.168\./.test(ip) || /^172\.(1[6-9]|2\d|3[01])\./.test(ip);
function privateAddress() {
  for (const list of Object.values(os.networkInterfaces())) for (const it of list || []) if (it.family === 'IPv4' && !it.internal && isPrivate(it.address)) return it.address;
  return '';
}
function rawAdminGet(host, port, headers, token) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host, port, path: '/api/admin/overview', headers: { Host: `127.0.0.1:${port}`, 'X-Admin-Token': token, ...headers }, timeout: 5000 }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject); req.end();
  });
}

test('LAN 必须显式选定单个私有地址：默认回环不发布；拒绝 0.0.0.0/公网地址与默认管理员密码；选地址后只返回该地址且本机管理控制台可用、伪造回环 Host 仍拒绝', async () => {
  let gw = createGateway({ dataDir: path.join(TMP, 'loopback'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`;
  let ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.deepEqual(ov.lan, { enabled: false, urls: [] });
  await gw.close();

  const lanIp = privateAddress();
  assert.ok(lanIp, '测试机应至少有一个私有 IPv4 网卡；CI windows runner 的 10.x 地址也属于此范围');
  gw = createGateway({ dataDir: path.join(TMP, 'lan'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  try {
    await assert.rejects(() => gw.listen(0, '0.0.0.0'), /不能绑定 0\.0\.0\.0|必须显式指定/);
    await assert.rejects(() => gw.listen(0, '8.8.8.8'), /必须显式指定|不能绑定/);
    await assert.rejects(() => gw.listen(0, lanIp), /默认管理员仍使用公开初始密码，禁止开启局域网访问/);
    const admin = gw.store.getDefaultAdmin();
    gw.store.updateAccountPassword(admin.id, hashPassword('Strong-Lan-Password-2026!'), Date.now());
    addr = await gw.listen(0, lanIp); base = `http://${lanIp}:${addr.port}`;
    ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
    assert.deepEqual(ov.lan, { enabled: true, urls: [`http://${lanIp}:${addr.port}/`], address: lanIp });
    assert.equal(await rawAdminGet(lanIp, addr.port, {}, gw.adminToken), 403, '同一局域网地址上伪造 Host:127.0.0.1 仍不能进入管理接口');
    // 手机可读取公开 ping / 前端；管理 API 仍需密钥且只允许本机通过选定地址访问。
    assert.equal((await fetch(base + '/api/ping')).status, 200);
    assert.equal((await fetch(base + '/admin/onboarding.js')).status, 200);
  } finally { await gw.close(); }
});
