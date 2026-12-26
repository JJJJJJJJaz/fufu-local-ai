import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';
import { ConfigStore } from '../src/config.mjs';

const TMP = path.join(os.tmpdir(), `fufu-onboarding-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('首次向导状态：全新实例未完成且识别默认密码；已有旧 config 自动视为已完成，不打扰升级用户', () => {
  const freshDir = path.join(TMP, 'fresh'); fs.mkdirSync(freshDir, { recursive: true });
  const fresh = new ConfigStore(freshDir, {});
  assert.equal(fresh.onboardingCompletedAt, null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(freshDir, 'config.json'), 'utf8')).onboarding, { version: 1, completedAt: null });
  fresh.completeOnboarding(123456789);
  assert.equal(fresh.onboardingCompletedAt, 123456789);
  assert.equal(new ConfigStore(freshDir, {}).onboardingCompletedAt, 123456789, '完成状态应跨重启持久化');
  assert.equal(fresh.completeOnboarding(999), 123456789, '重复完成不覆盖首次完成时间');

  const legacyDir = path.join(TMP, 'legacy'); fs.mkdirSync(legacyDir, { recursive: true });
  const pristine = JSON.parse(fs.readFileSync(path.join(freshDir, 'config.json'), 'utf8'));
  delete pristine.onboarding; pristine.serverName = '旧版实例'; fs.writeFileSync(path.join(legacyDir, 'config.json'), JSON.stringify(pristine), 'utf8');
  const before = Date.now(); const legacy = new ConfigStore(legacyDir, {});
  assert.ok(legacy.onboardingCompletedAt >= before, '旧配置迁移后应已完成，不应首次打开就弹向导');
  assert.equal(JSON.parse(fs.readFileSync(path.join(legacyDir, 'config.json'), 'utf8')).serverName, '旧版实例');
});

test('首次向导 API：仅本机管理员可读状态/固定端口探测，密码修改后待办消失，完成状态幂等并记录日志', async () => {
  const dataDir = path.join(TMP, 'gateway'); fs.mkdirSync(dataDir, { recursive: true });
  const gw = createGateway({ dataDir, machineId: 'onboarding-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { log() {}, warn() {}, error() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
  const get = (p) => fetch(base + p, { headers: admin });
  try {
    assert.equal((await fetch(base + '/api/admin/overview')).status, 401);
    assert.equal((await fetch(base + '/api/admin/onboarding/complete', { method: 'POST', body: '{}' })).status, 401);
    let ov = await (await get('/api/admin/overview')).json();
    assert.equal(ov.onboarding.version, 1);
    assert.equal(ov.onboarding.completed, false);
    assert.equal(ov.onboarding.completedAt, null);
    assert.equal(ov.onboarding.defaultAdminPending, true);

    const discovery = await (await get('/api/admin/onboarding/discover-local-models')).json();
    assert.equal(discovery.candidates.length, 4);
    assert.deepEqual(discovery.candidates.map((c) => c.id), ['ollama', 'lmstudio', 'llamacpp', 'polystrata']);
    for (const c of discovery.candidates) {
      assert.match(c.baseUrl, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
      assert.equal(typeof c.reachable, 'boolean');
      assert.ok(Array.isArray(c.models));
      assert.ok(c.models.length <= 24);
    }

    // 修改默认管理员密码（与向导调用同一个本机管理 API）。
    const accounts = await (await get('/api/admin/accounts')).json();
    const defaultAdmin = accounts.accounts.find((a) => a.username === 'admin' && a.role === 'admin');
    assert.ok(defaultAdmin);
    const changed = await fetch(`${base}/api/admin/accounts/${defaultAdmin.id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ password: 'Another-strong-pass-2026!' }) });
    assert.equal(changed.status, 200);
    assert.equal((await changed.json()).passwordReset, true);
    ov = await (await get('/api/admin/overview')).json();
    assert.equal(ov.onboarding.defaultAdminPending, false, '新密码不再等于公开初始密码时安全待办消失');
    assert.equal(ov.onboarding.completed, false, '仅改密码不等于完成整个向导');

    // 暂存后仍有默认密码提醒（defaultAdminPending 独立存在），但自动向导不会再次弹出。
    const completed = await fetch(base + '/api/admin/onboarding/complete', { method: 'POST', headers: admin, body: JSON.stringify({ skipped: true }) });
    assert.equal(completed.status, 200);
    const body = await completed.json();
    assert.equal(body.ok, true); assert.equal(body.onboarding.completed, true); assert.ok(body.onboarding.completedAt > 0);
    const again = await (await fetch(base + '/api/admin/onboarding/complete', { method: 'POST', headers: admin, body: '{}' })).json();
    assert.equal(again.onboarding.completedAt, body.onboarding.completedAt);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')).onboarding.completedAt, body.onboarding.completedAt);
    const events = await (await get('/api/admin/events?limit=20')).json();
    assert.ok(events.events.some((e) => e.type === 'onboarding.completed'));
  } finally { await gw.close(); }
});
