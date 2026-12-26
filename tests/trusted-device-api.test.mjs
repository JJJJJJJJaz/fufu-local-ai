import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';
import { createSoftwareDeviceKeyPairForTest } from '../src/trusted-device.mjs';
import { Store } from '../src/store.mjs';
import { hashPassword } from '../src/account.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-trusted-api-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const headersJson = { 'Content-Type': 'application/json' };

test('v0.8 可信设备 API（模拟手机密钥）：本机一次性配对、管理员密码公网停用、随机挑战签名登录、重放/错签拒绝、撤销即时踢会话；普通用户密码登录不受影响', async () => {
  const gw = createGateway({ dataDir: path.join(TMP, 'data'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, adminTrustedOnly: true, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const adminHeaders = { 'X-Admin-Token': gw.adminToken, ...headersJson };
  const adminId = gw.store.getDefaultAdmin().id;
  try {
    // 普通成员仍可通过邀请码注册、用密码登录；不要求可信设备。
    const invite = await fetch(base + '/api/admin/invitations', { method: 'POST', headers: adminHeaders, body: JSON.stringify({ ttlMinutes: 60 }) }).then((r) => r.json());
    const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: headersJson, body: JSON.stringify({ username: 'family_member', password: 'FamilyMemberPass-2026', inviteCode: invite.invitation.code, deviceName: '家人手机' }) });
    assert.equal(reg.status, 200); const family = await reg.json(); assert.equal(family.account.role, 'user');
    // 唯一管理员硬约束：普通成员不能提权；唯一管理员也不能被降级或删除。
    let roleTry = await fetch(`${base}/api/admin/accounts/${family.account.id}`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ role: 'admin' }) });
    assert.equal(roleTry.status, 403); assert.equal((await roleTry.json()).error.type, 'single_admin_required');
    assert.equal(gw.store.getAccount(family.account.id).role, 'user');
    roleTry = await fetch(`${base}/api/admin/accounts/${adminId}`, { method: 'PUT', headers: adminHeaders, body: JSON.stringify({ role: 'user' }) });
    assert.equal(roleTry.status, 403); assert.equal((await roleTry.json()).error.type, 'single_admin_required');
    assert.equal(gw.store.getAccount(adminId).role, 'admin');
    assert.equal(gw.store.countActiveAdmins(), 1);
    assert.throws(() => gw.store.db.prepare("UPDATE accounts SET role = 'admin' WHERE id = ?").run(family.account.id), /UNIQUE|constraint/i, '即使绕过 API，数据库唯一索引也拒绝第二管理员');
    const deleteAdminTry = await fetch(`${base}/api/admin/accounts/${adminId}`, { method: 'DELETE', headers: adminHeaders }); assert.ok([400, 403, 409].includes(deleteAdminTry.status));
    assert.ok(gw.store.getAccount(adminId), '唯一管理员不可被删除');
    assert.equal((await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${family.token}` } })).status, 200);
    // 没有可信设备时拒绝管理员密码登录，即使密码正确。
    const pwLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username: adminId === '' ? '' : gw.store.getDefaultAdmin().username, password: 'admin123456', deviceName: '陌生浏览器' }) });
    assert.equal(pwLogin.status, 403); assert.equal((await pwLogin.json()).error.type, 'admin_trusted_device_required');
    // 电脑本机管理密钥生成一次性高熵配对码；列表初始为空。
    let list = await fetch(base + '/api/admin/admin-devices', { headers: adminHeaders }).then((r) => r.json()); assert.equal(list.adminTrustedOnly, true); assert.deepEqual(list.devices, []);
    const pairing = await fetch(base + '/api/admin/admin-devices/pairing-codes', { method: 'POST', headers: adminHeaders, body: JSON.stringify({ nameHint: '管理员手机', ttlMinutes: 5 }) }).then((r) => r.json());
    assert.ok(pairing.code.length >= 43); assert.equal(pairing.ttlMinutes, 5);
    const rawPairRow = JSON.stringify(gw.store.db.prepare('SELECT * FROM admin_device_pairings').all()); assert.ok(!rawPairRow.includes(pairing.code), '数据库只存配对码哈希，不存原始码');
    const phone = createSoftwareDeviceKeyPairForTest();
    let r = await fetch(base + '/api/auth/admin-device/pair', { method: 'POST', headers: headersJson, body: JSON.stringify({ code: pairing.code, name: '我的管理员手机', publicKeySpki: phone.spkiBase64 }) });
    assert.equal(r.status, 200); const paired = await r.json(); assert.equal(paired.accountId, adminId); assert.ok(paired.credentialId.startsWith('cred_'));
    r = await fetch(base + '/api/auth/admin-device/pair', { method: 'POST', headers: headersJson, body: JSON.stringify({ code: pairing.code, name: '重放攻击', publicKeySpki: createSoftwareDeviceKeyPairForTest().spkiBase64 }) }); assert.equal(r.status, 400, '配对码只能消费一次');
    list = await fetch(base + '/api/admin/admin-devices', { headers: adminHeaders }).then((x) => x.json()); assert.equal(list.devices.length, 1); assert.equal(list.devices[0].active, true); assert.equal(list.devices[0].name, '我的管理员手机'); assert.ok(!JSON.stringify(list).includes(phone.spkiBase64), '管理列表不回显公钥原文，更无私钥');
    const rawCred = JSON.stringify(gw.store.db.prepare('SELECT * FROM admin_trusted_credentials').all()); assert.ok(!rawCred.includes('PRIVATE KEY'));
    // 错误凭证/未批准/伪造签名都拒绝。
    assert.equal((await fetch(base + '/api/auth/admin-device/challenge', { method: 'POST', headers: headersJson, body: JSON.stringify({ credentialId: 'cred_not_exists' }) })).status, 401);
    const ch1 = await fetch(base + '/api/auth/admin-device/challenge', { method: 'POST', headers: headersJson, body: JSON.stringify({ credentialId: paired.credentialId }) }).then((x) => x.json());
    const other = createSoftwareDeviceKeyPairForTest();
    r = await fetch(base + '/api/auth/admin-device/verify', { method: 'POST', headers: headersJson, body: JSON.stringify({ challengeId: ch1.challengeId, signature: other.sign(Buffer.from(ch1.payloadBase64, 'base64')) }) }); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'admin_device_signature_invalid');
    // 失败验证不消耗挑战？本设计验签失败不消费挑战；用正确手机私钥对同一官方 payload 签名可通过（仍需未过期）。
    r = await fetch(base + '/api/auth/admin-device/verify', { method: 'POST', headers: headersJson, body: JSON.stringify({ challengeId: ch1.challengeId, signature: phone.sign(Buffer.from(ch1.payloadBase64, 'base64')) }) });
    assert.equal(r.status, 200); const login = await r.json(); assert.equal(login.authMethod, 'admin-trusted-device'); assert.ok(login.token.length > 30); assert.ok(login.expiresAt > Date.now()); assert.equal(login.account.role, 'admin');
    const auth = { Authorization: `Bearer ${login.token}`, ...headersJson };
    assert.equal((await fetch(base + '/api/me', { headers: auth })).status, 200, '签名登录得到的管理员会话可正常使用');
    r = await fetch(base + '/api/auth/admin-device/verify', { method: 'POST', headers: headersJson, body: JSON.stringify({ challengeId: ch1.challengeId, signature: phone.sign(Buffer.from(ch1.payloadBase64, 'base64')) }) }); assert.equal(r.status, 401, '同一个挑战/签名不可重放');
    const ch2 = await fetch(base + '/api/auth/admin-device/challenge', { method: 'POST', headers: headersJson, body: JSON.stringify({ credentialId: paired.credentialId }) }).then((x) => x.json());
    assert.notEqual(ch2.payloadBase64, ch1.payloadBase64, '每次挑战 nonce 不同');
    // 电脑本机撤销设备 → 该设备签发的会话即时失效、不能获取新挑战或完成旧挑战。
    r = await fetch(`${base}/api/admin/admin-devices/${paired.credentialId}`, { method: 'DELETE', headers: adminHeaders }); assert.equal(r.status, 200); assert.equal((await r.json()).revokedSessions, 1);
    r = await fetch(base + '/api/me', { headers: auth }); assert.equal(r.status, 401); assert.equal((await r.json()).error.type, 'auth_failed');
    assert.equal((await fetch(base + '/api/auth/admin-device/challenge', { method: 'POST', headers: headersJson, body: JSON.stringify({ credentialId: paired.credentialId }) })).status, 401);
    r = await fetch(base + '/api/auth/admin-device/verify', { method: 'POST', headers: headersJson, body: JSON.stringify({ challengeId: ch2.challengeId, signature: phone.sign(Buffer.from(ch2.payloadBase64, 'base64')) }) }); assert.equal(r.status, 401, '撤销前签发但尚未使用的挑战不能登录');
    list = await fetch(base + '/api/admin/admin-devices', { headers: adminHeaders }).then((x) => x.json()); assert.equal(list.devices[0].active, false); assert.ok(list.devices[0].revokedAt);
    // 普通成员未被强制设备绑定，也不因管理员设备撤销而失效。
    assert.equal((await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${family.token}` } })).status, 200);
    const familyAgain = await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username: 'family_member', password: 'FamilyMemberPass-2026', deviceName: '家人第二台设备' }) }); assert.equal(familyAgain.status, 200);
  } finally { await gw.close(); }
});

test('v0.8 唯一管理员迁移安全：已有多个管理员的旧库启用严格模式时拒绝启动并提示人工处理，不静默降权任何账户', () => {
  const dir = path.join(TMP, 'legacy-multi'); fs.mkdirSync(dir, { recursive: true });
  const store = new Store(dir); const now = Date.now();
  store.createAccount({ id: 'acct_second', username: 'legacy_helper', usernameNorm: 'legacy_helper', passwordHash: hashPassword('LegacyHelperPass-2026'), role: 'admin', now });
  assert.equal(store.countActiveAdmins(), 2, '旧普通模式数据库确实可含两个管理员'); store.close();
  assert.throws(() => createGateway({ dataDir: dir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, adminTrustedOnly: true, logger: quiet }), /要求恰好一个管理员账户.*当前数据库有 2 个.*不会静默降权/);
  const reopened = new Store(dir); assert.equal(reopened.countActiveAdmins(), 2, '拒绝启动后保留原管理员行供人工决定'); reopened.close();
});

test('v0.8 首次配对自动启用并持久化严格模式：升级未配对前密码兼容不锁死；配对后旧密码会话失效、密码停用；重启仍保持', async () => {
  const dataDir = path.join(TMP, 'auto-activate'); fs.mkdirSync(dataDir, { recursive: true });
  let gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`;
  try {
    const adminHeaders = { 'X-Admin-Token': gw.adminToken, ...headersJson }; const username = gw.store.getDefaultAdmin().username;
    let list = await fetch(base + '/api/admin/admin-devices', { headers: adminHeaders }).then((r) => r.json()); assert.equal(list.adminTrustedOnly, false, '未配对旧式实例升级后先兼容');
    let r = await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username, password: 'admin123456', deviceName: '旧密码会话' }) }); assert.equal(r.status, 200); const oldPasswordSession = await r.json();
    const pairing = await fetch(base + '/api/admin/admin-devices/pairing-codes', { method: 'POST', headers: adminHeaders, body: JSON.stringify({ nameHint: '手机', ttlMinutes: 5 }) }).then((x) => x.json());
    const phone = createSoftwareDeviceKeyPairForTest();
    r = await fetch(base + '/api/auth/admin-device/pair', { method: 'POST', headers: headersJson, body: JSON.stringify({ code: pairing.code, name: '首次配对手机', publicKeySpki: phone.spkiBase64 }) }); assert.equal(r.status, 200); const cred = await r.json(); assert.equal(cred.adminTrustedOnly, true);
    assert.equal(gw.store.getSetting('admin_trusted_only'), '1', '策略持久化到数据库');
    r = await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${oldPasswordSession.token}` } }); assert.equal(r.status, 403, '旧管理员密码会话在启用后立即失去管理员访问'); assert.equal((await r.json()).error.type, 'admin_trusted_device_required');
    r = await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username, password: 'admin123456', deviceName: '另一陌生浏览器' }) }); assert.equal(r.status, 403); assert.equal((await r.json()).error.type, 'admin_trusted_device_required');
    let challenge = await fetch(base + '/api/auth/admin-device/challenge', { method: 'POST', headers: headersJson, body: JSON.stringify({ credentialId: cred.credentialId }) }).then((x) => x.json());
    r = await fetch(base + '/api/auth/admin-device/verify', { method: 'POST', headers: headersJson, body: JSON.stringify({ challengeId: challenge.challengeId, signature: phone.sign(Buffer.from(challenge.payloadBase64, 'base64')) }) }); assert.equal(r.status, 200); const trustedSession = await r.json();
    assert.equal((await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${trustedSession.token}` } })).status, 200);
    await gw.close(); gw = null;
    gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); addr = await gw.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${addr.port}`;
    const headers2 = { 'X-Admin-Token': gw.adminToken, ...headersJson };
    list = await fetch(base + '/api/admin/admin-devices', { headers: headers2 }).then((x) => x.json()); assert.equal(list.adminTrustedOnly, true, '重启保持严格模式'); assert.equal(list.devices.length, 1);
    r = await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username, password: 'admin123456', deviceName: '重启后浏览器' }) }); assert.equal(r.status, 403);
    assert.equal((await fetch(base + '/api/me', { headers: { Authorization: `Bearer ${trustedSession.token}` } })).status, 200, '重启后已配对设备会话仍有效');
    // 即使撤销全部可信设备，也不能退回密码登录；仍由电脑本机管理密钥生成新码恢复。
    await fetch(`${base}/api/admin/admin-devices/${cred.credentialId}`, { method: 'DELETE', headers: headers2 });
    assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: headersJson, body: JSON.stringify({ username, password: 'admin123456', deviceName: '撤销后尝试退回密码' }) })).status, 403);
    r = await fetch(base + '/api/admin/admin-devices/pairing-codes', { method: 'POST', headers: headers2, body: JSON.stringify({ nameHint: '替换手机', ttlMinutes: 5 }) }); assert.equal(r.status, 200, '电脑本机仍能配对替换');
  } finally { try { if (gw) await gw.close(); } catch { /* ignore */ } }
});
