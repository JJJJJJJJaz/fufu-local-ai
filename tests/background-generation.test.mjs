import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TMP = path.join(os.tmpdir(), `fufu-background-gen-${Date.now()}-${process.pid}`); fs.mkdirSync(TMP, { recursive: true }); test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

async function readUntilContent(res, hit) { const reader = res.body.getReader(); const dec = new TextDecoder(); let buffer = ''; try { while (true) { const { value, done } = await reader.read(); if (done) break; buffer += dec.decode(value, { stream: true }); if (hit(buffer)) break; } } finally { try { await reader.cancel(); } catch {} } return buffer; }
async function waitFinal(gw, id, predicate = (m) => m.role === 'assistant') { for (let i = 0; i < 320; i++) { const msgs = gw.store.getMessages(id); const last = msgs[msgs.length - 1]; if (last && predicate(last)) return last; await sleep(80); } throw new Error('等待后台回答超时'); }

test('后台继续生成：标记为可后台的聊天在手机 SSE 断开后不中断上游，完整落库且无 aborted；新请求可查询 activeGeneration=false 并同步；显式 /api/chat/stop 仍能中止并保留部分', async () => {
  const mock = await startMockUpstream(); mock.state.slowDelayMs = 12; const gw = createGateway({ dataDir: path.join(TMP, 'data'), env: { QWEN_API_KEY: MOCK_API_KEY, QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { log() {}, warn() {}, error() {} } });
  gw.config.updateModel('local_default', { baseUrl: mock.url, model: 'local-model', contextWindow: 8192, maxTokens: 1024 }); const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123456', deviceName: '后台测试手机' }) }).then((r) => r.json());
    const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.token}`, 'X-Fufu-Background': '1' }; const abortedBefore = mock.state.aborted;
    // 模拟 App 切后台/WebView 被挂起：读到第一段正文后直接取消 HTTP 读取并中止 fetch。
    const ctrl = new AbortController();
    let res = await fetch(base + '/api/chat', { method: 'POST', headers: auth, body: JSON.stringify({ message: '慢一点，我要测试切到后台继续生成。', modelId: 'local_default' }), signal: ctrl.signal });
    assert.equal(res.status, 200); const text = await readUntilContent(res, (buf) => buf.includes('"type":"content"')); ctrl.abort(); assert.ok(text.includes('"type":"meta"'));
    // 断开后马上查询：电脑仍在生成；随后应完整结束、保留全部 slow mock 正文且上游没有被 abort。
    let sawActive = false; for (let i = 0; i < 20; i++) { const id = gw.store.listConversations(gw.store.getDefaultAdmin().id)[0].id; const info = await fetch(base + `/api/conversations/${id}`, { headers: { Authorization: `Bearer ${login.token}` } }).then((r) => r.json()); if (info.activeGeneration) { sawActive = true; break; } await sleep(30); }
    assert.equal(sawActive, true, 'SSE 断开后服务器仍报告该会话正在生成');
    const convId = gw.store.listConversations(gw.store.getDefaultAdmin().id)[0].id; const final = await waitFinal(gw, convId, (m) => m.role === 'assistant'); assert.equal(final.aborted, 0); assert.equal(final.finish_reason, 'stop'); assert.equal(final.content, '这是一段用来测试停止生成的回答。'.repeat(80), '后台生成完整回答，不受客户端断开影响'); assert.equal(mock.state.aborted, abortedBefore, '手机断开不再中止上游模型');
    const info = await fetch(base + `/api/conversations/${convId}`, { headers: { Authorization: `Bearer ${login.token}` } }).then((r) => r.json()); assert.equal(info.activeGeneration, false); assert.equal(info.messages.at(-1).content, final.content);
    // 显式停止：先读一段内容，再调用 Stop；应中止上游、保存 aborted 部分，且不能继续完成。
    res = await fetch(base + '/api/chat', { method: 'POST', headers: auth, body: JSON.stringify({ conversationId: convId, message: '慢一点，测试后台显式停止。', modelId: 'local_default' }) }); await readUntilContent(res, (buf) => buf.includes('"type":"content"'));
    const stop = await fetch(base + '/api/chat/stop', { method: 'POST', headers: auth, body: JSON.stringify({ conversationId: convId }) }).then((r) => r.json()); assert.equal(stop.ok, true); assert.equal(stop.stopped, true);
    const stopped = await waitFinal(gw, convId, (m) => m.role === 'assistant' && m.aborted === 1); assert.equal(stopped.finish_reason, 'aborted'); assert.ok(stopped.content.length > 0 && stopped.content.length < final.content.length); await sleep(120); assert.ok(mock.state.aborted > abortedBefore, '显式停止才中止上游');
    const again = await fetch(base + '/api/chat/stop', { method: 'POST', headers: auth, body: JSON.stringify({ conversationId: convId }) }).then((r) => r.json()); assert.equal(again.stopped, false, '已完成/停止会话再次停止是无害幂等');
  } finally { await gw.close(); await mock.close(); }
});
