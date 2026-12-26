import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';
import crypto from 'node:crypto';
import { base32Encode, base32Decode, hotp, totpAt, verifyTotp, otpauthUri, generateRecoveryCodes, hashRecoveryCodes, verifyRecoveryCode, legacyRecoveryHash, TOTP_PERIOD } from '../src/totp.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-totp-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('TOTP RFC 4226/6238 向量、Base32、时间窗与防重放；恢复码高熵、大小写/分隔兼容且一次性', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(base32Encode(Buffer.from('12345678901234567890')).replace(/=+$/, ''), secret);
  assert.equal(base32Decode(secret).toString('ascii'), '12345678901234567890');
  for (const [seconds, expected8] of [[59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130']]) {
    assert.equal(hotp(secret, Math.floor(seconds / 30), 8), expected8, `RFC vector T=${seconds}`);
  }
  const now = 1_700_000_000_000; const code = totpAt(secret, now);
  assert.match(code, /^\d{6}$/);
  const ok = verifyTotp(secret, `${code.slice(0, 3)} ${code.slice(3)}`, { now }); assert.equal(ok.ok, true); assert.equal(ok.counter, Math.floor(now / 30000));
  assert.equal(verifyTotp(secret, code, { now, lastCounter: ok.counter }).ok, false, '同 counter 重放必须失败');
  assert.equal(verifyTotp(secret, code, { now: now + 3 * TOTP_PERIOD * 1000 }).ok, false, '超过 ±1 时间窗必须失败');
  assert.equal(verifyTotp(secret, 'abcdef', { now }).ok, false);
  assert.throws(() => base32Decode('not-base32!'), /Base32/);
  const uri = otpauthUri({ secret, username: '用户 A' });
  assert.match(uri, /^otpauth:\/\/totp\/Fufu:/); assert.ok(uri.includes(`secret=${secret}`) && uri.includes('digits=6') && uri.includes('period=30') && uri.includes('issuer=Fufu'));
  const codes = generateRecoveryCodes(10); assert.equal(new Set(codes).size, 10, '不重复');
  assert.ok(codes.every((c) => /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/.test(c)), 'v2 恢复码为5组20字符随机码');
  const pepper = crypto.randomBytes(32);
  assert.throws(() => hashRecoveryCodes(codes), /至少 256 位/);
  const hashes = hashRecoveryCodes(codes, pepper); assert.ok(hashes.every((h) => /^hmac-sha256:v1:[a-f0-9]{64}$/.test(h) && !codes.some((c) => h.includes(c.replaceAll('-', '')))));
  const otherPepper = hashRecoveryCodes(codes, crypto.randomBytes(32)); assert.notDeepEqual(otherPepper, hashes, '不同 pepper 不应得到可比较的同一摘要');
  const use = verifyRecoveryCode(codes[3].toLowerCase().replaceAll('-', ' '), hashes, { pepper }); assert.equal(use.ok, true); assert.equal(use.remaining.length, 9);
  assert.equal(verifyRecoveryCode(codes[3], use.remaining, { pepper }).ok, false, '已使用恢复码不能复用');
  assert.equal(verifyRecoveryCode(codes[4], use.remaining, { pepper: crypto.randomBytes(32) }).ok, false, '错误 pepper 不可验证');
  assert.equal(verifyRecoveryCode(codes[4], use.remaining, { pepper }).ok, true);
  // 旧版 12 字符恢复码仍可一次性兼容验证；新生成绝不回退旧格式。
  const legacy = 'ABCD-EFGH-JKLM'; const legacyHashes = [legacyRecoveryHash(legacy)];
  assert.equal(verifyRecoveryCode(legacy.toLowerCase(), legacyHashes, { pepper }).ok, true);
  assert.equal(verifyRecoveryCode(legacy, legacyHashes, { pepper }).ok, true, '旧码验证不依赖新 pepper');
});

test('真实网关 TOTP：DPAPI 落盘、密码后挑战、错误/重放拒绝、恢复码一次性消费、轮换与关闭、管理员密码重置清除', async () => {
  const dataDir = path.join(TMP, 'gateway');
  const gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const login = (password, totpCode) => fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password, deviceName: 'totp-test-phone', ...(totpCode !== undefined ? { totpCode } : {}) }) });
  try {
    const first = await login('admin123456'); assert.equal(first.status, 200); const firstData = await first.json(); const id = firstData.account.id; const auth = { Authorization: `Bearer ${firstData.token}`, 'Content-Type': 'application/json' };
    assert.equal(firstData.account.totpEnabled, false);
    let status = await fetch(base + '/api/account/totp', { headers: auth }).then((r) => r.json()); assert.deepEqual(status, { enabled: false, recoveryCodesRemaining: 0, recoveryFormat: 'none', pending: false });
    assert.equal((await fetch(base + '/api/account/totp/setup', { method: 'POST', headers: auth, body: JSON.stringify({ currentPassword: 'wrong-password' }) })).status, 400);
    const setup = await fetch(base + '/api/account/totp/setup', { method: 'POST', headers: auth, body: JSON.stringify({ currentPassword: 'admin123456' }) }).then((r) => r.json());
    assert.match(setup.secret, /^[A-Z2-7]{32}$/); assert.equal(setup.recoveryCodes.length, 10); assert.ok(setup.recoveryCodes.every((c) => /^([A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/.test(c))); assert.match(setup.otpauthUri, /^otpauth:\/\/totp\//);
    const rowPending = gw.store.getAccount(id); assert.ok(rowPending.totp_secret_enc.startsWith('dpapi:v1:')); assert.ok(!rowPending.totp_secret_enc.includes(setup.secret)); assert.equal(rowPending.totp_enabled_at, null);
    const rawDb = fs.readFileSync(path.join(dataDir, 'jinshan.db')).toString('latin1');
    assert.ok(!rawDb.includes(setup.secret) && setup.recoveryCodes.every((c) => !rawDb.includes(c)), '数据库不得存明文 TOTP 密钥或恢复码');
    assert.ok(JSON.parse(rowPending.totp_recovery_json).every((h) => h.startsWith('hmac-sha256:v1:')), '新恢复码只存带 pepper 的 HMAC-SHA256');
    const pepperFile = path.join(dataDir, 'recovery-pepper.dpapi'); const storedPepper = fs.readFileSync(pepperFile, 'utf8');
    if (process.platform === 'win32') assert.ok(storedPepper.startsWith('dpapi:v1:'), '恢复码 pepper 由 DPAPI 保护，不是明文文件');
    assert.ok(setup.recoveryCodes.every((c) => !rawDb.includes(c)), '数据库不含恢复码明文');
    assert.equal((await fetch(base + '/api/account/totp/enable', { method: 'POST', headers: auth, body: JSON.stringify({ code: '000000' }) })).status, 400);
    let now = Date.now(); const enableCode = totpAt(setup.secret, now);
    const enabled = await fetch(base + '/api/account/totp/enable', { method: 'POST', headers: auth, body: JSON.stringify({ code: enableCode }) }).then((r) => r.json());
    assert.equal(enabled.ok, true); assert.equal(enabled.enabled, true); assert.equal(enabled.account.totpEnabled, true);
    // 已启用账户：正确密码但缺验证码/错码/重放已用过的启用码都拒绝；不签发设备令牌。
    let r = await login('admin123456'); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'totp_required');
    r = await login('admin123456', '000000'); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'totp_invalid');
    r = await login('admin123456', enableCode); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'totp_invalid');
    const nextCode = totpAt(setup.secret, now + 30000);
    r = await login('wrong-password', nextCode); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'invalid_credentials');
    r = await login('admin123456', nextCode); assert.equal(r.status, 200); const second = await r.json(); assert.ok(second.token); assert.equal(second.account.totpEnabled, true);
    assert.ok(second.token.length > 20); const auth2 = { Authorization: `Bearer ${second.token}`, 'Content-Type': 'application/json' };
    r = await login('admin123456', nextCode); assert.equal(r.status, 401, '同一 TOTP 码不可再次用于登录');
    // 恢复码可作为第二因素，一次使用后立即失效。
    r = await login('admin123456', setup.recoveryCodes[0].toLowerCase()); assert.equal(r.status, 200); const recoveryLogin = await r.json(); assert.ok(recoveryLogin.token);
    r = await login('admin123456', setup.recoveryCodes[0]); assert.equal(r.status, 401);
    status = await fetch(base + '/api/account/totp', { headers: auth2 }).then((r) => r.json()); assert.equal(status.enabled, true); assert.equal(status.recoveryCodesRemaining, 9); assert.equal(status.recoveryFormat, 'v2');
    // 轮换要求当前密码 + 当前第二因素；旧恢复码立即失效，新恢复码只返回一次。
    const manage = (code, password = 'admin123456') => fetch(base + '/api/account/totp/recovery-codes', { method: 'POST', headers: auth2, body: JSON.stringify({ currentPassword: password, code }) });
    r = await manage(setup.recoveryCodes[1], 'wrong'); assert.equal(r.status, 400);
    r = await manage(setup.recoveryCodes[1]); assert.equal(r.status, 200); const rotated = await r.json(); assert.equal(rotated.recoveryCodes.length, 10);
    assert.notDeepEqual(rotated.recoveryCodes, setup.recoveryCodes);
    r = await login('admin123456', setup.recoveryCodes[2]); assert.equal(r.status, 401, '旧恢复码在轮换后失效');
    r = await login('admin123456', rotated.recoveryCodes[0]); assert.equal(r.status, 200);
    status = await fetch(base + '/api/account/totp', { headers: auth2 }).then((r) => r.json()); assert.equal(status.recoveryCodesRemaining, 9);
    // 关闭两步验证：错误密码不关闭；正确密码 + 恢复码关闭；之后仅密码即可登录。
    const disable = (body) => fetch(base + '/api/account/totp/disable', { method: 'POST', headers: auth2, body: JSON.stringify(body) });
    assert.equal((await disable({ currentPassword: 'wrong', code: rotated.recoveryCodes[1] })).status, 400);
    assert.ok(gw.store.getAccount(id).totp_enabled_at, '失败尝试不得关闭');
    r = await disable({ currentPassword: 'admin123456', code: rotated.recoveryCodes[1] }); assert.equal(r.status, 200); assert.equal((await r.json()).enabled, false);
    const rowOff = gw.store.getAccount(id); assert.equal(rowOff.totp_enabled_at, null); assert.equal(rowOff.totp_secret_enc, ''); assert.equal(rowOff.totp_recovery_json, '[]');
    r = await login('admin123456'); assert.equal(r.status, 200);
    // 电脑端管理员重置密码是恢复通道：同时清除 TOTP 与待绑定秘密，并撤销旧会话。
    const loginAgain = await r.json(); const auth3 = { Authorization: `Bearer ${loginAgain.token}`, 'Content-Type': 'application/json' };
    const setup2 = await fetch(base + '/api/account/totp/setup', { method: 'POST', headers: auth3, body: JSON.stringify({ currentPassword: 'admin123456' }) }).then((r) => r.json());
    assert.equal((await fetch(base + '/api/account/totp/enable', { method: 'POST', headers: auth3, body: JSON.stringify({ code: totpAt(setup2.secret, Date.now()) }) })).status, 200);
    const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
    const reset = await fetch(`${base}/api/admin/accounts/${id}`, { method: 'PUT', headers: admin, body: JSON.stringify({ password: 'NewStrongAdminPass-2026' }) }).then((r) => r.json());
    assert.equal(reset.passwordReset, true); assert.equal(reset.totpReset, true); assert.equal(reset.account.totpEnabled, false);
    assert.equal(gw.store.getAccount(id).totp_secret_enc, '');
    assert.equal((await fetch(base + '/api/me', { headers: auth3 })).status, 401, '重置密码撤销旧手机会话');
    assert.equal(gw.store.getAccount(id).totp_enabled_at, null, '重置密码同时清除 TOTP，之后新密码登录无需旧验证器');
  } finally { await gw.close(); }
});
