/**
 * 上游模型适配层：当前实现覆盖 OpenAI 兼容的 /chat/completions 流式协议，
 * 并把各家不同的 reasoning / usage / cached tokens 字段归一化。
 */

export class UpstreamError extends Error {
  constructor(code, message, status = 0) {
    super(message);
    this.name = 'UpstreamError';
    this.code = code;
    this.status = status;
  }
}

function asInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

export function normalizeUsage(u) {
  if (!u || typeof u !== 'object') return null;
  const prompt = asInt(u.prompt_tokens ?? u.input_tokens);
  const completion = asInt(u.completion_tokens ?? u.output_tokens);
  const cached = asInt(
    u.prompt_tokens_details?.cached_tokens ??
    u.input_tokens_details?.cached_tokens ??
    u.prompt_cache_hit_tokens ??
    u.cache_read_input_tokens ??
    u.cached_tokens
  );
  const reasoning = asInt(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens);
  const total = asInt(u.total_tokens) ?? (prompt !== null && completion !== null ? prompt + completion : null);
  if ([prompt, completion, total, cached, reasoning].every((v) => v === null)) return null;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: total,
    cachedTokens: cached,
    reasoningTokens: reasoning,
    estimated: false
  };
}

function usageFromTimings(t) {
  if (!t || typeof t !== 'object') return null;
  const cached = asInt(t.cache_n);
  const processed = asInt(t.prompt_n);
  const predicted = asInt(t.predicted_n);
  if (processed === null && predicted === null) return null;
  const prompt = (processed ?? 0) + (cached ?? 0);
  const completion = predicted ?? 0;
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: prompt + completion,
    cachedTokens: cached,
    reasoningTokens: null,
    estimated: false,
    source: 'timings'
  };
}

export function estimateTokens(text) {
  if (!text) return 0;
  const s = String(text);
  const cjk = (s.match(/[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u303F]/g) || []).length;
  const rest = s.length - cjk;
  return Math.max(1, Math.ceil(cjk * 0.9 + rest / 3.6));
}

export function estimateUsage(messages, completionText, reasoningText = '') {
  const prompt = messages.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 2);
  const completion = estimateTokens(completionText) + estimateTokens(reasoningText);
  return {
    promptTokens: prompt,
    completionTokens: completion,
    totalTokens: prompt + completion,
    cachedTokens: null,
    reasoningTokens: null,
    estimated: true
  };
}

function textFrom(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      if (typeof part.text === 'string') return part.text;
      if (typeof part.content === 'string') return part.content;
      if (part.thinking) return part.thinking;
      return '';
    }).join('');
  }
  return '';
}

function upstreamDetail(text) {
  if (!text) return '';
  let msg = '';
  try {
    const j = JSON.parse(text);
    msg = j?.error?.message || j?.message || j?.detail || '';
    if (typeof msg !== 'string') msg = JSON.stringify(msg);
  } catch {
    msg = text;
  }
  return String(msg).replace(/\s+/g, ' ').trim().slice(0, 300);
}

function errorForStatus(status, detail) {
  if (status === 401 || status === 403) {
    return new UpstreamError('upstream_auth', '模型服务认证失败：请检查电脑端配置的 API 密钥。', status);
  }
  if (status === 404) {
    return new UpstreamError('upstream_not_found', '模型接口不存在（404）：请检查电脑端填写的 API 地址，通常应以 /v1 结尾。', status);
  }
  if (status === 429) {
    return new UpstreamError('upstream_rate_limit', '模型服务提示请求过多或额度不足，请稍后再试或检查第三方账户余额。', status);
  }
  if (status === 400 || status === 422) {
    return new UpstreamError('upstream_bad_request', `模型服务拒绝了本次请求${detail ? '：' + detail : '。'}`, status);
  }
  if (status === 503 || status === 502) {
    return new UpstreamError('upstream_unavailable', `模型服务暂时不可用（HTTP ${status}），请确认本地模型已加载完成。`, status);
  }
  return new UpstreamError('upstream_error', `模型服务返回错误（HTTP ${status}）${detail ? '：' + detail : ''}`, status);
}

/**
 * 调用上游并逐个产出标准事件：
 *   { type: 'reasoning' | 'content', content }
 *   { type: 'usage', usage }
 *   { type: 'finish', reason }
 */
export async function* streamCompletion({ model, apiKey, messages, signal }) {
  const url = new URL('chat/completions', model.baseUrl);
  const payload = {
    model: model.model,
    messages,
    stream: true
  };
  if (model.streamOptions !== false) payload.stream_options = { include_usage: true };
  if (Number.isFinite(Number(model.temperature))) payload.temperature = Number(model.temperature);
  if (Number.isFinite(Number(model.topP))) payload.top_p = Number(model.topP);
  if (Number.isFinite(Number(model.maxTokens)) && Number(model.maxTokens) > 0) payload.max_tokens = Number(model.maxTokens);
  // 深度思考仅在管理员为模型明确声明控制协议后发送；不根据模型名称猜测，也不把 reasoning 展示能力当作可控开关。
  if (model.thinkingControl && typeof model.thinkingEnabled === 'boolean') {
    if (model.thinkingControl === 'enable_thinking') payload.chat_template_kwargs = { ...(payload.chat_template_kwargs || {}), enable_thinking: model.thinkingEnabled };
    else if (model.thinkingControl === 'reasoning_effort') payload.reasoning_effort = model.thinkingEnabled ? 'high' : 'none';
  }

  const headers = { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  let response;
  try {
    response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal });
  } catch (err) {
    if (signal?.aborted) throw new UpstreamError('aborted', '已停止生成');
    throw new UpstreamError('upstream_unreachable', '无法连接模型服务，请确认电脑上的本地模型已启动，或检查第三方 API 地址与电脑网络。');
  }

  if (!response.ok) {
    let text = '';
    try { text = (await response.text()).slice(0, 4000); } catch { /* ignore */ }
    throw errorForStatus(response.status, upstreamDetail(text));
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  // 某些兼容服务会忽略 stream=true，直接返回一个完整 JSON。
  if (contentType.includes('application/json')) {
    let data;
    try { data = await response.json(); } catch { throw new UpstreamError('upstream_bad_response', '模型服务返回了无法解析的 JSON。'); }
    if (data?.error) {
      const detail = typeof data.error === 'string' ? data.error : data.error.message;
      throw new UpstreamError('upstream_error', `模型服务返回错误${detail ? '：' + String(detail).slice(0, 300) : ''}`);
    }
    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    const reasoning = textFrom(msg.reasoning_content ?? msg.reasoning ?? msg.thinking);
    const content = textFrom(msg.content);
    if (reasoning) yield { type: 'reasoning', content: reasoning };
    if (content) yield { type: 'content', content };
    const usage = normalizeUsage(data?.usage) || usageFromTimings(data?.timings);
    if (usage) yield { type: 'usage', usage };
    yield { type: 'finish', reason: choice?.finish_reason || 'stop' };
    return;
  }

  if (!response.body) throw new UpstreamError('upstream_bad_response', '模型服务返回了空响应。');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let usage = null;
  let timingsUsage = null;
  let finishReason = null;
  let sawDone = false;

  function* handleEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    if (ev.error) {
      const detail = typeof ev.error === 'string' ? ev.error : (ev.error.message || '未知错误');
      throw new UpstreamError('upstream_error', `模型服务返回错误：${String(detail).slice(0, 300)}`);
    }
    if (ev.usage) {
      const normalized = normalizeUsage(ev.usage);
      if (normalized) usage = normalized;
    }
    if (ev.timings) {
      const fromTimings = usageFromTimings(ev.timings);
      if (fromTimings) timingsUsage = fromTimings;
    }
    for (const choice of ev.choices || []) {
      const delta = choice.delta || choice.message || {};
      const reasoning = textFrom(delta.reasoning_content ?? delta.reasoning ?? delta.thinking);
      const content = textFrom(delta.content);
      if (reasoning) yield { type: 'reasoning', content: reasoning };
      if (content) yield { type: 'content', content };
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
  }

  try {
    outer: while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        const trimmed = line.trimStart();
        if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('event:') || trimmed.startsWith('id:') || trimmed.startsWith('retry:')) continue;
        if (!trimmed.startsWith('data:')) continue;
        const data = trimmed.slice(5).trim();
        if (!data) continue;
        if (data === '[DONE]') { sawDone = true; break outer; }
        let ev;
        try { ev = JSON.parse(data); } catch { continue; }
        yield* handleEvent(ev);
      }
    }
    buffer += decoder.decode();
    const tail = buffer.trim();
    if (!sawDone && tail.startsWith('data:')) {
      const data = tail.slice(5).trim();
      if (data === '[DONE]') sawDone = true;
      else if (data) {
        try { yield* handleEvent(JSON.parse(data)); } catch (err) { if (err instanceof UpstreamError) throw err; }
      }
    }
    if (signal?.aborted) throw new UpstreamError('aborted', '已停止生成');
    if (usage) yield { type: 'usage', usage };
    else if (timingsUsage) yield { type: 'usage', usage: timingsUsage };
    yield { type: 'finish', reason: finishReason || (sawDone ? 'stop' : null) };
  } catch (err) {
    if (err instanceof UpstreamError) throw err;
    if (signal?.aborted) throw new UpstreamError('aborted', '已停止生成');
    throw new UpstreamError('upstream_stream_error', '模型回答传输中断，请稍后重试。');
  } finally {
    try { await reader.cancel(); } catch { /* already closed */ }
  }
}
