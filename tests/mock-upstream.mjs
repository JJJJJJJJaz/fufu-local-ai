/**
 * 仅用于自动化测试与界面预览的模拟 OpenAI 兼容上游。
 * 它不包含真实模型能力，也不会伪装成真实推理结果。
 */
import http from 'node:http';
import { fileURLToPath } from 'node:url';

export const MOCK_MODEL = 'local-model';
export const MOCK_API_KEY = 'mock-local-secret-key';

const DEFAULT_REASONING = '用户想认识我，并了解本地 AI 是怎么工作的。回答应当友好、简洁，说清楚：手机只是入口，推理发生在电脑上，对话记录也留在电脑端。';
const DEFAULT_CONTENT = [
  '你好，我是运行在**这台电脑**上的本地 AI。',
  '',
  '你把手机当作一扇窗，真正思考和生成答案的地方，是书桌上的这台电脑：',
  '',
  '- 问题从手机发出，在电脑上完成推理',
  '- 对话记录保存在电脑端，随时可以回看',
  '- 即使不在同一个 Wi‑Fi，也能通过加密隧道找到我',
  '',
  '```js',
  '// 电脑端转发器会替你带上密钥',
  "fetch('/api/chat', { method: 'POST' });",
  '```',
  '',
  '有什么想聊的，尽管告诉我。'
].join('\n');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function startMockUpstream({ port = 0, apiKey = MOCK_API_KEY } = {}) {
  const state = {
    mode: 'normal', // normal | slow | nonstream | nousage | error400 | error500
    requests: [],
    summaryRequests: [],
    summaryMode: 'normal', // normal | error500 | empty
    aborted: 0,
    callCount: 0
  };

  function checkAuth(req, res) {
    const allowed = new Set([`Bearer ${apiKey}`, 'Bearer third-party-secret']);
    if (!allowed.has(req.headers.authorization || '')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { type: 'authentication_error', message: 'missing or wrong API key' } }));
      return false;
    }
    return true;
  }

  async function readBody(req) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return Buffer.concat(chunks).toString('utf8');
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      if (!checkAuth(req, res)) return;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data: [{ id: MOCK_MODEL, object: 'model', owned_by: 'mock' }] }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/chat/completions') {
      if (!checkAuth(req, res)) return;
      let body;
      try { body = JSON.parse(await readBody(req)); } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'invalid json' } }));
        return;
      }
      state.requests.push({ body, auth: req.headers.authorization, receivedAt: Date.now() });
      // 自动上下文压缩的“记忆整理”请求：与正常聊天分开统计，不计入 callCount。
      const firstSystem = body.messages?.[0]?.role === 'system' ? String(body.messages[0].content || '') : '';
      const isSummaryRequest = body.messages?.length === 2 && firstSystem.includes('对话记忆整理器') && String(body.messages?.[1]?.content || '').includes('fufu-untrusted-history-data');
      if (isSummaryRequest) {
        state.summaryRequests.push({ body, auth: req.headers.authorization, receivedAt: Date.now() });
        if (state.summaryGate) await state.summaryGate;
        const summaryMode = state.summaryMode || 'normal';
        if (summaryMode === 'error500') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'mock summarizer temporary failure' } }));
          return;
        }
        const round = state.summaryRequests.length;
        const summaryText = `## 长期记忆摘要 v${round}\n- 用户正在测试芙芙的上下文自动压缩。\n- 约定：最近几轮保留原文，较早内容归档为摘要。\n- 关键事实：蓝鲸项目预算上限为 42 万元。`;
        const summaryUsage = { prompt_tokens: 120 + (round - 1) * 30, completion_tokens: 64 + (round - 1) * 8, total_tokens: 184 + (round - 1) * 38, prompt_tokens_details: { cached_tokens: 80 + (round - 1) * 20 } };
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        let finished = false;
        res.on('close', () => { if (!finished) state.aborted += 1; });
        const send = (obj) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
        send({ id: 'mock-summary-' + round, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
        if (summaryMode !== 'empty') {
          for (let i = 0; i < summaryText.length; i += 10) {
            await sleep(3);
            if (res.destroyed) return;
            send({ id: 'mock-summary-' + round, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: summaryText.slice(i, i + 10) }, finish_reason: null }] });
          }
        }
        send({ id: 'mock-summary-' + round, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        send({ id: 'mock-summary-' + round, object: 'chat.completion.chunk', choices: [], usage: summaryUsage });
        res.write('data: [DONE]\n\n');
        finished = true;
        res.end();
        return;
      }
      state.callCount += 1;
      const lastUser = [...(body.messages || [])].reverse().find((m) => m.role === 'user')?.content || '';
      const mode = lastUser.includes('触发错误') ? 'error400' : (lastUser.includes('慢一点') ? 'slow' : state.mode);

      if (mode === 'error400') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'mock upstream rejected this request', type: 'invalid_request_error' } }));
        return;
      }
      if (mode === 'error500') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'mock internal failure' } }));
        return;
      }

      const call = state.callCount;
      // 任何新对话的“自我介绍”都返回第一段模板；其他情况按调用次数模拟后续回答。
      const introFirstTurn = lastUser.includes('介绍一下你自己') && (body.messages?.length || 0) === 1;
      const defaultTurn = call === 1 || introFirstTurn;
      const reasoning = defaultTurn ? DEFAULT_REASONING : '继续沿着刚才的介绍回答。保持友好的语气，用中文简洁表达。';
      let content;
      if (lastUser.includes('慢一点')) content = '这是一段用来测试停止生成的回答。'.repeat(80);
      else if (defaultTurn) content = DEFAULT_CONTENT;
      else if (lastUser.includes('周报')) content = [
        '下面是一版更简洁的周报，保留了重点，也去掉了重复的表达：',
        '',
        '> **本周进展**：完成本地模型接入与手机端联调，核心对话流程已跑通。',
        '',
        '- **已完成**：流式回答、思考过程、上下文与用量统计',
        '- **进行中**：整理 Tailscale 远程访问说明',
        '- **下周计划**：补充异常场景测试并收集使用反馈',
        '',
        '如果你们团队习惯用数据说话，可以在「已完成」里补一句具体的完成度或结果。'
      ].join('\n');
      else if (lastUser.includes('周末') || lastUser.includes('读书')) content = [
        '给你三个方向不同、但都很适合周末慢读的标题：',
        '',
        '1. **《把下午还给一本书》** —— 偏生活随笔，适合温暖、松弛的封面。',
        '2. **《在字里行间散个步》** —— 偏文艺，强调阅读的节奏和漫游感。',
        '3. **《周末，只读十页》** —— 轻松具体，适合做系列栏目或短视频选题。',
        '',
        '你更喜欢偏文艺的表达，还是更直接、有点俏皮的方向？我可以继续帮你打磨。'
      ].join('\n');
      else content = [
        '当然可以。接着刚才的话题，这里有三个值得记住的点：',
        '',
        '1. **手机只负责界面**：它不保存模型权重，也不持有模型密钥。',
        '2. **电脑负责推理与记录**：即使手机清除了浏览器数据，电脑端仍有对话日志。',
        '3. **你掌握入口**：在电脑控制台里可以随时撤销某台手机的绑定。',
        '',
        '如果你想继续测试，可以问我一件事，我会接着这段上下文回答。'
      ].join('\n');

      const usage = {
        prompt_tokens: defaultTurn ? 128 : 246,
        completion_tokens: defaultTurn ? 86 : 72,
        total_tokens: defaultTurn ? 214 : 318,
        prompt_tokens_details: { cached_tokens: defaultTurn ? 64 : 192 },
        completion_tokens_details: { reasoning_tokens: defaultTurn ? 37 : 22 }
      };

      if (mode === 'nonstream') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ id: 'mock-' + call, choices: [{ index: 0, message: { role: 'assistant', content, reasoning_content: reasoning }, finish_reason: 'stop' }], usage }));
        return;
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive'
      });
      let finished = false;
      res.on('close', () => { if (!finished) state.aborted += 1; });
      const send = (obj) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`); };
      const delay = mode === 'slow' ? (Number(state.slowDelayMs) || 140) : 9;

      send({ id: 'mock-' + call, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });

      // 1) reasoning_content 分片
      const reasoningParts = mode === 'slow' ? [reasoning] : [reasoning.slice(0, Math.ceil(reasoning.length / 2)), reasoning.slice(Math.ceil(reasoning.length / 2))];
      for (const part of reasoningParts) {
        await sleep(delay);
        if (res.destroyed) return;
        send({ id: 'mock-' + call, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { reasoning_content: part }, finish_reason: null }] });
      }

      // 2) content 分片：模拟真实模型逐字返回，同时保留 Markdown 完整性
      const size = mode === 'slow' ? 3 : 4;
      for (let i = 0; i < content.length; i += size) {
        await sleep(delay);
        if (res.destroyed) return;
        send({ id: 'mock-' + call, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: content.slice(i, i + size) }, finish_reason: null }] });
      }

      await sleep(delay);
      if (res.destroyed) return;
      send({ id: 'mock-' + call, object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
      if (mode !== 'nousage') {
        send({ id: 'mock-' + call, object: 'chat.completion.chunk', choices: [], usage });
      }
      res.write('data: [DONE]\n\n');
      finished = true;
      res.end();
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found' } }));
  });

  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  return {
    port: address.port,
    url: `http://127.0.0.1:${address.port}/v1`,
    state,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  };
}

const isMain = process.argv[1] && new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') === process.argv[1];
if (isMain) {
  const port = Number(process.env.MOCK_UPSTREAM_PORT || 19451);
  const mock = await startMockUpstream({ port });
  console.log(`Mock OpenAI-compatible upstream listening on ${mock.url}`);
  console.log(`Model: ${MOCK_MODEL}`);
}
