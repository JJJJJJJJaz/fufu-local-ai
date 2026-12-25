import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(ROOT, '.tmp', `accounts-${Date.now()}`);
let mock, gw, base, otherGw, otherBase;
const S = {};

async function admin(pathname, options = {}) {
  const headers = { ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Admin-Token': gw.adminToken, ...(options.headers || {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* sse */ }
  return { status: res.status, json, text, headers: res.headers };
}
async function phone(pathname, token, options = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* sse */ }
  return { status: res.status, json, text, headers: res.headers };
}
async function invite(ttlMinutes = 60) {
  const res = await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes } });
  assert.equal(res.status, 200, res.text);
  return res.json.invitation;
}
async function register(username, password, inviteCode, deviceName = '测试手机') {
  return phone('/api/auth/register', null, { body: { username, password, inviteCode, deviceName } });
}
async function login(username, password, deviceName = '登录设备') {
  return phone('/api/auth/login', null, { body: { username, password, deviceName } });
}
function parseSse(text) {
  return text.replace(/\r\n/g, '\n').split('\n\n').map((b) => b.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n')).filter(Boolean).map((d) => JSON.parse(d));
}

before(async () => {
  mock = await startMockUpstream();
  const dataDir = path.join(TMP, 'data');
  gw = createGateway({ dataDir, machineId: 'test-machine-A', env: { QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error() {}, log() {}, warn() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${addr.port}`;
  assert.equal((await admin('/api/admin/models/local_default', { method: 'PUT', body: { baseUrl: mock.url, apiKey: MOCK_API_KEY, contextWindow: 8192, maxTokens: 1024, autoCompress: false } })).status, 200);
});
after(async () => {
  try { await otherGw?.close(); } catch { /* ignore */ }
  try { await gw?.close(); } catch { /* ignore */ }
  try { await mock?.close(); } catch { /* ignore */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('01 全新数据库初始化默认管理员 admin，密码只保存 scrypt 哈希；未登录无法使用任何账户接口', async () => {
  const account = gw.store.getDefaultAdmin();
  assert.equal(account.username, 'admin');
  assert.equal(account.role, 'admin');
  assert.match(account.password_hash, /^scrypt\$16384\$8\$1\$/);
  assert.ok(!account.password_hash.includes('admin123456'));
  assert.ok(!fs.readFileSync(gw.store.file).includes('admin123456'));
  for (const [method, url] of [['GET', '/api/me'], ['GET', '/api/conversations'], ['POST', '/api/chat'], ['GET', '/api/account/invitations'], ['POST', '/api/account/invitations']]) {
    const r = await phone(url, null, method === 'GET' ? {} : { body: {} });
    assert.equal(r.status, 401, `${method} ${url} 应要求登录`);
    assert.equal(r.json.error.type, 'auth_required');
    assert.ok(!r.text.includes('admin'));
  }
  const legacy = await phone('/api/pair', null, { body: { code: 'AAAAAAAA', deviceName: '旧流程' } });
  assert.equal(legacy.status, 404, '旧的扫码直接绑定接口应已停用');
  const html = await fetch(base + '/').then((r) => r.text());
  assert.match(html, /authView/);
  assert.match(html, /用邀请码注册/);
});

test('02 默认管理员可登录；登录即绑定设备到账户，会话令牌只保存哈希；桌面可生成本机绑定邀请码', async () => {
  const bad = await login('admin', 'wrong-password');
  assert.equal(bad.status, 401);
  assert.equal(bad.json.error.type, 'invalid_credentials');
  const ok = await login('admin', 'admin123456', '管理员手机');
  assert.equal(ok.status, 200, ok.text);
  assert.equal(ok.json.account.username, 'admin');
  assert.equal(ok.json.account.isAdmin, true);
  assert.equal(ok.json.device.name, '管理员手机');
  assert.ok(!ok.text.includes('password_hash') && !ok.text.includes('admin123456'));
  S.tokenAdmin = ok.json.token;
  S.deviceAdmin = ok.json.device.id;
  const device = gw.store.getDevice(S.deviceAdmin);
  assert.equal(device.account_id, ok.json.account.id);
  assert.equal(device.token_hash, crypto.createHash('sha256').update(S.tokenAdmin).digest('hex'));
  assert.ok(!device.token_hash.includes(S.tokenAdmin));
  const me = await phone('/api/me', S.tokenAdmin);
  assert.equal(me.status, 200);
  assert.equal(me.json.account.username, 'admin');
  assert.equal(me.json.capabilities.canCreateInvitations, true);
  assert.equal(me.json.device.id, S.deviceAdmin);
  assert.ok(Array.isArray(me.json.models));

  const inv = await invite(60);
  assert.ok(inv.active);
  assert.match(inv.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/);
  assert.equal(inv.displayCode, `${inv.code.slice(0, 4)}-${inv.code.slice(4, 8)}-${inv.code.slice(8)}`);
  assert.equal(inv.boundToThisMachine, true);
  assert.equal(inv.createdByType, 'desktop');
  assert.ok(inv.expiresAt > Date.now());
  S.inviteMachine = inv.code;
  const invRow = gw.store.getInvitation(inv.code);
  assert.equal(invRow.machine_id, gw.store.machineId || invRow.machine_id);
  assert.notEqual(invRow.machine_id, '');
});

test('03 邀请码与本机绑定且一次性：另一台电脑实例无法使用；失败不消耗用户名以外的账户数据', async () => {
  otherGw = createGateway({ dataDir: gw.dataDir, machineId: 'test-machine-B', adminToken: gw.adminToken, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error() {}, log() {}, warn() {} } });
  const addr = await otherGw.listen(0, '127.0.0.1');
  otherBase = `http://127.0.0.1:${addr.port}`;
  const cross = await fetch(otherBase + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '跨机用户', password: 'password123', inviteCode: S.inviteMachine, deviceName: '另一台电脑' }) });
  assert.equal(cross.status, 400);
  assert.equal((await cross.json()).error.type, 'invite_invalid');
  assert.equal(gw.store.getAccountByUsernameNorm('跨机用户'), null);
  assert.equal(gw.store.getInvitation(S.inviteMachine).used_at, null, '跨机注册失败不得消耗本机邀请码');

  assert.equal((await register('Alice', 'short', S.inviteMachine)).json.error.type, 'invalid_password');
  assert.equal((await register('A', 'password123', S.inviteMachine)).json.error.type, 'invalid_username');
  assert.equal((await register('Alice', 'password123', 'WRONG-INVITE')).json.error.type, 'invite_invalid');

  const alice = await register('Alice', 'alice-pass-123', S.inviteMachine, 'Alice 手机 A');
  assert.equal(alice.status, 200, alice.text);
  assert.equal(alice.json.account.username, 'Alice');
  assert.equal(alice.json.account.isAdmin, false);
  S.tokenA = alice.json.token; S.deviceA = alice.json.device.id; S.accountA = alice.json.account.id;
  assert.equal(gw.store.getDevice(S.deviceA).account_id, S.accountA);
  assert.equal(gw.store.getInvitation(S.inviteMachine).used_at !== null, true);
  assert.equal(gw.store.getInvitation(S.inviteMachine).used_by_account_id, S.accountA);
  const reuse = await register('Alice2', 'password123', S.inviteMachine);
  assert.equal(reuse.status, 400);
  assert.equal(reuse.json.error.type, 'invite_invalid');
  const rawDb = fs.readFileSync(gw.store.file);
  assert.ok(!rawDb.includes('alice-pass-123'));
  assert.ok(!rawDb.includes(Buffer.from('alice-pass-123').toString('hex')));

  const dupInvite = await invite();
  const duplicate = await register('alice', 'another-pass-456', dupInvite.code);
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.json.error.type, 'username_taken');
  assert.equal(gw.store.getInvitation(dupInvite.code).used_at, null, '重名导致注册失败时邀请码不得被消耗');
  S.inviteDup = dupInvite.code;
});

test('04 邀请码权限：普通账户不能生成/查看/撤销；默认管理员手机端可生成、列出和撤销；过期邀请不可注册', async () => {
  for (const [method, url] of [['GET', '/api/account/invitations'], ['POST', '/api/account/invitations']]) {
    const r = await phone(url, S.tokenA, method === 'POST' ? { body: { ttlMinutes: 60 } } : {});
    assert.equal(r.status, 403, `普通账户 ${method} ${url}`);
    assert.equal(r.json.error.type, 'admin_required');
  }
  const created = await phone('/api/account/invitations', S.tokenAdmin, { body: { ttlMinutes: 120 } });
  assert.equal(created.status, 200, created.text);
  const inv = created.json.invitation;
  assert.equal(inv.createdByType, 'account');
  assert.equal(inv.createdByName, 'admin');
  assert.equal(inv.boundToThisMachine, true);
  const list = await phone('/api/account/invitations', S.tokenAdmin);
  assert.ok(list.json.invitations.some((i) => i.code === inv.code && i.active));
  const rev = await phone(`/api/account/invitations/${inv.code}`, S.tokenAdmin, { method: 'DELETE' });
  assert.equal(rev.status, 200);
  const after = gw.store.getInvitation(inv.code);
  assert.ok(after.revoked_at > 0);
  assert.equal((await register('RevokedUser', 'password123', inv.code)).json.error.type, 'invite_invalid');

  // 过期的邀请码同样无法注册
  const expiredInvite = await invite();
  gw.store.db.prepare('UPDATE invitations SET expires_at = ? WHERE code = ?').run(Date.now() - 1000, expiredInvite.code);
  assert.equal((await register('ExpiredUser', 'password123', expiredInvite.code)).json.error.type, 'invite_invalid');

  // 普通用户不能访问电脑端管理 API
  const noAdmin = await phone('/api/admin/accounts', S.tokenAdmin);
  assert.equal(noAdmin.status, 401);
  assert.equal(noAdmin.json.error.type, 'admin_auth_required');
});

test('05 同一账户多设备登录：设备均归属账户；新设备登录后同步该账户此前全部对话与完整消息；账户间严格隔离', async () => {
  // Alice 在设备 A 上进行第一轮对话
  const first = await phone('/api/chat', S.tokenA, { body: { message: 'Alice 的第一段历史对话' } });
  assert.equal(first.status, 200, first.text.slice(0, 200));
  const ev1 = parseSse(first.text);
  assert.ok(ev1.some((e) => e.type === 'done'));
  const convA = gw.store.listConversations(S.accountA)[0];
  assert.ok(convA);
  assert.equal(convA.account_id, S.accountA);
  assert.equal(gw.store.getMessages(convA.id).length, 2);
  // 同账户在设备 B 登录（默认管理员在手机端先提供一个新邀请？不需要：已有账户直接密码登录）
  const secondLogin = await login('Alice', 'alice-pass-123', 'Alice 第二台手机');
  assert.equal(secondLogin.status, 200, secondLogin.text);
  S.tokenA2 = secondLogin.json.token; S.deviceA2 = secondLogin.json.device.id;
  assert.equal(secondLogin.json.account.id, S.accountA);
  assert.notEqual(S.deviceA, S.deviceA2);
  const devicesA = (await admin('/api/admin/devices')).json.devices.filter((d) => d.accountUsername === 'Alice');
  assert.equal(devicesA.length, 2);
  assert.ok(devicesA.every((d) => d.accountId === S.accountA && d.revokedAt === null));
  // 新设备登录即可拿到该账户的全部历史元数据与正文
  const listB = await phone('/api/conversations', S.tokenA2);
  assert.equal(listB.status, 200);
  assert.equal(listB.json.account.username, 'Alice');
  assert.equal(listB.json.conversations.length, 1);
  assert.equal(listB.json.conversations[0].id, convA.id);
  const detailB = await phone(`/api/conversations/${convA.id}`, S.tokenA2);
  assert.equal(detailB.status, 200);
  assert.equal(detailB.json.messages.length, 2);
  assert.equal(detailB.json.messages[0].content, 'Alice 的第一段历史对话');
  // 第二台设备发起新对话，设备 A 同样看到两段
  const secondChat = await phone('/api/chat', S.tokenA2, { body: { message: 'Alice 在第二台设备上的新对话' } });
  assert.equal(secondChat.status, 200, secondChat.text.slice(0, 200));
  const listA = await phone('/api/conversations', S.tokenA);
  assert.equal(listA.json.conversations.length, 2);
  assert.ok(listA.json.conversations.some((c) => c.title.startsWith('Alice 的第一段')));
  const convIds = gw.store.listConversations(S.accountA).map((c) => c.id);
  assert.equal(new Set(convIds).size, 2);

  // 另一个账户 Bob 通过新邀请码注册：看不到也打不开 Alice 的任何对话
  const bobInv = await invite();
  const bob = await register('Bob', 'bob-pass-12345', bobInv.code, 'Bob 手机');
  assert.equal(bob.status, 200, bob.text);
  S.tokenB = bob.json.token; S.deviceB = bob.json.device.id; S.accountB = bob.json.account.id;
  const bobList = await phone('/api/conversations', S.tokenB);
  assert.equal(bobList.json.conversations.length, 0);
  const bobRead = await phone(`/api/conversations/${convA.id}`, S.tokenB);
  assert.equal(bobRead.status, 404);
  const bobChat = await phone('/api/chat', S.tokenB, { body: { message: 'Bob 自己的对话' } });
  assert.equal(bobChat.status, 200);
  const bobConvs = gw.store.listConversations(S.accountB);
  assert.equal(bobConvs.length, 1);
  const aliceAfterBob = await phone('/api/conversations', S.tokenA);
  assert.equal(aliceAfterBob.json.conversations.length, 2);
  assert.ok(!aliceAfterBob.json.conversations.some((c) => c.id === bobConvs[0].id));
  // 直接向 Alice 对话发 Bob 的令牌也不能续写
  const hijack = await phone('/api/chat', S.tokenB, { body: { conversationId: convA.id, message: '越权续写' } });
  assert.equal(hijack.status, 404);
  const aliceMsgCount = gw.store.getMessages(convA.id).length;
  assert.equal(aliceMsgCount, 2);
  S.convA = convA.id;
});

test('06 退出登录只撤销当前设备，不影响同账户其他设备与历史；手机端修改密码', async () => {
  const out = await phone('/api/auth/logout', S.tokenA2, { method: 'POST' });
  assert.equal(out.status, 200);
  assert.equal((await phone('/api/me', S.tokenA2)).status, 401);
  assert.equal((await phone(`/api/conversations/${S.convA}`, S.tokenA)).status, 200);
  const revokedRow = gw.store.getDevice(S.deviceA2);
  assert.ok(revokedRow.revoked_at > 0);
  assert.equal(revokedRow.account_id, S.accountA);

  assert.equal((await phone('/api/account/password', S.tokenA, { body: { currentPassword: 'wrong-current', newPassword: 'alice-new-pass-456' } })).json.error.type, 'current_password_invalid');
  assert.equal((await phone('/api/account/password', S.tokenA, { body: { currentPassword: 'alice-pass-123', newPassword: 'short' } })).json.error.type, 'invalid_password');
  const changed = await phone('/api/account/password', S.tokenA, { body: { currentPassword: 'alice-pass-123', newPassword: 'alice-new-pass-456' } });
  assert.equal(changed.status, 200, changed.text);
  assert.equal((await login('Alice', 'alice-pass-123')).status, 401);
  const relogin = await login('Alice', 'alice-new-pass-456', 'Alice 新手机 A3');
  assert.equal(relogin.status, 200, relogin.text);
  S.tokenA3 = relogin.json.token; S.deviceA3 = relogin.json.device.id;
  const list = await phone('/api/conversations', S.tokenA3);
  assert.equal(list.json.conversations.length, 2, '改密后新登录仍同步原账户全部对话');
});

test('07 电脑端设置和修改管理员账户：改用户名、重置密码并使旧会话失效，调整角色且至少保留一名管理员', async () => {
  const accounts = await admin('/api/admin/accounts');
  assert.equal(accounts.status, 200);
  assert.ok(accounts.json.accounts.some((a) => a.username === 'admin' && a.role === 'admin'));
  assert.ok(accounts.json.accounts.every((a) => !('password_hash' in a)));
  // 最后一个管理员不能降为普通账户
  const last = await admin(`/api/admin/accounts/${accounts.json.accounts.find((a) => a.username === 'admin').id}`, { method: 'PUT', body: { role: 'user' } });
  assert.equal(last.status, 400);
  assert.equal(last.json.error.type, 'last_admin');
  // 修改管理员用户名和密码
  const adminId = accounts.json.accounts.find((a) => a.username === 'admin').id;
  const upd = await admin(`/api/admin/accounts/${adminId}`, { method: 'PUT', body: { username: '山主', role: 'admin', password: 'NewAdminPass789' } });
  assert.equal(upd.status, 200, upd.text);
  assert.equal(upd.json.account.username, '山主');
  assert.equal(upd.json.account.role, 'admin');
  assert.equal(upd.json.passwordReset, true);
  assert.ok(upd.json.revokedSessions >= 1);
  assert.ok(!upd.text.includes('NewAdminPass789') && !upd.text.includes('password_hash'));
  assert.equal((await phone('/api/me', S.tokenAdmin)).status, 401, '重置密码应使该账户旧手机会话失效');
  assert.equal((await login('admin', 'admin123456')).status, 401);
  assert.equal((await login('山主', 'admin123456')).status, 401);
  const relog = await login('山主', 'NewAdminPass789', '管理员新手机');
  assert.equal(relog.status, 200, relog.text);
  assert.equal(relog.json.account.isAdmin, true);
  S.tokenAdminNew = relog.json.token;
  // 提升 Alice 为管理员，普通账户的角色实时生效
  const accounts2 = (await admin('/api/admin/accounts')).json.accounts;
  const aliceId = accounts2.find((a) => a.username === 'Alice').id;
  const promote = await admin(`/api/admin/accounts/${aliceId}`, { method: 'PUT', body: { role: 'admin' } });
  assert.equal(promote.status, 200);
  assert.equal(promote.json.account.isAdmin, true);
  const aliceMe = await phone('/api/me', S.tokenA3);
  assert.equal(aliceMe.json.account.role, 'admin');
  const aliceInvite = await phone('/api/account/invitations', S.tokenA3, { body: { ttlMinutes: 60 } });
  assert.equal(aliceInvite.status, 200, '被电脑端提升为管理员后手机端即可生成邀请码');
  assert.equal(aliceInvite.json.invitation.createdByName, 'Alice');
  // 有两个管理员时可以降级原默认管理员
  const demoteOld = await admin(`/api/admin/accounts/${adminId}`, { method: 'PUT', body: { role: 'user' } });
  assert.equal(demoteOld.status, 200);
  assert.equal(demoteOld.json.account.isAdmin, false);
  assert.equal((await admin(`/api/admin/accounts/${adminId}`, { method: 'PUT', body: { role: 'admin' } })).status, 200, '重新设为管理员');
  // 将 Alice 降级后（还有山主管理员），再尝试降级最后一个管理员应失败
  assert.equal((await admin(`/api/admin/accounts/${aliceId}`, { method: 'PUT', body: { role: 'user' } })).status, 200);
  const lastAgain = await admin(`/api/admin/accounts/${adminId}`, { method: 'PUT', body: { role: 'user' } });
  assert.equal(lastAgain.status, 400);
  assert.equal(lastAgain.json.error.type, 'last_admin');
  // 重置 Alice 密码会撤销她所有手机登录，但保留她的历史
  const resetAlice = await admin(`/api/admin/accounts/${aliceId}`, { method: 'PUT', body: { password: 'AliceResetPass999' } });
  assert.equal(resetAlice.status, 200);
  assert.equal(resetAlice.json.passwordReset, true);
  assert.ok(resetAlice.json.revokedSessions >= 1);
  assert.equal((await phone('/api/me', S.tokenA3)).status, 401);
  S.accountA = aliceId;
});

test('08 删除设备只移除登录记录和令牌，不删除账户聊天历史；新登录仍可同步原对话', async () => {
  const before = gw.store.getMessages(S.convA).length;
  assert.ok(before >= 2);
  const purge = await admin(`/api/admin/devices/${S.deviceA}/permanent`, { method: 'DELETE' });
  assert.equal(purge.status, 200, purge.text);
  assert.equal(purge.json.deletedConversations, 0);
  assert.ok(purge.json.preservedConversations >= 1);
  assert.equal(gw.store.getDevice(S.deviceA), null);
  assert.equal((await phone('/api/me', S.tokenA)).status, 401);
  assert.equal(gw.store.getMessages(S.convA).length, before, '删除设备不得删消息');
  const convRow = gw.store.getConversation(S.convA);
  assert.equal(convRow.account_id, S.accountA);
  assert.equal(convRow.device_id, null, '账户历史保留，只解除原创建设备关联');
  const again = await login('Alice', 'AliceResetPass999', 'Alice 新设备');
  assert.equal(again.status, 200, again.text);
  const hist = await phone(`/api/conversations/${S.convA}`, again.json.token);
  assert.equal(hist.status, 200);
  assert.equal(hist.json.messages.length, before);
  assert.equal(hist.json.messages[0].content, 'Alice 的第一段历史对话');

  // 被撤销/删除的旧设备不能重新用旧令牌；删除不存在的设备返回 404
  assert.equal((await admin(`/api/admin/devices/${S.deviceA}/permanent`, { method: 'DELETE' })).status, 404);
});

test('09 电脑端导出对话记录：包含账户归属与完整原文/摘要，不泄露密码哈希、模型密钥、令牌或邀请码', async () => {
  const exp = await admin('/api/admin/export');
  assert.equal(exp.status, 200);
  assert.ok(!exp.text.includes(MOCK_API_KEY));
  assert.ok(!exp.text.includes('alice-new-pass-456') && !exp.text.includes('AliceResetPass999') && !exp.text.includes('NewAdminPass789'));
  assert.ok(!exp.text.includes('scrypt$'));
  assert.ok(!exp.text.includes(S.tokenAdminNew) && !exp.text.includes(S.tokenA));
  assert.ok(!('invitations' in exp.json), '导出不得包含有效邀请码');
  assert.ok(!exp.text.includes('aliceInvite'));
  const exportedAccounts = exp.json.accounts;
  assert.ok(exportedAccounts.some((a) => a.username === 'Alice'));
  assert.ok(exportedAccounts.every((a) => !('password_hash' in a)));
  assert.ok(exp.json.devices.every((d) => !('token_hash' in d)));
  const exportedConv = exp.json.conversations.find((c) => c.id === S.convA);
  assert.ok(exportedConv);
  assert.equal(exportedConv.account_id, S.accountA);
  const exportedMsgs = exp.json.messages.filter((m) => m.conversation_id === S.convA);
  assert.ok(exportedMsgs.length >= 2);
  assert.equal(exportedMsgs[0].content, 'Alice 的第一段历史对话');
  assert.ok(exp.json.messages.some((m) => m.content === 'Alice 在第二台设备上的新对话'));
  // Alice 在改密前设备 A 上还有对话记录，即使设备已删除，导出仍保留
  assert.ok(exportedConv.title.startsWith('Alice 的第一段'));
});

test('10 删除账户权限：普通用户不能管理账户；手机管理员只能删普通账户，不能删自己或其他管理员；最后管理员不可删', async () => {
  const owner = gw.store.getAccountByUsernameNorm('山主');
  S.adminId = owner.id;
  for (const [method, url] of [['GET', '/api/account/accounts'], ['DELETE', `/api/account/accounts/${owner.id}`]]) {
    const r = await phone(url, S.tokenB, { method });
    assert.equal(r.status, 403, `普通账户 ${method} ${url}`);
    assert.equal(r.json.error.type, 'admin_required');
  }
  const list = await phone('/api/account/accounts', S.tokenAdminNew);
  assert.equal(list.status, 200, list.text);
  assert.equal(list.json.currentAccountId, owner.id);
  assert.equal(list.json.canDeleteAdmins, false);
  assert.ok(list.json.accounts.some((a) => a.username === '山主' && a.role === 'admin'));
  assert.ok(list.json.accounts.some((a) => a.username === 'Alice' && a.role === 'user'));
  assert.ok(list.json.accounts.every((a) => !('password_hash' in a) && !('passwordHash' in a)));

  const selfDelete = await phone(`/api/account/accounts/${owner.id}`, S.tokenAdminNew, { method: 'DELETE' });
  assert.equal(selfDelete.status, 403);
  assert.equal(selfDelete.json.error.type, 'admin_delete_desktop_only');
  assert.ok(gw.store.getAccount(owner.id), '手机管理员不得删除自己');
  assert.equal((await phone('/api/me', S.tokenAdminNew)).status, 200);

  const lastAdmin = await admin(`/api/admin/accounts/${owner.id}`, { method: 'DELETE' });
  assert.equal(lastAdmin.status, 400);
  assert.equal(lastAdmin.json.error.type, 'last_admin');
  assert.ok(gw.store.getAccount(owner.id), '电脑端也不能删除最后一个可用管理员');

  // Carol 通过管理员手机邀请码注册，随后由电脑端提升为管理员；可用于验证“管理员不能互删、电脑端可删管理员”。
  const inv = await phone('/api/account/invitations', S.tokenAdminNew, { body: { ttlMinutes: 60 } });
  assert.equal(inv.status, 200, inv.text);
  const carol = await register('Carol', 'carol-pass-12345', inv.json.invitation.code, 'Carol 手机');
  assert.equal(carol.status, 200, carol.text);
  S.accountCarol = carol.json.account.id; S.tokenCarol = carol.json.token; S.deviceCarol = carol.json.device.id;
  const promoted = await admin(`/api/admin/accounts/${S.accountCarol}`, { method: 'PUT', body: { role: 'admin' } });
  assert.equal(promoted.status, 200, promoted.text);
  assert.equal(promoted.json.account.isAdmin, true);
  const peerDelete = await phone(`/api/account/accounts/${S.accountCarol}`, S.tokenAdminNew, { method: 'DELETE' });
  assert.equal(peerDelete.status, 403);
  assert.equal(peerDelete.json.error.type, 'admin_delete_desktop_only');
  assert.ok(gw.store.getAccount(S.accountCarol), '管理员不能删除其他管理员');
  assert.equal((await phone('/api/me', S.tokenCarol)).status, 200, '被尝试删除的管理员会话仍然有效');
});

test('11 手机管理员永久删除普通账户：设备令牌、对话、消息、私有日志全部清理；其他账户不受影响', async () => {
  const target = gw.store.getAccount(S.accountB);
  assert.equal(target.role, 'user');
  const convIds = gw.store.listConversations(S.accountB).map((c) => c.id);
  assert.ok(convIds.length >= 1);
  const messagesBefore = Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = ?').get(S.accountB).n);
  assert.ok(messagesBefore >= 2);
  const removed = await phone(`/api/account/accounts/${S.accountB}`, S.tokenAdminNew, { method: 'DELETE' });
  assert.equal(removed.status, 200, removed.text);
  assert.equal(removed.json.ok, true);
  assert.equal(removed.json.deletedAccount.username, 'Bob');
  assert.equal(removed.json.deletedAccount.role, 'user');
  assert.equal(removed.json.counts.conversations, convIds.length);
  assert.equal(removed.json.counts.messages, messagesBefore);
  assert.ok(removed.json.counts.activeDevices >= 1);
  assert.equal(gw.store.getAccount(S.accountB), null);
  assert.equal(gw.store.getDevice(S.deviceB), null);
  assert.equal(gw.store.listConversations(S.accountB).length, 0);
  for (const id of convIds) {
    assert.equal(gw.store.getConversation(id), null);
    assert.equal(gw.store.getMessages(id).length, 0);
    assert.equal(Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?').get(id).n), 0, '消息必须级联清除');
  }
  assert.equal(Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?').get(S.accountB).n), 0);
  assert.equal((await phone('/api/me', S.tokenB)).status, 401, '被删账户旧令牌立即失效');
  assert.equal((await login('Bob', 'bob-pass-12345')).status, 401);
  assert.ok(gw.store.getConversation(S.convA), '其他账户对话不受影响');
  assert.ok(gw.store.getMessages(S.convA).length >= 2);
  assert.equal((await phone('/api/me', S.tokenAdminNew)).status, 200, '执行删除的管理员保持在线');
  assert.ok((await admin('/api/admin/events')).json.events.some((e) => e.type === 'account.deleted' && e.data?.deletedBy === 'mobile-admin'));
});

test('12 电脑端可永久删除管理员与普通账户，但始终保留至少一名管理员；邀请码关联与私有数据正确清理', async () => {
  const carolDelete = await admin(`/api/admin/accounts/${S.accountCarol}`, { method: 'DELETE' });
  assert.equal(carolDelete.status, 200, carolDelete.text);
  assert.equal(carolDelete.json.deletedAccount.username, 'Carol');
  assert.equal(carolDelete.json.deletedAccount.role, 'admin');
  assert.ok(carolDelete.json.counts.activeDevices >= 1);
  assert.equal(gw.store.getAccount(S.accountCarol), null);
  assert.equal((await phone('/api/me', S.tokenCarol)).status, 401);

  const lastAdminAgain = await admin(`/api/admin/accounts/${S.adminId}`, { method: 'DELETE' });
  assert.equal(lastAdminAgain.status, 400);
  assert.equal(lastAdminAgain.json.error.type, 'last_admin');
  assert.ok(gw.store.getAccount(S.adminId));

  // Alice 是普通账户，拥有多段对话、消息、设备以及作为前管理员时生成的邀请码。
  const alice = gw.store.getAccount(S.accountA);
  assert.equal(alice.role, 'user');
  const relogin = await login('Alice', 'AliceResetPass999', 'Alice 删除前登录');
  assert.equal(relogin.status, 200, relogin.text);
  const aliceToken = relogin.json.token;
  const convIds = gw.store.listConversations(S.accountA).map((c) => c.id);
  const messagesBefore = Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = ?').get(S.accountA).n);
  const ownedInvites = gw.store.db.prepare('SELECT code FROM invitations WHERE created_by_account_id = ?').all(S.accountA).map((r) => r.code);
  assert.ok(convIds.length >= 2);
  assert.ok(messagesBefore >= 2);
  assert.ok(ownedInvites.length >= 1);
  assert.equal(gw.store.getInvitation(S.inviteMachine).used_by_account_id, S.accountA);

  const deleted = await admin(`/api/admin/accounts/${S.accountA}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200, deleted.text);
  assert.equal(deleted.json.deletedAccount.username, 'Alice');
  assert.equal(deleted.json.deletedAccount.role, 'user');
  assert.equal(deleted.json.counts.conversations, convIds.length);
  assert.equal(deleted.json.counts.messages, messagesBefore);
  assert.ok(deleted.json.counts.devices >= 1 && deleted.json.counts.activeDevices >= 1);
  assert.ok(deleted.json.counts.unusedInvitations >= 1, '该账户生成且未使用的邀请码应被删除');
  assert.ok(deleted.json.counts.invitationReferences >= 1, '已被该账户使用的历史邀请应保留但抹去关联');
  assert.equal(gw.store.getAccount(S.accountA), null);
  assert.equal((await phone('/api/me', aliceToken)).status, 401);
  assert.equal((await login('Alice', 'AliceResetPass999')).status, 401);
  for (const id of convIds) {
    assert.equal(gw.store.getConversation(id), null);
    assert.equal(Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE conversation_id = ?').get(id).n), 0);
  }
  assert.equal(Number(gw.store.db.prepare('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?').get(S.accountA).n), 0);
  assert.equal(gw.store.db.prepare('SELECT COUNT(*) AS n FROM invitations WHERE created_by_account_id = ?').get(S.accountA).n, 0);
  for (const code of ownedInvites) assert.equal(gw.store.getInvitation(code), null, '未使用邀请码必须失效并删除');
  const historical = gw.store.getInvitation(S.inviteMachine);
  assert.ok(historical, '已被使用的邀请历史保留');
  assert.equal(historical.used_by_account_id, null, '历史邀请不再指向已删账户');
  assert.equal(historical.created_by_type, 'desktop');
  assert.equal((await phone('/api/account/accounts/' + S.accountA, S.tokenAdminNew, { method: 'DELETE' })).status, 404, '重复删除返回 404');
  assert.equal((await admin('/api/admin/accounts/not_exists', { method: 'DELETE' })).status, 404);
  const finalAccounts = (await admin('/api/admin/accounts')).json.accounts;
  assert.equal(finalAccounts.length, 1);
  assert.equal(finalAccounts[0].username, '山主');
  assert.equal(finalAccounts[0].role, 'admin');
  assert.equal((await phone('/api/me', S.tokenAdminNew)).status, 200);
});
