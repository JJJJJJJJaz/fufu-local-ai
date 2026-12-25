/**
 * 为界面预览与浏览器自动化准备一组演示数据。
 * 所有回答都由 tests/mock-upstream.mjs 生成，仅用于验证界面和链路，不代表真实模型能力。
 */
import { MOCK_API_KEY, MOCK_MODEL } from './mock-upstream.mjs';

function parseSse(text) {
  const events = [];
  for (const block of text.replace(/\r\n/g, '\n').split('\n\n')) {
    const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).join('\n');
    if (!data) continue;
    try { events.push(JSON.parse(data)); } catch { /* ignore */ }
  }
  return events;
}

export async function seedDemo(gw, mock, base) {
  async function admin(pathname, options = {}) {
    const res = await fetch(base + pathname, {
      method: options.method || (options.body !== undefined ? 'POST' : 'GET'),
      headers: { 'X-Admin-Token': gw.adminToken, ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`admin seed ${pathname}: ${json?.error?.message || res.status}`);
    return json;
  }
  async function chat(token, body) {
    const res = await fetch(base + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body)
    });
    const text = await res.text();
    const events = parseSse(text);
    return { events, done: events.find((e) => e.type === 'done'), error: events.find((e) => e.type === 'error') };
  }
  async function register(username, password, deviceName) {
    const inv = await admin('/api/admin/invitations', { method: 'POST', body: { ttlMinutes: 1440 } });
    const res = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, inviteCode: inv.invitation.code, deviceName }) });
    const data = await res.json();
    if (!res.ok) throw new Error(`register seed: ${data?.error?.message || res.status}`);
    return data;
  }

  await admin('/api/admin/models/local_default', { method: 'PUT', body: { baseUrl: mock.url, apiKey: MOCK_API_KEY, contextWindow: 65536, maxTokens: 1024, name: '本地模型' } });
  const extra = await admin('/api/admin/models', { method: 'POST', body: {
    name: 'DeepSeek · 第三方', kind: 'thirdparty', baseUrl: mock.url, apiKey: 'third-party-secret', model: MOCK_MODEL,
    contextWindow: 131072, maxTokens: 512, temperature: 0.3, topP: 0.9, enabled: true, isDefault: false
  } });
  await admin('/api/admin/models/local_default/test', { method: 'POST' });
  await admin(`/api/admin/models/${extra.model.id}/test`, { method: 'POST' });

  // 先进行第一轮默认介绍，再生成带关键词的演示回答
  const a = await register('演示用户A', 'demo-pass-123', '我的手机');
  const b = await register('演示用户B', 'demo-pass-456', '平板 · 书桌');
  const intro = await chat(a.token, { message: '你好，先介绍一下你自己吧。' });
  if (!intro.done) throw new Error('mock intro failed');
  const introId = intro.done.conversation.id;
  const introFollow = await chat(a.token, { conversationId: introId, message: '那它和云端 AI 有什么区别？' });
  if (!introFollow.done) throw new Error('mock follow-up failed');

  const weekly = await chat(a.token, { message: '帮我把这段周报写得更简洁：这周主要完成了本地模型接入和手机端联调，测试了流式输出，也整理了使用说明。' });
  if (!weekly.done) throw new Error('mock weekly failed');
  const titles = await chat(b.token, { message: '帮我想三个适合周末读书的标题' });
  if (!titles.done) throw new Error('mock titles failed');

  const failed = await chat(a.token, { message: '触发错误，检查一下错误提示是否友好。' });
  if (!failed.error) throw new Error('mock error conversation did not fail as expected');

  // 让备用平板显示“离线”状态
  gw.store.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(Date.now() - 2.6 * 3600 * 1000, b.device.id);
  gw.store.touchDevice(a.device.id, Date.now());
  await admin('/api/admin/events?limit=10');

  return {
    tokenA: a.token, deviceA: a.device.id, tokenB: b.token, deviceB: b.device.id,
    accountA: a.account.id, accountB: b.account.id, usernameA: '演示用户A', usernameB: '演示用户B', passwordA: 'demo-pass-123', passwordB: 'demo-pass-456',
    introId, weeklyId: weekly.done.conversation.id, titlesId: titles.done.conversation.id, failedId: failed.error?.message?.conversationId || introId
  };
}
