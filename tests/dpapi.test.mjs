import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { protectSecret, unprotectSecret, isProtectedSecret, DPAPI_PREFIX } from '../src/dpapi.mjs';
import { ConfigStore, defaultConfig } from '../src/config.mjs';
import { createGateway } from '../server.mjs';

const TMP = path.join(os.tmpdir(), `jinshan-dpapi-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('DPAPI 当前用户加解密可逆，密文不含明文且每次加密随机化', () => {
  const secret = 'sk-dpapi-test-秘密-9f2c';
  const c1 = protectSecret(secret);
  const c2 = protectSecret(secret);
  assert.ok(isProtectedSecret(c1));
  assert.ok(c1.startsWith(DPAPI_PREFIX));
  assert.notEqual(c1, c2);
  assert.ok(!c1.includes(secret) && !c1.includes(Buffer.from(secret, 'utf8').toString('base64')));
  assert.equal(unprotectSecret(c1), secret);
  assert.equal(unprotectSecret(c2), secret);
  assert.equal(protectSecret(''), '');
  assert.equal(unprotectSecret(''), '');
  assert.throws(() => unprotectSecret('not-dpapi-plaintext'), /不是 DPAPI/);
});

test('config.json 不再保存明文 API Key：旧版明文自动迁移为 DPAPI 密文，重启后仍可解密使用', () => {
  const dir = path.join(TMP, 'config');
  fs.mkdirSync(dir, { recursive: true });
  const legacy = defaultConfig();
  legacy.models[0].apiKey = 'sk-legacy-plain-123456';
  legacy.models[0].name = '旧版模型';
  delete legacy.models[0].apiKeyEnc;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(legacy, null, 2), 'utf8');
  const store = new ConfigStore(dir, {});
  assert.equal(store.resolveApiKey(store.getModel('local_default')), 'sk-legacy-plain-123456');
  const rawAfter = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  assert.ok(!rawAfter.includes('sk-legacy-plain-123456'), '迁移后磁盘不得出现明文 API Key');
  assert.ok(!/"apiKey"\s*:/.test(rawAfter), '旧 apiKey 字段应被移除');
  const disk = JSON.parse(rawAfter);
  assert.ok(isProtectedSecret(disk.models[0].apiKeyEnc));
  assert.equal(disk.models[0].apiKey, undefined);
  // 模拟进程重启：重新从磁盘读取并解密
  const reopened = new ConfigStore(dir, {});
  assert.equal(reopened.resolveApiKey(reopened.getModel('local_default')), 'sk-legacy-plain-123456');
  assert.equal(reopened.getModel('local_default').name, '旧版模型');
  // 新增/修改密钥也只写 DPAPI 密文
  const added = reopened.addModel({ name: '第三方', kind: 'thirdparty', baseUrl: 'https://api.example.com/v1', apiKey: 'sk-third-party-秘密', model: 'demo' });
  const raw2 = fs.readFileSync(path.join(dir, 'config.json'), 'utf8');
  assert.ok(!raw2.includes('sk-third-party-秘密') && !raw2.includes('sk-legacy-plain-123456'));
  const disk2 = JSON.parse(raw2);
  assert.ok(disk2.models.every((m) => isProtectedSecret(m.apiKeyEnc) && m.apiKey === undefined));
  assert.equal(reopened.resolveApiKey(added), 'sk-third-party-秘密');
  // 管理接口视图仍不泄露密钥
  const admin = reopened.toAdmin(reopened.getModel('local_default'));
  assert.equal(admin.hasApiKey, true);
  assert.equal('apiKey' in admin, false);
  assert.equal('apiKeyEnc' in admin, false);
});

test('控制台管理密钥使用 DPAPI 加密保存在 admin-token.txt，服务重启后保持同一个密钥', async () => {
  const dir = path.join(TMP, 'gateway');
  fs.mkdirSync(dir, { recursive: true });
  const gw1 = createGateway({ dataDir: dir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error() {}, log() {}, warn() {} } });
  const plain = gw1.adminToken;
  assert.ok(plain.length >= 32);
  const raw1 = fs.readFileSync(path.join(dir, 'admin-token.txt'), 'utf8').trim();
  assert.ok(isProtectedSecret(raw1));
  assert.ok(!raw1.includes(plain));
  await gw1.close();
  const gw2 = createGateway({ dataDir: dir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error() {}, log() {}, warn() {} } });
  assert.equal(gw2.adminToken, plain, '重启后应从 DPAPI 密文解出同一个管理密钥');
  const raw2 = fs.readFileSync(path.join(dir, 'admin-token.txt'), 'utf8').trim();
  assert.ok(isProtectedSecret(raw2));
  await gw2.close();
});
