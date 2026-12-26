import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createGateway } from '../server.mjs';
import { hashPassword } from '../src/account.mjs';
import { totpAt, hotp } from '../src/totp.mjs';
import { inspectRestoredCompatibility } from '../src/backup.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-boundary-v07-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const fakeTs = (active = false) => ({ available: true, online: true, dnsName: 'review-test.ts.net', url: 'https://review-test.ts.net', backendState: 'Running', funnelActive: active, funnelTarget: active ? 'http://127.0.0.1:8787' : '' });
const jsonHeaders = { 'Content-Type': 'application/json' };

test('实际 Funnel 状态强制管理员 TOTP：私有网络先取得会话，外部 CLI 激活后旧 Bearer 与新密码登录均被拒绝；本机控制台不受影响；TOTP 启用后公网登录通过', async () => {
  const dataDir = path.join(TMP, 'funnel'); fs.mkdirSync(dataDir, { recursive: true });
  const ts = { value: fakeTs(false) };
  const gw = createGateway({ dataDir, env: {}, logger: quiet, tailscaleProbe: () => ts.value });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const login = (password, totpCode) => fetch(base + '/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username: 'admin', password, deviceName: 'policy-test', ...(totpCode !== undefined ? { totpCode } : {}) }) });
  try {
    const first = await login('admin123456'); assert.equal(first.status, 200); const firstData = await first.json(); const ownerId = firstData.account.id;
    const auth = { Authorization: `Bearer ${firstData.token}`, ...jsonHeaders }; const admin = { 'X-Admin-Token': gw.adminToken, ...jsonHeaders };
    assert.equal((await fetch(base + '/api/me', { headers: auth })).status, 200, '私有状态旧会话可用');
    // 改掉公开初始密码后，应用的 Funnel enable 仍要求管理员 TOTP。
    gw.store.updateAccountPassword(ownerId, hashPassword('StrongReviewPassword-2026'), Date.now());
    let r = await fetch(base + '/api/admin/funnel', { method: 'POST', headers: admin, body: JSON.stringify({ action: 'enable', acknowledgePublicRisk: true }) });
    assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'public_funnel_totp_required', '应用内开启前硬门槛');
    // 模拟管理员绕过应用，用外部 Tailscale CLI 打开 Funnel：网关在请求时按实际状态拒绝无 MFA 管理员。
    ts.value = fakeTs(true);
    r = await fetch(base + '/api/me', { headers: auth }); assert.equal(r.status, 403, '已有的无 TOTP 管理员 Bearer 会话不再可用'); assert.equal((await r.json()).error.type, 'public_funnel_totp_required');
    r = await fetch(base + '/api/account/totp/setup', { method: 'POST', headers: auth, body: JSON.stringify({ currentPassword: 'StrongReviewPassword-2026' }) }); assert.equal(r.status, 403, '公网激活时不能在无 MFA 会话中绑定');
    r = await login('StrongReviewPassword-2026'); assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'public_funnel_totp_required');
    assert.equal((await fetch(base + '/api/admin/overview', { headers: admin })).status, 200, '本机独立管理密钥仍可查看并关闭 Funnel');
    const ov = await fetch(base + '/api/admin/overview', { headers: admin }).then((x) => x.json()); assert.equal(ov.onboarding.adminsWithoutTotp, 1);
    // 关闭公网后同一账户可绑定 TOTP；启用后即使外部 CLI 再次打开，实际状态检查放行带第二因素登录。
    ts.value = fakeTs(false);
    const setup = await fetch(base + '/api/account/totp/setup', { method: 'POST', headers: auth, body: JSON.stringify({ currentPassword: 'StrongReviewPassword-2026' }) }).then((x) => x.json());
    assert.equal((await fetch(base + '/api/account/totp/enable', { method: 'POST', headers: auth, body: JSON.stringify({ code: totpAt(setup.secret, Date.now()) }) })).status, 200);
    ts.value = fakeTs(true);
    assert.equal((await fetch(base + '/api/me', { headers: auth })).status, 200, '已启用 TOTP 的管理员现有会话可通过实际状态检查');
    const next = Number(gw.store.getAccount(ownerId).totp_last_counter) + 1;
    const second = await login('StrongReviewPassword-2026', hotp(setup.secret, next)); assert.equal(second.status, 200, '公网下密码+有效TOTP可登录');
    const ov2 = await fetch(base + '/api/admin/overview', { headers: admin }).then((x) => x.json()); assert.equal(ov2.onboarding.adminsWithoutTotp, 0);
  } finally { await gw.close(); }
});

test('限速持久化且只统计失败：重启后账号桶仍生效；成功登录不消耗额度', async () => {
  const dataDir = path.join(TMP, 'persist'); fs.mkdirSync(dataDir, { recursive: true });
  let gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`;
  const attempt = (b, username, password) => fetch(b + '/api/auth/login', { method: 'POST', headers: jsonHeaders, body: JSON.stringify({ username, password, deviceName: 'persist-test' }) });
  try {
    for (let i = 0; i < 12; i++) { const r = await attempt(base, 'persisted_target', `wrong-${i}`); assert.equal(r.status, 401); }
    assert.equal((await attempt(base, 'persisted_target', 'wrong-final')).status, 429);
    const keys = gw.store.db.prepare('SELECT key,count FROM rate_limits').all(); assert.ok(keys.length >= 2); assert.ok(keys.every((k) => /^[a-f0-9]{64}$/.test(k.key)), '键为域分隔哈希，不泄漏原始用户名/IP');
    await gw.close(); gw = null;
    gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
    addr = await gw.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${addr.port}`;
    assert.equal((await attempt(base, 'persisted_target', 'wrong-after-restart')).status, 429, '网关重启不清零持久化桶');
    // 成功登录不增加账号/来源失败额度。
    for (let i = 0; i < 15; i++) assert.equal((await attempt(base, 'admin', 'admin123456')).status, 200, `成功登录 ${i + 1} 次`);
    const rows = gw.store.db.prepare('SELECT key,count FROM rate_limits').all(); assert.ok(rows.every((r) => r.count <= 12), '成功登录未累加失败计数');
    for (let i = 0; i < 12; i++) assert.equal((await attempt(base, 'admin', `wrong-admin-${i}`)).status, 401);
    assert.equal((await attempt(base, 'admin', 'another-wrong')).status, 429, '连续失败后受账号桶限制');
  } finally { try { if (gw) await gw.close(); } catch { /* ignore */ } }
});

test('跨电脑兼容性检查：模拟旧 DPAPI 密文无法在当前环境解密时报告账户需管理员重置，不静默关闭 TOTP；无 TOTP 旧数据库安全返回空', () => {
  const dir = path.join(TMP, 'compat'); fs.mkdirSync(dir, { recursive: true });
  let db = new DatabaseSync(path.join(dir, 'jinshan.db'));
  db.exec(`CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT, role TEXT, created_at INTEGER, disabled_at INTEGER, totp_enabled_at INTEGER, totp_secret_enc TEXT)`);
  db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?,?)').run('a1', 'alice', 'admin', 1, null, 100, 'dpapi:v1:AAAA'); db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?,?)').run('a2', 'bob', 'user', 2, null, null, ''); db.close();
  const result = inspectRestoredCompatibility(dir); assert.deepEqual(result.totpAccountsNeedingReset, ['alice']);
  db = new DatabaseSync(path.join(dir, 'jinshan.db'), { readOnly: true }); const row = db.prepare('SELECT totp_enabled_at,totp_secret_enc FROM accounts WHERE username = ?').get('alice'); db.close(); assert.equal(row.totp_enabled_at, 100, '检查不得自动清除或关闭 TOTP'); assert.equal(row.totp_secret_enc, 'dpapi:v1:AAAA');
  const old = path.join(TMP, 'compat-old'); fs.mkdirSync(old, { recursive: true }); db = new DatabaseSync(path.join(old, 'jinshan.db')); db.exec('CREATE TABLE accounts (id TEXT PRIMARY KEY, username TEXT)'); db.close(); assert.deepEqual(inspectRestoredCompatibility(old).totpAccountsNeedingReset, []);
});
