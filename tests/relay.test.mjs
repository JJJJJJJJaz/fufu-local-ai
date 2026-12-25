import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY, MOCK_MODEL } from './mock-upstream.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(ROOT, '.tmp', `run-${Date.now()}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let mock;
let gw;
let base;
const S = {};

function parseSse(text) {
  const events = [];
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data) continue;
    events.push(JSON.parse(data));
  }
  return events;
}

async function admin(pathname, options = {}) {
  const headers = { ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Admin-Token': gw.adminToken, ...(options.headers || {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function phone(pathname, token, options = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* sse */ }
  return { status: res.status, json, text, headers: res.headers };
}

async function chat(token, body) {
  const res = await phone('/api/chat', token, { body });
  assert.equal(res.status, 200, `chat HTTP ${res.status}: ${res.text.slice(0, 200)}`);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  return { events: parseSse(res.text), raw: res.text };
}

function rawLocal(pathname, host) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: new URL(base).port, path: pathname, method: 'GET', headers: { Host: host } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

before(async () => {
  mock = await startMockUpstream();
  gw = createGateway({ dataDir: path.join(TMP, 'data'), env: { QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error() {}, log() {}, warn() {} } });
  const addr = await gw.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  try { await gw.close(); } catch { /* ignore */ }
  try { await mock.close(); } catch { /* ignore */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('01 未配对不可访问，控制台只允许本机 Host', async () => {
  const ping = await fetch(base + '/api/ping').then((r) => r.json());
  assert.equal(ping.ok, true);
  assert.equal(ping.app, 'fufu-local-ai');
  const unauth = await phone('/api/me', null);
  assert.equal(unauth.status, 401);
  assert.equal(unauth.json.error.type, 'auth_required');
  const overview = await admin('/api/admin/overview');
  assert.equal(overview.status, 200);
  assert.equal(overview.json.app.name, '芙芙');
  assert.equal(overview.json.models.length, 1);
  assert.equal(overview.json.models[0].model, MOCK_MODEL);
  assert.equal(overview.json.models[0].hasApiKey, false);
  assert.equal(overview.json.counts.devices, 0);
  // 本机 Host 但没有管理密钥也不能读取控制台
  const noAdminToken = await rawLocal('/api/admin/overview', new URL(base).host);
  assert.equal(noAdminToken.status, 401);
  assert.match(noAdminToken.text, /admin_auth_required/);
  const wrongAdminToken = await admin('/api/admin/overview', { headers: { 'X-Admin-Token': 'wrong-admin-token' } });
  assert.equal(wrongAdminToken.status, 401);
  assert.equal(wrongAdminToken.json.error.type, 'admin_auth_required');
  // 管理密钥是独立随机值，不等于任何模型密钥
  assert.ok(gw.adminToken.length >= 32);
  assert.ok(!overview.text.includes(gw.adminToken), '管理接口不得回传管理密钥');
  // 伪装成 Tailscale 域名访问控制台：必须被拒绝
  const spoof = await rawLocal('/api/admin/overview', 'evil.tailnet.ts.net');
  assert.equal(spoof.status, 403);
  assert.match(spoof.text, /admin_local_only/);
  const spoofPage = await rawLocal('/admin', 'evil.tailnet.ts.net');
  assert.equal(spoofPage.status, 403);
});

test('02 电脑端配置本地模型密钥、测试连接并添加第三方模型', async () => {
  const updated = await admin('/api/admin/models/local_default', { method: 'PUT', body: { baseUrl: mock.url, apiKey: MOCK_API_KEY, contextWindow: 65536, maxTokens: 1024 } });
  assert.equal(updated.status, 200, updated.text);
  assert.equal(updated.json.model.hasApiKey, true);
  assert.equal(updated.json.model.model, MOCK_MODEL);
  assert.ok(!updated.text.includes(MOCK_API_KEY), '管理接口不得回传密钥明文');

  const tested = await admin('/api/admin/models/local_default/test', { method: 'POST' });
  assert.equal(tested.status, 200);
  assert.equal(tested.json.result.ok, true);
  assert.equal(tested.json.result.authorized, true);
  assert.equal(tested.json.result.modelFound, true);
  assert.ok(tested.json.result.latencyMs >= 0);

  const added = await admin('/api/admin/models', { method: 'POST', body: {
    name: '第三方 · 测试', kind: 'thirdparty', baseUrl: mock.url, apiKey: 'third-party-secret',
    model: MOCK_MODEL, contextWindow: 131072, maxTokens: 512, temperature: 0.3, topP: 0.9, enabled: true, isDefault: false
  } });
  assert.equal(added.status, 200, added.text);
  assert.equal(added.json.model.hasApiKey, true);
  assert.equal(added.json.model.apiKeySource, 'stored');
  assert.ok(!added.text.includes('third-party-secret'));
  S.thirdPartyId = added.json.model.id;
  const list = await admin('/api/admin/models');
  assert.equal(list.json.models.length, 2);
  assert.ok(list.json.models.every((m) => !('apiKey' in m)));
});

test('03 电脑端生成一次性本机邀请码，两个账户分别注册并绑定设备，会话令牌只保存哈希', async () => {
  const p1 = await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes: 60 } });
  assert.equal(p1.status, 200, p1.text);
  assert.match(p1.json.invitation.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{12}$/);
  assert.equal(p1.json.invitation.boundToThisMachine, true);
  assert.equal(p1.json.registerUrl, `${base}/`);
  assert.ok(p1.json.invitation.expiresAt > Date.now());
  assert.equal(p1.json.invitation.displayCode.replace(/-/g, ''), p1.json.invitation.code);

  const bad = await phone('/api/auth/register', null, { body: { username: '坏手机', password: 'password123', inviteCode: 'WRONG-CODE', deviceName: '坏手机' } });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error.type, 'invite_invalid');
  const paired = await phone('/api/auth/register', null, { body: { username: '测试甲', password: 'password123', inviteCode: p1.json.invitation.displayCode, deviceName: '我的手机' } });
  assert.equal(paired.status, 200, paired.text);
  assert.ok(paired.json.token.length >= 32);
  assert.equal(paired.json.device.name, '我的手机');
  assert.equal(paired.json.account.username, '测试甲');
  S.tokenA = paired.json.token;
  S.deviceA = paired.json.device.id;
  S.accountA = paired.json.account.id;
  const row = gw.store.getDevice(S.deviceA);
  assert.equal(row.account_id, S.accountA);
  assert.notEqual(row.token_hash, S.tokenA);
  assert.equal(row.token_hash, (await import('node:crypto')).createHash('sha256').update(S.tokenA).digest('hex'));
  assert.ok(!JSON.stringify(row).includes(S.tokenA));
  const reuse = await phone('/api/auth/register', null, { body: { username: '重复使用', password: 'password123', inviteCode: p1.json.invitation.code, deviceName: '重复使用' } });
  assert.equal(reuse.status, 400);
  assert.equal(reuse.json.error.type, 'invite_invalid');

  const p2 = await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes: 60 } });
  assert.notEqual(p1.json.invitation.code, p2.json.invitation.code);
  const paired2 = await phone('/api/auth/register', null, { body: { username: '测试乙', password: 'password456', inviteCode: p2.json.invitation.code, deviceName: '备用手机' } });
  assert.equal(paired2.status, 200, paired2.text);
  S.tokenB = paired2.json.token;
  S.deviceB = paired2.json.device.id;
  S.accountB = paired2.json.account.id;
  assert.notEqual(S.accountA, S.accountB);
  assert.notEqual(S.tokenA, S.tokenB);

  const me = await phone('/api/me', S.tokenA);
  assert.equal(me.status, 200);
  assert.equal(me.json.device.name, '我的手机');
  assert.equal(me.json.account.username, '测试甲');
  assert.equal(me.json.account.isAdmin, false);
  assert.equal(me.json.models.length, 2);
  assert.ok(me.json.models.every((m) => m.enabled && !('apiKey' in m) && !('baseUrl' in m)));
  assert.equal(me.json.defaultModelId, 'local_default');
  const invalid = await phone('/api/me', 'not-a-real-token');
  assert.equal(invalid.status, 401);
  assert.equal(invalid.json.error.type, 'auth_failed');
});

test('04 流式对话：推理/正文分片、usage/缓存归一化、上下文连续且按手机隔离', async () => {
  const r1 = await chat(S.tokenA, { message: '你好，先介绍一下你自己吧。' });
  assert.equal(r1.events[0].type, 'meta');
  assert.equal(r1.events[0].model.id, 'local_default');
  assert.equal(r1.events[0].model.model, MOCK_MODEL);
  S.convA = r1.events[0].conversationId;
  assert.ok(S.convA.startsWith('conv_'));
  const types = r1.events.map((e) => e.type);
  assert.ok(types.includes('reasoning') && types.includes('content') && types.includes('usage') && types.includes('done'));
  const reasoning1 = r1.events.filter((e) => e.type === 'reasoning').map((e) => e.content).join('');
  const content1 = r1.events.filter((e) => e.type === 'content').map((e) => e.content).join('');
  assert.match(reasoning1, /推理发生在电脑上/);
  assert.match(content1, /这台电脑/);
  assert.match(content1, /```js/);
  const usage1 = r1.events.find((e) => e.type === 'usage').usage;
  assert.deepEqual({ p: usage1.promptTokens, c: usage1.completionTokens, t: usage1.totalTokens, cached: usage1.cachedTokens, r: usage1.reasoningTokens, est: usage1.estimated }, { p: 128, c: 86, t: 214, cached: 64, r: 37, est: false });
  const done1 = r1.events.find((e) => e.type === 'done');
  assert.equal(done1.message.role, 'assistant');
  assert.equal(done1.message.content, content1);
  assert.equal(done1.message.usage.cachedTokens, 64);
  assert.equal(done1.conversation.title, '你好，先介绍一下你自己吧。');
  assert.ok(done1.message.ttftMs >= 0 && done1.message.elapsedMs >= 0);

  // 验证真正发给上游的请求：注入密钥、强制配置模型、打开 usage 流选项
  const up1 = mock.state.requests.at(-1);
  assert.equal(up1.auth, `Bearer ${MOCK_API_KEY}`);
  assert.equal(up1.body.model, MOCK_MODEL);
  assert.equal(up1.body.stream, true);
  assert.deepEqual(up1.body.stream_options, { include_usage: true });
  assert.deepEqual(up1.body.messages, [{ role: 'user', content: '你好，先介绍一下你自己吧。' }]);
  assert.equal(up1.body.max_tokens, 1024);

  const detail = await phone(`/api/conversations/${S.convA}`, S.tokenA);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.messages.length, 2);
  assert.deepEqual(detail.json.messages.map((m) => m.role), ['user', 'assistant']);
  assert.equal(detail.json.messages[1].reasoning, reasoning1);
  assert.equal(detail.json.messages[1].usage.totalTokens, 214);
  assert.equal(detail.json.conversation.messageCount, 2);

  // 另一台手机看不到这台手机的对话
  const other = await phone(`/api/conversations/${S.convA}`, S.tokenB);
  assert.equal(other.status, 404);
  const listB = await phone('/api/conversations', S.tokenB);
  assert.equal(listB.json.conversations.length, 0);

  // 第二轮：携带上一轮 user/assistant 上下文
  const r2 = await chat(S.tokenA, { conversationId: S.convA, message: '那它和云端 AI 有什么区别？' });
  const done2 = r2.events.find((e) => e.type === 'done');
  assert.match(done2.message.content, /手机只负责界面/);
  assert.equal(done2.message.usage.promptTokens, 246);
  assert.equal(done2.message.usage.cachedTokens, 192);
  const up2 = mock.state.requests.at(-1);
  assert.deepEqual(up2.body.messages.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.equal(up2.body.messages[1].content, content1);
  assert.equal(up2.body.messages[2].content, '那它和云端 AI 有什么区别？');

  const convs = await phone('/api/conversations', S.tokenA);
  assert.equal(convs.json.conversations.length, 1);
  assert.equal(convs.json.conversations[0].id, S.convA);
  assert.equal(convs.json.conversations[0].messageCount, 4);
  assert.equal(convs.json.conversations[0].title, '你好，先介绍一下你自己吧。');

  const ov = await admin('/api/admin/overview');
  assert.equal(ov.json.counts.devices, 2);
  assert.equal(ov.json.counts.conversations, 1);
  assert.equal(ov.json.counts.userMessages, 2);
  assert.equal(ov.json.usage.total, 214 + 318);
  assert.equal(ov.json.usage.prompt, 128 + 246);
  assert.equal(ov.json.usage.completion, 86 + 72);
  assert.equal(ov.json.usage.cached, 64 + 192);
  assert.equal(ov.json.usage.reasoning, 37 + 22);
});

test('05 重新生成：不重复添加用户消息，删除旧回答后重跑', async () => {
  const before = await phone(`/api/conversations/${S.convA}`, S.tokenA);
  const oldAssistantId = before.json.messages.at(-1).id;
  const beforeCount = mock.state.requests.length;
  const r = await chat(S.tokenA, { conversationId: S.convA, regenerate: true });
  assert.equal(mock.state.requests.length, beforeCount + 1);
  const done = r.events.find((e) => e.type === 'done');
  assert.ok(done);
  assert.notEqual(done.message.id, oldAssistantId);
  const after = await phone(`/api/conversations/${S.convA}`, S.tokenA);
  assert.equal(after.json.messages.length, 4);
  assert.deepEqual(after.json.messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(after.json.messages.at(-1).id, done.message.id);
  const sent = mock.state.requests.at(-1).body.messages;
  assert.deepEqual(sent.map((m) => m.role), ['user', 'assistant', 'user']);
  assert.match(sent[1].content, /这台电脑/);
});

test('06 上游错误：错误被归一化、保存日志且不泄露密钥', async () => {
  const r = await chat(S.tokenA, { conversationId: S.convA, message: '触发错误，看看怎么提示。' });
  assert.equal(r.events[0].type, 'meta');
  const err = r.events.find((e) => e.type === 'error');
  assert.ok(err, r.events.map((e) => e.type).join(','));
  assert.equal(err.error.code, 'upstream_bad_request');
  assert.match(err.error.message, /mock upstream rejected this request/);
  assert.ok(!r.raw.includes(MOCK_API_KEY));
  assert.equal(err.message.errorCode, 'upstream_bad_request');
  assert.equal(err.message.finishReason, 'error');
  assert.ok(!r.events.some((e) => e.type === 'done'));
  const detail = await phone(`/api/conversations/${S.convA}`, S.tokenA);
  assert.equal(detail.json.messages.at(-1).errorCode, 'upstream_bad_request');
  S.failedConv = S.convA;

  // 错误密钥
  const wrong = await admin('/api/admin/models/local_default', { method: 'PUT', body: { apiKey: 'definitely-wrong-secret' } });
  assert.equal(wrong.status, 200);
  const r2 = await chat(S.tokenA, { message: '测试错误密钥' });
  const err2 = r2.events.find((e) => e.type === 'error');
  assert.equal(err2.error.code, 'upstream_auth');
  assert.ok(!r2.raw.includes('definitely-wrong-secret'));
  assert.ok(!r2.raw.includes(MOCK_API_KEY));
  const restore = await admin('/api/admin/models/local_default', { method: 'PUT', body: { apiKey: MOCK_API_KEY } });
  assert.equal(restore.status, 200);
  assert.ok(!restore.text.includes(MOCK_API_KEY));
});

test('07 无 usage 时回退估算；上游忽略 stream 时仍归一化为流式事件', async () => {
  mock.state.mode = 'nousage';
  const r = await chat(S.tokenB, { message: '不用返回用量的测试' });
  const u = r.events.find((e) => e.type === 'usage').usage;
  assert.equal(u.estimated, true);
  assert.ok(u.totalTokens > 0);
  assert.equal(u.cachedTokens, null);
  assert.equal(u.promptTokens, u.totalTokens - u.completionTokens);
  S.convB = r.events.find((e) => e.type === 'done').conversation.id;
  const detail = await phone(`/api/conversations/${S.convB}`, S.tokenB);
  assert.equal(detail.json.messages[1].usage.estimated, true);
  mock.state.mode = 'normal';

  mock.state.mode = 'nonstream';
  const r2 = await chat(S.tokenB, { conversationId: S.convB, message: '不用流式的测试' });
  const done = r2.events.find((e) => e.type === 'done');
  assert.match(done.message.content, /手机只负责界面/);
  assert.equal(done.message.usage.estimated, false);
  assert.equal(done.message.usage.cachedTokens, 192);
  assert.ok(r2.events.some((e) => e.type === 'reasoning'));
  mock.state.mode = 'normal';
});

test('08 停止生成：中断上游请求并保存已生成的部分回答', async () => {
  mock.state.mode = 'slow';
  const abortedBefore = mock.state.aborted;
  const controller = new AbortController();
  const res = await fetch(base + '/api/chat', {
    method: 'POST', signal: controller.signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${S.tokenA}` },
    body: JSON.stringify({ message: '慢一点，测试停止生成。' })
  });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  while (!buf.includes('"type":"content"')) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
  }
  controller.abort();
  try { await reader.cancel(); } catch { /* ignore */ }
  let conv = null;
  let last = null;
  for (let i = 0; i < 60; i++) {
    await sleep(50);
    conv = gw.store.listAllConversations().find((c) => c.title.includes('慢一点'));
    if (conv) {
      last = gw.store.getLastMessage(conv.id);
      if (last && last.role === 'assistant' && last.aborted) break;
    }
  }
  mock.state.mode = 'normal';
  assert.ok(conv, '对话应已创建');
  assert.ok(last && last.role === 'assistant' && last.aborted === 1, '应保存被停止的回答');
  assert.ok(last.content.length > 0, '应保留部分正文');
  assert.equal(last.finish_reason, 'aborted');
  assert.ok(last.elapsed_ms < 5000, '应在上游完成前停止');
  assert.ok(mock.state.aborted > abortedBefore, '服务器应中断对上游的请求');
  const events = gw.store.listEvents(30);
  assert.ok(events.some((e) => e.conversation_id === conv.id && e.type === 'chat.aborted' && e.level === 'warn'));
  S.abortedConv = conv.id;
});

test('09 电脑端可查看全部手机的对话、搜索、事件日志和导出（不含密钥明文）', async () => {
  const all = await admin('/api/admin/conversations');
  assert.equal(all.status, 200);
  const convs = all.json.conversations;
  assert.ok(convs.some((c) => c.id === S.convA && c.deviceName === '我的手机'));
  assert.ok(convs.some((c) => c.id === S.convB && c.deviceName === '备用手机'));
  assert.ok(convs.some((c) => c.id === S.abortedConv));

  const found = await admin('/api/admin/conversations?q=' + encodeURIComponent('停止生成'));
  assert.equal(found.json.conversations.length, 1);
  assert.equal(found.json.conversations[0].id, S.abortedConv);
  const foundByPhone = await admin('/api/admin/conversations?q=' + encodeURIComponent('备用手机'));
  assert.ok(foundByPhone.json.conversations.some((c) => c.id === S.convB));

  const detail = await admin(`/api/admin/conversations/${S.convA}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.conversation.deviceName, '我的手机');
  assert.ok(detail.json.messages.length >= 6);
  assert.match(detail.json.messages.find((m) => m.role === 'assistant').reasoning, /推理发生在电脑上/);
  assert.ok(detail.json.messages.some((m) => m.errorCode === 'upstream_bad_request'));

  const ev = await admin('/api/admin/events?limit=100');
  const types = ev.json.events.map((e) => e.type);
  for (const type of ['invitation.created', 'invitation.used', 'account.registered', 'chat.completed', 'chat.failed', 'chat.aborted', 'model.updated', 'model.tested']) {
    assert.ok(types.includes(type), `events 应包含 ${type}`);
  }
  assert.ok(ev.json.events.some((e) => e.level === 'error' && e.message.includes('mock upstream rejected')));
  assert.ok(ev.json.events.some((e) => e.type === 'chat.completed' && e.data?.usage?.cachedTokens === 64));

  const exp = await admin('/api/admin/export');
  assert.equal(exp.status, 200);
  assert.match(exp.headers.get('content-disposition'), /attachment; filename="fufu-export-/);
  for (const secret of [MOCK_API_KEY, 'third-party-secret', 'definitely-wrong-secret', S.tokenA, S.tokenB]) {
    assert.ok(!exp.text.includes(secret), '导出不得包含密钥或设备令牌明文');
  }
  assert.ok(!exp.text.includes('token_hash'));
  const exported = exp.json;
  assert.ok(exported.conversations.length >= 3);
  assert.ok(exported.messages.some((m) => m.content.includes('手机只负责界面')));
  assert.ok(exported.models.every((m) => !('apiKey' in m)));
  assert.ok(exported.devices.every((d) => !('token_hash' in d)));

  // 电脑端清理一条失败对话
  const del = await admin(`/api/admin/conversations/${S.failedConv}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  const after = await admin('/api/admin/conversations');
  assert.ok(!after.json.conversations.some((c) => c.id === S.failedConv));
});

test('10 电脑端撤销手机后令牌立即失效，其他账户设备不受影响，可重新生成邀请码注册', async () => {
  const revoke = await admin(`/api/admin/devices/${S.deviceB}`, { method: 'DELETE' });
  assert.equal(revoke.status, 200);
  const meB = await phone('/api/me', S.tokenB);
  assert.equal(meB.status, 401);
  assert.equal(meB.json.error.type, 'auth_failed');
  const sendB = await phone('/api/chat', S.tokenB, { body: { message: '撤销后不应还能聊天' } });
  assert.equal(sendB.status, 401);
  const meA = await phone('/api/me', S.tokenA);
  assert.equal(meA.status, 200);
  const devices = await admin('/api/admin/devices');
  assert.equal(devices.json.devices.find((d) => d.id === S.deviceB).revokedAt !== null, true);
  assert.equal(devices.json.devices.find((d) => d.id === S.deviceA).revokedAt, null);
  assert.ok(devices.json.devices.find((d) => d.id === S.deviceA).totalTokens > 0);

  const p3 = await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes: 60 } });
  const paired3 = await phone('/api/auth/register', null, { body: { username: '测试丙', password: 'password789', inviteCode: p3.json.invitation.code, deviceName: '新手机' } });
  assert.equal(paired3.status, 200, paired3.text);
  const meC = await phone('/api/me', paired3.json.token);
  assert.equal(meC.status, 200);
  S.tokenC = paired3.json.token;
  S.deviceC = paired3.json.device.id;
  const events = await admin('/api/admin/events');
  assert.ok(events.json.events.some((e) => e.type === 'device.revoked' && e.message.includes('备用手机')));
});

test('11 模型配置校验与手机端模型切换', async () => {
  const invalid = await admin('/api/admin/models', { method: 'POST', body: { name: '坏地址', baseUrl: 'ftp://x', model: '' } });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.json.error.type, 'invalid_model');
  const r = await chat(S.tokenA, { modelId: S.thirdPartyId, message: '用第三方模型测试一下切换。' });
  const done = r.events.find((e) => e.type === 'done');
  assert.ok(done);
  assert.equal(r.events[0].model.id, S.thirdPartyId);
  assert.equal(r.events[0].model.kind, 'thirdparty');
  assert.equal(mock.state.requests.at(-1).auth, 'Bearer third-party-secret');
  assert.equal(mock.state.requests.at(-1).body.temperature, 0.3);
  assert.equal(mock.state.requests.at(-1).body.top_p, 0.9);
  const detail = await phone(`/api/conversations/${done.conversation.id}`, S.tokenA);
  assert.equal(detail.json.conversation.modelId, S.thirdPartyId);
  const unknown = await phone('/api/chat', S.tokenA, { body: { message: '不存在的模型', modelId: 'missing' } });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.json.error.type, 'model_not_available');
});

test('12 可直接删除单条日志、清空全部日志/对话，并彻底删除设备但保留账户对话历史', async () => {
  // 单条日志删除
  const before = (await admin('/api/admin/events?limit=500')).json.events;
  assert.ok(before.length > 3);
  const victim = before[1];
  const delOne = await admin(`/api/admin/events/${victim.id}`, { method: 'DELETE' });
  assert.equal(delOne.status, 200);
  assert.equal(delOne.json.ok, true);
  const afterOne = (await admin('/api/admin/events?limit=500')).json.events;
  assert.equal(afterOne.length, before.length - 1);
  assert.ok(!afterOne.some((e) => e.id === victim.id));
  const missing = await admin('/api/admin/events/999999999', { method: 'DELETE' });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error.type, 'event_not_found');

  // 删除已撤销设备 B：设备记录移除，但归属于账户 B 的对话与消息保留（只解除原创建设备关联）
  const purgeB = await admin(`/api/admin/devices/${S.deviceB}/permanent`, { method: 'DELETE' });
  assert.equal(purgeB.status, 200, purgeB.text);
  assert.equal(purgeB.json.deviceName, '备用手机');
  assert.equal(purgeB.json.deletedConversations, 0);
  assert.ok(purgeB.json.preservedConversations >= 1);
  assert.equal(gw.store.getDevice(S.deviceB), null);
  assert.ok(gw.store.getMessages(S.convB).length >= 2, '账户历史不得随设备删除');
  assert.equal((await phone('/api/me', S.tokenB)).status, 401);
  const devicesAfterB = (await admin('/api/admin/devices')).json.devices;
  assert.ok(!devicesAfterB.some((d) => d.id === S.deviceB));
  const convsAfterB = (await admin('/api/admin/conversations')).json.conversations;
  const preservedConvB = convsAfterB.find((c) => c.id === S.convB);
  assert.ok(preservedConvB && preservedConvB.accountId === S.accountB && preservedConvB.deviceId === null);

  // 彻底删除仍在线的手机会立即移除其接入权限（测试手机 C 无对话）
  const purgeC = await admin(`/api/admin/devices/${S.deviceC}/permanent`, { method: 'DELETE' });
  assert.equal(purgeC.status, 200, purgeC.text);
  assert.equal(purgeC.json.deletedConversations, 0);
  assert.equal(gw.store.getDevice(S.deviceC), null);
  const meC = await phone('/api/me', S.tokenC);
  assert.equal(meC.status, 401);
  assert.equal(meC.json.error.type, 'auth_failed');
  assert.equal((await admin(`/api/admin/devices/${S.deviceC}/permanent`, { method: 'DELETE' })).status, 404);

  // 事件日志记录彻底删除动作；原属于被删设备的旧事件保留但解除设备关联
  const afterPurgeEvents = (await admin('/api/admin/events?limit=500')).json.events;
  const deletedLog = afterPurgeEvents.find((e) => e.type === 'device.deleted' && e.data?.deviceName === '备用手机');
  assert.ok(deletedLog);
  assert.equal(deletedLog.level, 'warn');
  assert.equal(deletedLog.deviceId, null, '删除设备动作本身不应引用已删除设备外键');
  assert.match(deletedLog.message, /电脑端删除了设备「备用手机」/);
  assert.ok(afterPurgeEvents.filter((e) => e.type === 'account.registered' || e.type === 'device.revoked').some((e) => e.deviceId === null && e.deviceName === null), '旧日志保留但来源关联已解除');

  // 清空全部对话（保留设备与日志）
  const clearConvs = await admin('/api/admin/conversations', { method: 'DELETE' });
  assert.equal(clearConvs.status, 200);
  assert.ok(clearConvs.json.deletedConversations >= 2);
  assert.equal((await admin('/api/admin/conversations')).json.conversations.length, 0);
  const ovNoConv = (await admin('/api/admin/overview')).json;
  assert.equal(ovNoConv.counts.conversations, 0);
  assert.equal(ovNoConv.counts.userMessages, 0);
  assert.equal(gw.store.getMessages(S.convA).length, 0);
  // 仍保留的手机 A 令牌不受影响，只是没有历史对话
  const meA = await phone('/api/me', S.tokenA);
  assert.equal(meA.status, 200);
  assert.equal((await phone('/api/conversations', S.tokenA)).json.conversations.length, 0);
  const evAfterClearConv = (await admin('/api/admin/events?limit=500')).json.events;
  assert.ok(evAfterClearConv.some((e) => e.type === 'conversations.cleared' && /清空了全部对话记录/.test(e.message)));

  // 清空全部日志：清空后确实为空，且不会自己生成新的“已清空”日志
  const eventsBeforeClear = evAfterClearConv.length;
  const clearLogs = await admin('/api/admin/events', { method: 'DELETE' });
  assert.equal(clearLogs.status, 200);
  assert.equal(clearLogs.json.deleted, eventsBeforeClear);
  assert.deepEqual((await admin('/api/admin/events?limit=500')).json.events, []);
  const ovFinal = (await admin('/api/admin/overview')).json;
  assert.equal(ovFinal.lastActivityAt, null);
  assert.equal(ovFinal.counts.devices, 1);
  assert.equal(ovFinal.counts.conversations, 0);
  const exp = (await admin('/api/admin/export')).json;
  assert.equal(exp.events.length, 0);
  assert.equal(exp.conversations.length, 0);
  assert.equal(exp.messages.length, 0);
  assert.ok(exp.devices.some((d) => d.id === S.deviceA));
  assert.ok(!exp.devices.some((d) => d.id === S.deviceB || d.id === S.deviceC));
});
