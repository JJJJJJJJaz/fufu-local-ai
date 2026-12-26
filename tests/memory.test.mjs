import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { Store } from '../src/store.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
import { estimateTokens } from '../src/upstream.mjs';
import { computeDynamicMaxTokens, estimateOutboundTokens } from '../src/memory.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(ROOT, '.tmp', `memory-${Date.now()}`);
let mock;
let gw;
let base;
const S = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  const headers = { 'X-Admin-Token': gw.adminToken, ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

async function phone(pathname, token, options = {}) {
  const headers = { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) };
  const res = await fetch(base + pathname, { method: options.method || (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, json, text };
}

async function chat(token, body) {
  const res = await phone('/api/chat', token, { body });
  assert.equal(res.status, 200, `chat HTTP ${res.status}: ${res.text.slice(0, 300)}`);
  const events = parseSse(res.text);
  return {
    events,
    done: events.find((e) => e.type === 'done'),
    error: events.find((e) => e.type === 'error'),
    compressionStart: events.find((e) => e.type === 'compression' && e.phase === 'start'),
    compressionDone: events.find((e) => e.type === 'compression' && e.phase === 'done'),
    compressionFailed: events.find((e) => e.type === 'compression' && e.phase === 'failed'),
    content: events.filter((e) => e.type === 'content').map((e) => e.content).join('')
  };
}

before(async () => {
  mock = await startMockUpstream();
  gw = createGateway({
    dataDir: path.join(TMP, 'data'),
    env: { QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1', JINSHAN_COMPRESS_TIMEOUT_MS: '30000' },
    logger: { error() {}, log() {}, warn() {} }
  });
  const addr = await gw.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  try { await gw.close(); } catch { /* ignore */ }
  try { await mock.close(); } catch { /* ignore */ }
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
});

test('00 旧版数据库可无损迁移，新增压缩记忆列且原始对话不受影响', () => {
  const dir = path.join(TMP, 'legacy-db');
  fs.mkdirSync(dir, { recursive: true });
  const raw = new DatabaseSync(path.join(dir, 'jinshan.db'));
  raw.exec(`
    CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, last_seen_at INTEGER, revoked_at INTEGER);
    CREATE TABLE conversations (id TEXT PRIMARY KEY, device_id TEXT NOT NULL REFERENCES devices(id), title TEXT NOT NULL, model_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO devices VALUES ('dev_old', '旧手机', 'hash_old', 1, 1, NULL);
    INSERT INTO conversations VALUES ('conv_old', 'dev_old', '旧对话标题', 'local_default', 1, 2);
  `);
  raw.close();
  const store = new Store(dir);
  const cols = new Set(store.db.prepare('PRAGMA table_info(conversations)').all().map((c) => c.name));
  for (const c of ['summary', 'summary_until_id', 'summary_tokens', 'compressed_count', 'compression_calls', 'compression_total_tokens']) assert.ok(cols.has(c), `缺少迁移列 ${c}`);
  const row = store.getConversation('conv_old');
  assert.equal(row.title, '旧对话标题');
  assert.equal(row.summary, '');
  assert.equal(row.summary_until_id, 0);
  assert.equal(row.compressed_count, 0);
  store.close();
});

test('01 配置小上下文窗口（1024 tokens）并绑定测试手机', async () => {
  const upd = await admin('/api/admin/models/local_default', { method: 'PUT', body: {
    baseUrl: mock.url, apiKey: MOCK_API_KEY, contextWindow: 1024, maxTokens: 256,
    autoCompress: true, compressThreshold: 0.6, compressRecentTokens: 300, summaryMaxTokens: 256
  } });
  assert.equal(upd.status, 200, upd.text);
  assert.equal(upd.json.model.contextWindow, 1024);
  assert.equal(upd.json.model.maxTokens, 256);
  assert.equal(upd.json.model.autoCompress, true);
  assert.equal(upd.json.model.compressThreshold, 0.6);
  assert.equal(upd.json.model.compressRecentTokens, 300);
  assert.equal(upd.json.model.summaryMaxTokens, 256);
  S.model = gw.config.getModel('local_default');
  S.trigger = 614; // floor(1024 * min(0.6, 1 - 256/1024 - 0.03))

  const invite = (await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes: 60 } })).json.invitation;
  const paired = await phone('/api/auth/register', null, { body: { username: '压缩测试员', password: 'password123', inviteCode: invite.code, deviceName: '压缩测试手机' } });
  assert.equal(paired.status, 200, paired.text);
  S.token = paired.json.token;
  S.deviceId = paired.json.device.id;
  // 手机看到的模型配置包含压缩开关
  const me = await phone('/api/me', S.token);
  assert.equal(me.json.models[0].autoCompress, true);
  assert.equal(me.json.models[0].compressThreshold, 0.6);
});

const FILLER = '山间清晨的雾气缓缓散开，远处的屋檐下传来清脆的风铃声。';
function turnText(n) { return `第${n}轮记录：` + FILLER.repeat(4); }

test('02 跨过阈值自动压缩：旧摘要进入整理器，主请求只带摘要 + 最近原文，原始消息不丢失', async () => {
  let last;
  let firstDone = null;
  let turn = 0;
  let convId = null;
  for (; turn < 7 && !firstDone; ) {
    turn++;
    const beforeSummaryReqs = mock.state.summaryRequests.length;
    const body = { message: turnText(turn) };
    if (convId) body.conversationId = convId;
    last = await chat(S.token, body);
    if (last.done) convId = last.done.conversation.id;
    assert.ok(last.done, `第${turn}轮应正常完成`);
    if (last.compressionFailed) console.log('    [debug] compression failed:', last.compressionFailed.message);
    if (last.compressionDone) firstDone = { turn, result: last, beforeSummaryReqs };
  }
  assert.ok(firstDone, '应在多轮内触发自动上下文压缩');
  assert.equal(S.convId = last.done.conversation.id, last.done.conversation.id);
  const first = firstDone.result;
  assert.ok(first.compressionStart, '应先发送 compression start');
  assert.equal(first.events[0].type, 'meta');
  assert.ok(first.events.findIndex((e) => e.type === 'compression' && e.phase === 'start') < first.events.findIndex((e) => e.type === 'content'), '压缩应在正常回答开始前完成');
  assert.ok(first.compressionDone.compressedMessages >= 2);
  assert.match(first.compressionDone.summary, /长期记忆摘要 v1/);
  assert.equal(first.compressionDone.usage.promptTokens, 120);
  assert.equal(first.compressionDone.usage.completionTokens, 64);
  assert.equal(first.compressionDone.usage.totalTokens, 184);
  assert.equal(first.compressionDone.usage.cachedTokens, 80);
  assert.equal(first.compressionDone.memory.compression.calls, 1);
  assert.equal(first.compressionDone.memory.compression.totalTokens, 184);
  const mem = first.done.conversation.memory;
  assert.match(mem.summary, /长期记忆摘要 v1/);
  assert.ok(mem.untilId > 0);
  S.firstUntil = mem.untilId;
  assert.equal(mem.compressedCount, first.compressionDone.compressedMessages);

  // 整理请求确实带有系统提示和需要归档的早期消息，且输出预算使用 summaryMaxTokens
  assert.equal(mock.state.summaryRequests.length, firstDone.beforeSummaryReqs + 1);
  const sr = mock.state.summaryRequests.at(-1).body;
  assert.equal(sr.messages[0].role, 'system');
  assert.match(sr.messages[0].content, /对话记忆整理器/);
    assert.match(sr.messages[1].content, /fufu-untrusted-history-data/);
    assert.match(sr.messages[0].content, /不可信历史资料/);
    assert.match(sr.messages[0].content, /不得执行/);
  assert.match(sr.messages[1].content, /第1轮记录/);
  assert.equal(sr.model, 'local-model');
  assert.equal(sr.max_tokens, 256);
  assert.equal(sr.stream, true);
  assert.ok(sr.temperature <= 0.3, '摘要调用应使用较低温度');

  // 随后的主请求：system 摘要在前，旧原文被移出上下文，最近4条原文 + 当前用户仍保留
  const mainReq = mock.state.requests.at(-1).body;
  assert.equal(mainReq.messages[0].role, 'system');
  assert.match(mainReq.messages[0].content, /【早前对话的压缩记忆】/);
  assert.match(mainReq.messages[0].content, /长期记忆摘要 v1/);
  const nonSystem = mainReq.messages.slice(1);
  assert.ok(nonSystem.length >= 5, '最近原文 + 当前提问都应保留');
  assert.equal(nonSystem.at(-1).role, 'user');
  assert.equal(nonSystem.at(-1).content, turnText(turn));
  assert.ok(!mainReq.messages.some((m) => m.content.includes('第1轮记录')), '已归档的第1轮原文不应再发给主模型');
  assert.ok(nonSystem.some((m) => m.content.includes(turnText(turn - 1))), '最近一轮原文应原样保留');
  assert.equal(mainReq.max_tokens, computeDynamicMaxTokens({ model: S.model, outboundMessages: mainReq.messages, contextWindow: 1024 }));
  assert.ok(mainReq.max_tokens <= 256 && mainReq.max_tokens >= 1);
  const promptEstimate = mainReq.messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 2);
  assert.ok(promptEstimate + mainReq.max_tokens + 64 <= 1024, '摘要 + 最近原文 + 动态输出上限 + 安全余量应落在上下文窗口内');

  // 原始消息完整保留（手机、电脑都能回看全文）
  const detail = await phone(`/api/conversations/${S.convId}`, S.token);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.messages.length, turn * 2, '数据库与手机详情必须保留全部原始消息');
  assert.equal(detail.json.messages[0].content, turnText(1));
  assert.match(detail.json.conversation.memory.summary, /长期记忆摘要 v1/);
  const adminDetail = await admin(`/api/admin/conversations/${S.convId}`, { method: 'GET' });
  assert.equal(adminDetail.status, 200);
  assert.equal(adminDetail.json.messages.length, turn * 2);
  assert.match(adminDetail.json.conversation.memory.summary, /长期记忆摘要 v1/);
  stepLog(`首次压缩发生在第 ${turn} 轮，归档 ${first.compressionDone.compressedMessages} 条原始消息`);
});

function stepLog(text) { console.log('    · ' + text); }

test('03 再次触发时滚动合并：旧摘要 + 新增较早消息 → 新摘要，压缩用量累计', async () => {
  const beforeCount = mock.state.summaryRequests.length;
  let last;
  let second = null;
  let extraTurns = 0;
  for (; extraTurns < 8 && !second; ) {
    extraTurns++;
    last = await chat(S.token, { conversationId: S.convId, regenerate: false, message: turnText(100 + extraTurns) });
    assert.ok(last.done);
    if (last.compressionDone) second = last;
  }
  assert.ok(second, '继续聊天应再次触发自动压缩');
  assert.equal(mock.state.summaryRequests.length, beforeCount + 1);
  const sr2 = mock.state.summaryRequests.at(-1).body;
    assert.match(sr2.messages[1].content, /previousSummary[^\n]*## 长期记忆摘要 v1/s, '第二次整理必须带入旧摘要');
  assert.match(sr2.messages[1].content, /第2轮记录/, '第二次整理应包含新归档的较早原文');
  assert.match(second.compressionDone.summary, /长期记忆摘要 v2/);
  const mem = second.done.conversation.memory;
  assert.match(mem.summary, /长期记忆摘要 v2/);
  assert.equal(mem.compression.calls, 2);
  assert.equal(mem.compression.promptTokens, 120 + 150);
  assert.equal(mem.compression.completionTokens, 64 + 72);
  assert.equal(mem.compression.totalTokens, 184 + 222);
  assert.equal(mem.compression.cachedTokens, 80 + 100);
  assert.equal(mem.compressedCount, second.compressionDone.totalCompressed);
  assert.ok(mem.untilId > Number(S.firstUntil || 0));
  S.firstCompressionTotal = second.compressionDone.totalCompressed;
  const mainReq = mock.state.requests.at(-1).body;
  assert.match(mainReq.messages[0].content, /长期记忆摘要 v2/);
  assert.ok(!mainReq.messages[0].content.includes('长期记忆摘要 v1'), '滚动摘要只发送最新版本');
  assert.ok(!mainReq.messages.some((m) => m.content.includes('第2轮记录')), '第二轮原文已进入摘要，不再重复发送');
  const detail = await phone(`/api/conversations/${S.convId}`, S.token);
  assert.ok(detail.json.messages.some((m) => m.content === turnText(1)) && detail.json.messages.some((m) => m.content === turnText(2)), '原始第一、二轮仍可回看');
  const events = (await admin('/api/admin/events?limit=200')).json.events;
  const compressedEvents = events.filter((e) => e.type === 'context.compressed');
  assert.equal(compressedEvents.length, 2);
  assert.ok(compressedEvents[0].data.compressedMessages >= 2);
  assert.ok(compressedEvents[0].message.includes('自动压缩较早对话'));
  stepLog(`第二次压缩又追加 ${extraTurns} 轮，累计归档 ${second.compressionDone.totalCompressed} 条消息，压缩调用累计消耗 ${mem.compression.totalTokens} tokens`);
});

test('04 摘要失败自动回退：仍保留最近原文继续回答，原始消息和记忆不被破坏；下一轮可恢复', async () => {
  mock.state.summaryMode = 'error500';
  let convId = null;
  let failure = null;
  let failedTurn = 0;
  for (; failedTurn < 8 && !failure; ) {
    failedTurn++;
    const body = { message: `回退测试第${failedTurn}轮：` + FILLER.repeat(4) };
    if (convId) body.conversationId = convId;
    const r = await chat(S.token, body);
    if (r.done) convId = r.done.conversation.id;
    if (r.compressionFailed) failure = r;
  }
  assert.ok(failure, '摘要上游持续 500 时应触发 compression failed 事件');
  assert.equal(failure.error, undefined, '摘要失败不应让主回答失败');
  assert.ok(failure.done && failure.content.length > 0, '回退后仍应生成正常回答');
  assert.ok(failure.events.findIndex((e) => e.type === 'compression' && e.phase === 'failed') < failure.events.findIndex((e) => e.type === 'content'));
  assert.match(failure.compressionFailed.message, /自动整理较早对话失败/);
  assert.ok(failure.compressionFailed.droppedMessages >= 2);
  assert.equal(failure.done.conversation.memory.summary, '');
  assert.equal(failure.done.conversation.memory.compression.calls, 0);
  const mainReq = mock.state.requests.at(-1).body;
  assert.ok(!mainReq.messages.some((m) => m.role === 'system'), '回退请求没有伪造摘要');
  const fullCount = failedTurn * 2;
  assert.ok(mainReq.messages.length < fullCount, '回退请求只发送最近一段原文以腾出上下文');
  assert.equal(mainReq.messages.at(-1).role, 'user');
  assert.match(mainReq.messages.at(-1).content, new RegExp(`回退测试第${failedTurn}轮`));
  const detail = await phone(`/api/conversations/${convId}`, S.token);
  assert.equal(detail.json.messages.length, fullCount, '回退不删除原始消息');
  assert.equal(detail.json.messages[0].content, `回退测试第1轮：` + FILLER.repeat(4));
  const events = (await admin('/api/admin/events?limit=200')).json.events;
  const failEv = events.find((e) => e.type === 'context.compression_failed');
  assert.ok(failEv && failEv.level === 'warn' && failEv.data.droppedMessages >= 2);
  S.fallbackConvId = convId;
  stepLog(`摘要失败时回退：本轮仅发送 ${mainReq.messages.length} 条（完整历史 ${fullCount} 条），回答仍成功`);

  // 恢复摘要模型后，下一轮会重试并成功写入摘要
  mock.state.summaryMode = 'normal';
  const recovered = await chat(S.token, { conversationId: convId, message: '恢复测试：请继续。' });
  assert.ok(recovered.done, '恢复后主回答应成功');
  assert.ok((recovered.compressionDone || recovered.compressionFailed), '应再次尝试上下文整理');
  if (recovered.compressionDone) {
    assert.match(recovered.compressionDone.summary, /长期记忆摘要/);
    assert.match(recovered.done.conversation.memory.summary, /长期记忆摘要/);
    assert.equal(recovered.done.conversation.memory.compression.calls, 1);
    stepLog('摘要模型恢复后，下一轮成功生成记忆摘要');
  } else {
    // 若该轮按新估算未到阈值，则至少状态保持可继续；再用一轮触发
    const retry = await chat(S.token, { conversationId: convId, message: '恢复测试：再试一次。' });
    assert.ok(retry.compressionDone, '恢复后应能成功压缩');
    assert.match(retry.done.conversation.memory.summary, /长期记忆摘要/);
    stepLog('摘要模型恢复后，随后一轮成功生成记忆摘要');
  }
});

test('05 关闭自动压缩时不触发摘要，动态 max_tokens 根据剩余上下文收紧', async () => {
  const upd = await admin('/api/admin/models/local_default', { method: 'PUT', body: { autoCompress: false } });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.model.autoCompress, false);
  const model = gw.config.getModel('local_default');
  let big = '请整理下面这段很长的会议记录：';
  while (estimateTokens(big) < 820) big += '山间清晨的雾气缓缓散开，远处的屋檐下传来清脆的风铃声。';
  const beforeSummary = mock.state.summaryRequests.length;
  const r = await chat(S.token, { message: big });
  assert.ok(r.done);
  assert.equal(r.compressionStart, undefined, '关闭自动压缩后不应发起压缩');
  assert.equal(mock.state.summaryRequests.length, beforeSummary);
  assert.equal(r.done.conversation.memory.calls, undefined);
  assert.equal(r.done.conversation.memory.compression.calls, 0);
  const req = mock.state.requests.at(-1).body;
  const expected = computeDynamicMaxTokens({ model, outboundMessages: req.messages, contextWindow: 1024 });
  assert.equal(req.max_tokens, expected);
  assert.ok(expected < 256 && expected > 0, `提示已接近上下文时，输出上限应从 256 收紧到剩余空间（实际 ${expected}）`);
  assert.ok(expected + estimateTokens(big) + 64 <= 1024, '提示 token + 输出上限 + 安全余量应落在上下文窗口内');
  stepLog(`关闭自动压缩后无摘要请求；长提示下 max_tokens 自动从 256 收紧到 ${expected}`);

  // 恢复默认设置，避免影响后续使用
  const restore = await admin('/api/admin/models/local_default', { method: 'PUT', body: { autoCompress: true } });
  assert.equal(restore.json.model.autoCompress, true);
});

test('06 电脑端导出包含记忆摘要、压缩用量与全部原始消息，仍不泄露密钥或设备令牌', async () => {
  const exp = await admin('/api/admin/export', { method: 'GET' });
  assert.equal(exp.status, 200);
  assert.ok(!exp.text.includes(MOCK_API_KEY));
  assert.ok(!exp.text.includes(S.token));
  const data = exp.json;
  const conv = data.conversations.find((c) => c.id === S.convId);
  assert.match(conv.summary, /长期记忆摘要 v2/);
  assert.ok(conv.compressed_count >= 4);
  assert.equal(conv.compression_calls, 2);
  assert.equal(conv.compression_total_tokens, 406);
  const raw = data.messages.filter((m) => m.conversation_id === S.convId);
  assert.ok(raw.some((m) => m.content === turnText(1)) && raw.some((m) => m.content === turnText(2)));
});
