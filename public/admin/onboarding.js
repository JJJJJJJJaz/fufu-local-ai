/**
 * 电脑控制台 · 首次配置向导。
 * 仅调用本机控制台已有管理 API：修改管理员密码、配置并测试模型、检查/开启 Tailscale Funnel。
 * 不接触真实密钥以外的任何数据；API Key 只存在于当前密码输入框，保存后立即从向导状态清除。
 */
import { qrcode } from '/vendor/qrcode.mjs';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const STEPS = [
  { key: 'welcome', label: '开始', icon: '✦' },
  { key: 'security', label: '管理员安全', icon: '🛡' },
  { key: 'model', label: '连接模型', icon: '◈' },
  { key: 'phone', label: '手机访问', icon: '◫' },
  { key: 'finish', label: '完成', icon: '✓' }
];
const PRESETS = {
  ollama: { id: 'ollama', label: 'Ollama', kind: 'local', name: 'Ollama · 本机', baseUrl: 'http://127.0.0.1:11434/v1', model: '', hint: '先在电脑启动 Ollama 并拉取模型，例如 qwen3:8b' },
  lmstudio: { id: 'lmstudio', label: 'LM Studio', kind: 'local', name: 'LM Studio · 本机', baseUrl: 'http://127.0.0.1:1234/v1', model: '', hint: '在 LM Studio 开启 Local Server，并填写其模型 ID' },
  llamacpp: { id: 'llamacpp', label: 'llama.cpp', kind: 'local', name: 'llama.cpp · 本机', baseUrl: 'http://127.0.0.1:8080/v1', model: '', hint: '启动 llama-server 后，填写加载的模型 ID' },
  polystrata: { id: 'polystrata', label: 'PolyStrata', kind: 'local', name: 'PolyStrata · 本机', baseUrl: 'http://127.0.0.1:18451/v1', model: '', hint: '填写模型服务 /models 返回的完整模型 ID；也可在 model-services.json 配置自动启动' },
  thirdparty: { id: 'thirdparty', label: '第三方 API', kind: 'thirdparty', name: '第三方模型', baseUrl: '', model: '', hint: '填写服务商提供的 OpenAI 兼容 HTTPS 地址、模型 ID 与 API Key' }
};
const ICON = {
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 12h14m-5-5 5 5-5 5"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M19 12H5m5-5-5 5 5 5"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.4 2.8 8.4 7 10 4.2-1.6 7-5.6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  model: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 9h6v6H9zM9 1v3m6-3v3M9 20v3m6-3v3M1 9h3m-3 6h3m16-6h3m-3 6h3"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.8"/><path d="M10.5 18.3h3"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 8v5m0 3.3v.2M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M4 11a8 8 0 0 1 14-4.5L20 8M20 4v4h-4M20 13a8 8 0 0 1-14 4.5L4 16m0 4v-4h4"/></svg>'
};

let hooks = null;
let root = null;
let s = null;

function freshState() {
  return {
    step: 0, busy: false, error: '', funnelMessage: '', funnelError: '',
    discovery: null, discoveryFailed: false, draft: null, activePreset: 'ollama',
    savedModelId: null, testResult: null, testing: false, editExisting: false, securityDone: false
  };
}

function currentAccount() {
  const accounts = hooks.getAccounts() || [];
  return accounts.find((a) => a.username.toLowerCase() === 'admin' && a.role === 'admin' && !a.disabledAt)
    || accounts.find((a) => a.role === 'admin' && !a.disabledAt) || null;
}

function isPlaceholderConfiguration() {
  const models = hooks.getModels() || [];
  return models.length === 1 && models[0].id === 'local_default' && models[0].model === 'local-model' && /^http:\/\/127\.0\.0\.1:8080\/v1\/?$/.test(String(models[0].baseUrl || ''));
}

function choosePreset(id) {
  const p = PRESETS[id];
  if (!p) return;
  s.activePreset = id;
  s.error = '';
  s.draft = {
    existingId: isPlaceholderConfiguration() ? (hooks.getModels()[0]?.id || null) : null,
    name: p.name, kind: p.kind, baseUrl: p.baseUrl, model: p.model, apiKey: '', contextWindow: '32768', maxTokens: '8192'
  };
  s.testResult = null; s.savedModelId = null;
}

function activePublicUrl() {
  const ov = hooks.getOverview();
  const ts = ov?.tailscale || {};
  return ov?.server?.publicUrl || (ts.url && ts.online && ts.funnelActive ? ts.url : '');
}

function makeQrSvg(url) {
  try { const q = qrcode(0, 'M'); q.addData(url); q.make(); return q.createSvgTag({ cellSize: 4, margin: 8, alt: '芙芙手机访问地址二维码', title: '扫码打开芙芙' }); } catch { return ''; }
}

async function finishWizard(skipped) {
  if (s.busy) return;
  s.busy = true; s.error = ''; render();
  try {
    await hooks.api('/api/admin/onboarding/complete', { method: 'POST', body: { skipped: !!skipped } });
    await hooks.refreshData({ silent: true });
    close();
    hooks.toast(skipped ? '已暂存配置向导，可随时从总览重新打开' : '首次配置向导已完成，欢迎使用芙芙');
    hooks.onFinished?.();
  } catch (err) {
    s.busy = false; s.error = err?.message || '保存向导状态失败，请重试。'; render();
  }
}

function errHtml() { return `<div class="ob-alert danger" role="alert" data-ob-error-slot ${s.error ? '' : 'hidden'}>${ICON.warn}<span>${esc(s.error)}</span></div>`; }
function busyLabel(label) { return s.busy ? '正在处理，请稍候…' : label; }

function stepperHtml() {
  return `<ol class="ob-steps" aria-label="配置进度">${STEPS.map((st, i) => `<li class="${i === s.step ? 'active' : i < s.step ? 'done' : ''}" ${i === s.step ? 'aria-current="step"' : ''}><span class="ob-step-dot">${i < s.step ? '✓' : i + 1}</span><span class="ob-step-label">${esc(st.label)}</span></li>`).join('')}</ol>`;
}

function welcomeHtml() {
  return `<div class="ob-hero">
      <span class="ob-kicker">FIRST-RUN SETUP · 只需几分钟</span>
      <h2 id="obTitle">欢迎使用芙芙，把电脑变成你的本地 AI 主机</h2>
      <p class="ob-lead">这是一个只为你自己运行的自托管 AI 服务。下面完成管理员账户、模型连接和手机访问；所有配置只保存在这台电脑上。全新实例不会预置公开默认账号。</p>
    </div>
    <div class="ob-feature-grid">
      <article><span class="ob-feature-icon">${ICON.shield}</span><h3>先创建／保护管理员</h3><p>全新实例在这里创建唯一管理员，不需要先接入模型；旧实例仍使用公开初始密码时会先要求改密。</p><em>约 30 秒</em></article>
      <article><span class="ob-feature-icon model">${ICON.model}</span><h3>连接你自己的模型</h3><p>可检测本机常见兼容服务，也可填写第三方 API。电脑端会测试真实连通性，密钥用 Windows DPAPI 保存。</p><em>约 1–2 分钟</em></article>
      <article><span class="ob-feature-icon phone">${ICON.phone}</span><h3>让手机找到这台电脑</h3><p>手机通过 HTTPS Funnel 访问时不需要装 VPN。检测电脑的 Tailscale，一键开启后展示网址与二维码。</p><em>可选</em></article>
    </div>
    <div class="ob-private"><span>${ICON.shield}</span><div><strong>隐私与边界</strong><p>芙芙不内置任何公共模型、API Key 或远程中转服务。模型文件和公网入口由你自行提供；配置向导只向本机网关及你指定的模型地址发送数据。</p></div></div>
    <div class="ob-actions"><span class="ob-hint">可随时点右上角“稍后配置”，以后从总览重新打开。</span><button class="btn primary ob-next" type="button" data-ob="next">开始配置 ${ICON.arrow}</button></div>`;
}

function securityHtml() {
  const ov = hooks.getOverview();
  const pending = !!ov?.onboarding?.defaultAdminPending;
  const account = currentAccount();
  if (!account) {
    return `<div class="ob-hero compact"><span class="ob-kicker">STEP 1 · CREATE THE FIRST ADMIN</span><h2 id="obTitle">先为这台新主机创建唯一管理员</h2><p class="ob-lead">全新实例不会预置公开默认账号或密码。管理员账户与模型配置互不依赖：先在电脑本机创建管理员，不会要求先接入本地模型。</p></div>
      <div class="ob-alert"><span>${ICON.shield}</span><span>第一步只创建管理员，不测试模型、不下载模型，也不要求任何模型服务在线。创建成功后会进入“连接模型”，可继续配置或稍后处理。</span></div>
      <form id="obOwnerForm" class="ob-form" autocomplete="off">
        <div class="field full"><label for="ob-owner-username">管理员用户名 <em>仅保存在这台电脑</em></label><input id="ob-owner-username" name="username" type="text" minlength="1" maxlength="24" autocomplete="username" autocapitalize="none" spellcheck="false" required placeholder="例如：hostadmin（不要使用公开默认账号）"></div>
        <div class="field full"><label for="ob-owner-password">管理员密码 <em>至少 12 个字符，不能包含用户名或使用常见弱口令</em></label><input id="ob-owner-password" name="password" type="password" minlength="12" maxlength="72" autocomplete="new-password" required placeholder="设置只有你知道的独立长口令"></div>
        <div class="field full"><label for="ob-owner-confirm">再次确认管理员密码</label><input id="ob-owner-confirm" name="passwordConfirm" type="password" minlength="12" maxlength="72" autocomplete="new-password" required placeholder="再输入一次"></div>
        <p class="ob-field-note">密码只发送到本机网关并以 scrypt 哈希保存，不会写入日志、截图或模型配置。创建管理员不需要联网、不需要本地模型，也不会消耗 tokens。</p>
        ${errHtml()}
        <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">${ICON.back}上一步</button><span class="spacer"></span><button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>${busyLabel('创建管理员并继续连接模型')} ${ICON.arrow}</button></div>
      </form>`;
  }
  if (!pending || !account) {
    return `<div class="ob-hero compact"><span class="ob-kicker">STEP 1 · ADMIN SECURITY</span><h2 id="obTitle">管理员账户已经受保护</h2><p class="ob-lead">默认管理员的初始密码已经不再是公开默认值，无需重复设置。</p></div>
      <div class="ob-success">${ICON.check}<div><strong>管理员安全检查通过</strong><p>你仍可在“账户与设备”中随时重置密码、添加管理员或撤销设备。</p></div></div>
      ${s.error ? errHtml() : ''}
      <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">${ICON.back}上一步</button><span class="spacer"></span><button class="btn primary" type="button" data-ob="next">下一步：连接模型 ${ICON.arrow}</button></div>`;
  }
  return `<div class="ob-hero compact"><span class="ob-kicker">STEP 1 · ADMIN SECURITY</span><h2 id="obTitle">先换掉管理员的初始密码</h2><p class="ob-lead">通用版新数据库的管理员「${esc(account.username)}」仍在使用公开的默认密码。在把入口开放给手机之前，请先设置一个只有你知道的强密码。</p></div>
    <div class="ob-alert warn">${ICON.warn}<span>这是当前最重要的一步。初始密码写在本项目的公开文档里，任何能访问入口的人都知道它。</span></div>
    <form id="obSecurityForm" class="ob-form" autocomplete="off">
      <div class="field full"><label for="ob-new-password">新的管理员密码 <em>至少 10 个字符，建议混合大小写、数字与符号</em></label><input id="ob-new-password" name="newPassword" type="password" minlength="10" maxlength="72" autocomplete="new-password" required placeholder="输入新的强密码"></div>
      <div class="field full"><label for="ob-confirm-password">再次确认新密码</label><input id="ob-confirm-password" name="confirmPassword" type="password" minlength="10" maxlength="72" autocomplete="new-password" required placeholder="再输入一次"></div>
      <p class="ob-field-note">保存后，该账户的旧登录会话会被撤销；这是全新安装时通常不会影响手机。密码只发送给本机网关，以 scrypt 哈希保存。芙芙不会在日志、截图或向导中保留它。</p>
      ${errHtml()}
      <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">${ICON.back}上一步</button><span class="spacer"></span><button class="btn ghost" type="button" data-ob="next" ${s.busy ? 'disabled' : ''}>暂不修改，稍后继续</button><button class="btn primary" type="submit" ${s.busy ? 'disabled' : ''}>${busyLabel('更新管理员密码')} ${ICON.arrow}</button></div>
    </form>`;
}

function detectedHtml() {
  if (s.discovery === null) return `<div class="ob-discover"><span class="ob-spinner"></span><span>正在检查本机常见的 OpenAI 兼容模型服务…</span></div>`;
  const found = s.discovery.filter((c) => c.reachable && c.models.length);
  if (!found.length) return `<div class="ob-discover miss"><span>${ICON.warn}</span><span>没有在默认端口检测到运行中的 Ollama / LM Studio / llama.cpp / PolyStrata。请先启动模型服务，或直接手动填写下方信息。</span></div>`;
  return `<div class="ob-discover found"><div class="ob-discover-title">${ICON.check}<span>在这台电脑上发现了已运行的模型服务，点一下即可填入：</span></div>${found.map((c) => `<div class="ob-found-row"><strong>${esc(c.name)}</strong><div class="ob-found-models">${c.models.slice(0, 8).map((id) => `<button type="button" class="ob-chip" data-ob="use-found" data-kind="${esc(c.modelKind)}" data-name="${esc(c.name)}" data-url="${esc(c.baseUrl)}" data-model="${esc(id)}">${esc(id)}</button>`).join('')}</div></div>`).join('')}</div>`;
}

function modelHtml() {
  const models = hooks.getModels() || [];
  if (!isPlaceholderConfiguration() && !s.editExisting && !s.savedModelId) {
    const active = models.find((m) => m.isDefault && m.enabled) || models.find((m) => m.enabled);
    return `<div class="ob-hero compact"><span class="ob-kicker">STEP 2 · CONNECT A MODEL</span><h2 id="obTitle">模型已经配置</h2><p class="ob-lead">这台电脑上已有可用的模型配置，不需要现在覆盖它。</p></div>
      <div class="ob-success">${ICON.check}<div><strong>${esc(active?.name || models[0]?.name || '已有模型')}</strong><p>${esc(active?.model || models[0]?.model || '')}${active?.isDefault ? ' · 默认模型' : ''}${active?.enabled === false ? ' · 当前已关闭' : ' · 已开放给手机'}</p></div></div>
      ${s.error ? errHtml() : ''}
      <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">${ICON.back}上一步</button><span class="spacer"></span><button class="btn ghost" type="button" data-ob="edit-existing">添加/修改配置</button><button class="btn primary" type="button" data-ob="next">下一步：手机访问 ${ICON.arrow}</button></div>`;
  }
  if (!s.draft) choosePreset('ollama');
  const d = s.draft;
  return `<div class="ob-hero compact"><span class="ob-kicker">STEP 2 · CONNECT A MODEL</span><h2 id="obTitle">接上你的模型，让芙芙真正会回答</h2><p class="ob-lead">通用安装包含一个仅用于占位的本地模型，还不会生成回答。请选择你已经在电脑运行的模型服务，或自己的第三方 OpenAI 兼容 API。</p></div>
    ${detectedHtml()}
    <div class="ob-presets" role="group" aria-label="模型服务类型">${Object.values(PRESETS).map((p) => `<button type="button" class="ob-preset ${s.activePreset === p.id ? 'active' : ''}" data-ob="preset" data-preset="${p.id}"><strong>${esc(p.label)}</strong><span>${p.kind === 'local' ? '本机服务' : 'OpenAI 兼容 API'}</span></button>`).join('')}</div>
    <form id="obModelForm" class="ob-form ob-model-form" autocomplete="off">
      <div class="field"><label for="ob-m-name">显示名称</label><input id="ob-m-name" data-ob-field="name" name="name" type="text" maxlength="60" required value="${esc(d.name)}" placeholder="例如：我的本地模型"></div>
      <div class="field"><label for="ob-m-kind">来源</label><select id="ob-m-kind" data-ob-field="kind" name="kind"><option value="local" ${d.kind === 'local' ? 'selected' : ''}>本机模型</option><option value="thirdparty" ${d.kind === 'thirdparty' ? 'selected' : ''}>第三方 API</option></select></div>
      <div class="field full"><label for="ob-m-base">API 地址 <em>OpenAI 兼容 Base URL，通常以 /v1 结尾</em></label><input id="ob-m-base" data-ob-field="baseUrl" name="baseUrl" type="url" required value="${esc(d.baseUrl)}" placeholder="${d.kind === 'local' ? 'http://127.0.0.1:11434/v1' : 'https://api.example.com/v1'}"></div>
      <div class="field full"><label for="ob-m-model">上游模型 ID <em>必须与模型服务实际提供的 ID 一致</em></label><input id="ob-m-model" data-ob-field="model" name="model" type="text" maxlength="200" required value="${esc(d.model)}" placeholder="例如 qwen3:8b、gpt-4.1-mini 等实际模型 ID"></div>
      <div class="field full"><label for="ob-m-key">API Key <em>${d.kind === 'local' ? '多数本机服务不需要；需要时填写' : '按服务商要求填写；只保存在这台电脑'}</em></label><input id="ob-m-key" data-ob-field="apiKey" name="apiKey" type="password" autocomplete="new-password" value="${esc(d.apiKey)}" placeholder="${d.kind === 'local' ? '本机服务通常留空' : '输入你自己的 API Key'}" spellcheck="false"></div>
      <div class="field"><label for="ob-m-context">上下文窗口 <em>tokens</em></label><input id="ob-m-context" data-ob-field="contextWindow" name="contextWindow" type="number" min="512" max="10000000" required value="${esc(d.contextWindow)}"></div>
      <div class="field"><label for="ob-m-max">单次最大输出 <em>tokens</em></label><input id="ob-m-max" data-ob-field="maxTokens" name="maxTokens" type="number" min="1" max="1000000" required value="${esc(d.maxTokens)}"></div>
      <p class="ob-field-note">${esc(PRESETS[s.activePreset]?.hint || PRESETS.ollama.hint)} 不确定上下文上限时先用 32768 / 8192，之后可在“模型”里调整。</p>
      ${s.testing ? `<div class="ob-discover"><span class="ob-spinner"></span><span>配置已加密保存，正在测试模型服务认证与模型列表…</span></div>` : ''}
      ${s.testResult ? `<div class="ob-alert ${s.testResult.ok ? 'ok' : 'danger'}">${s.testResult.ok ? ICON.check : ICON.warn}<span>${esc(s.testResult.message || (s.testResult.ok ? '模型连接成功' : '模型连接失败'))}${s.testResult.latencyMs !== undefined ? `（${s.testResult.latencyMs} ms）` : ''}${s.testResult.availableModels?.length ? `<br>发现的模型：${esc(s.testResult.availableModels.slice(0, 5).join('、'))}` : ''}</span></div>` : ''}
      ${errHtml()}
      <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back" ${s.busy || s.testing ? 'disabled' : ''}>${ICON.back}上一步</button><span class="spacer"></span>${s.testResult?.ok ? `<button class="btn primary" type="button" data-ob="next" ${s.testing ? 'disabled' : ''}>模型就绪，下一步：手机访问 ${ICON.arrow}</button>` : `${s.testResult && !s.testResult.ok && s.savedModelId ? `<button class="btn ghost" type="button" data-ob="test-saved" ${s.testing ? 'disabled' : ''}>${ICON.refresh}重新测试</button><button class="btn ghost" type="button" data-ob="next" ${s.testing ? 'disabled' : ''}>已保存，稍后处理模型问题</button>` : ''}<button class="btn primary" type="submit" ${s.busy || s.testing ? 'disabled' : ''}>${s.testing ? '正在测试连接…' : (s.savedModelId ? '再次保存并测试' : '保存并测试连接')} ${ICON.arrow}</button>`}</div>
    </form>`;
}

function phoneHtml() {
  const ov = hooks.getOverview();
  const ts = ov?.tailscale || {};
  const publicUrl = activePublicUrl();
  const lanUrls = Array.isArray(ov?.lan?.urls) ? ov.lan.urls.filter((u) => /^http:\/\/\d+\.\d+\.\d+\.\d+:\d+\/$/.test(u)) : [];
  const url = publicUrl || lanUrls[0] || '';
  const lanOnly = !publicUrl && !!url;
  const qr = url ? makeQrSvg(url) : '';
  const status = ts.available
    ? (ts.online ? 'Tailscale 已安装并在线' : 'Tailscale 已安装，但当前未登录或离线')
    : '本机未检测到 Tailscale';
  return `<div class="ob-hero compact"><span class="ob-kicker">STEP 3 · PHONE ACCESS</span><h2 id="obTitle">让手机安全地找到这台电脑</h2><p class="ob-lead">电脑端只监听本机回环地址，不能直接把局域网 IP 当作手机入口。官方推荐在电脑上运行 Tailscale Funnel，为手机生成 HTTPS 公网地址；手机无需安装 VPN。</p></div>
    <div class="ob-phone-layout">
      <div class="ob-phone-main">
        <div class="ob-kv"><span>电脑端 Funnel 检测</span><strong class="${ts.online ? 'ok' : 'warn'}">${esc(status)}</strong></div>
        ${ov?.server?.publicUrl ? `<div class="ob-kv"><span>已手动固定手机地址</span><strong class="mono">${esc(ov.server.publicUrl)}</strong></div>` : ''}
        ${url ? `<div class="ob-success">${ICON.check}<div><strong>${lanOnly ? '局域网入口已就绪（同一 Wi-Fi）' : '手机访问入口已就绪'}</strong><p>${lanOnly ? '在连接同一可信 Wi-Fi 的手机浏览器扫码或打开下方地址。局域网模式是明文 HTTP，仅适合家庭私有网络；Windows 防火墙首次可能询问是否允许专用网络访问。' : '在手机浏览器打开下面的地址即可进入芙芙登录页；登录后可在电脑生成一次性邀请码，注册新账户或由已有账户登录。'}</p></div></div>
          <div class="ob-url-box"><code>${esc(url)}</code><button class="icon-btn" type="button" data-ob="copy-url" title="复制手机地址">${ICON.copy}</button></div>
          ${lanUrls.length ? `<div class="ob-lan-box"><strong>局域网地址（由 FUFU_LAN_ACCESS=1 或启动器 -Lan 显式开启）</strong>${lanUrls.map((u) => `<div class="ob-url-box"><code>${esc(u)}</code><button class="icon-btn" type="button" data-ob="copy-url" data-url="${esc(u)}" title="复制这个局域网地址">${ICON.copy}</button></div>`).join('')}<p>仅在可信私有 Wi-Fi 使用；不要在公共 Wi-Fi 开放。LAN 是明文 HTTP，不等同于 Funnel 的公网 HTTPS；有多张网卡时请选择手机可到达的那个地址。</p></div>` : ''}
          <div class="ob-note">${lanOnly ? '此入口只在同一局域网可用，不会自动暴露到公网；电脑离线或换网络后地址可能变化。需要外出访问时再开启 Tailscale Funnel。' : '电脑必须保持开机、在线且不休眠；关闭电脑或关闭 Funnel 后，手机入口立即失效。公开到公网后请务必使用强管理员密码，不要把邀请码发给不信任的人。'}</div>`
        : ts.available && ts.online ? `<div class="ob-alert warn">${ICON.warn}<span>Tailscale 在线，但 Funnel 还没有开启。点击下方按钮会调用电脑上的 Tailscale 开启 HTTPS 公网转发；首次启用可能需要在浏览器同意 Tailscale Funnel。</span></div>
          ${s.funnelError ? `<div class="ob-alert danger">${ICON.warn}<span>${esc(s.funnelError)}</span></div>` : ''}
          <div class="ob-actions left"><button class="btn primary" type="button" data-ob="funnel-enable" ${s.busy ? 'disabled' : ''}>${s.busy ? '正在开启 Funnel，请稍候…' : '一键开启 Funnel 并生成二维码'}</button><button class="btn ghost" type="button" data-ob="retry-phone" ${s.busy ? 'disabled' : ''}>${ICON.refresh}重新检测</button></div>`
        : `<div class="ob-alert warn">${ICON.warn}<span>需要先在这台电脑安装并登录 Tailscale，完成后回到这里点“重新检测”。手机端不需要安装 Tailscale。</span></div>
          <ol class="ob-instruction"><li>在电脑安装并登录 Tailscale（Windows 可用下面的命令）。</li><li>确认 Tailscale 显示已连接，再回到芙芙点“重新检测”。</li><li>检测到在线后，点“一键开启 Funnel”，即可得到 HTTPS 地址与二维码。</li></ol>
          <div class="ob-code"><code>winget install --id Tailscale.Tailscale -e</code><button class="icon-btn" type="button" data-ob="copy-winget" title="复制安装命令">${ICON.copy}</button></div>
          <div class="ob-actions left"><button class="btn primary" type="button" data-ob="retry-phone" ${s.busy ? 'disabled' : ''}>${s.busy ? '正在重新检测…' : '已登录，重新检测'}</button><a class="btn ghost" href="https://tailscale.com/download" target="_blank" rel="noopener">打开 Tailscale 下载页</a></div>`}
        ${s.funnelMessage && !url ? `<div class="ob-note">${esc(s.funnelMessage)}</div>` : ''}
      </div>
      ${url ? `<div class="ob-qr"><div class="ob-qr-frame">${qr}</div><strong>手机扫码打开</strong><span>或复制左侧链接</span></div>` : `<div class="ob-phone-side"><span>${ICON.phone}</span><strong>Android 可选</strong><p>也可以稍后从官方 Releases 下载通用 APK；首次打开请填写上面这台电脑的 HTTPS 地址。手机网页与 APK 都不会预置维护者的私人地址。</p></div>`}
    </div>
    ${s.error ? errHtml() : ''}
    <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back" ${s.busy ? 'disabled' : ''}>${ICON.back}上一步</button><span class="spacer"></span><button class="btn ghost" type="button" data-ob="next">暂不开放手机访问，继续</button><button class="btn primary" type="button" data-ob="next">${url ? '入口已就绪，下一步' : '稍后配置，下一步'} ${ICON.arrow}</button></div>`;
}

function finishHtml() {
  const ov = hooks.getOverview();
  const pending = !!ov?.onboarding?.defaultAdminPending;
  const models = hooks.getModels() || [];
  const configured = models.find((m) => m.enabled && m.isDefault) || models.find((m) => m.enabled);
  const modelOk = !!configured && !isPlaceholderConfiguration();
  const url = activePublicUrl();
  return `<div class="ob-hero compact center"><span class="ob-finish-mark">${ICON.check}</span><span class="ob-kicker">SETUP SUMMARY</span><h2 id="obTitle">芙芙已经准备好了，这是你的配置清单</h2><p class="ob-lead">需要调整时随时可在控制台继续；向导不会锁定任何功能。</p></div>
    <div class="ob-summary">
      <div class="ob-summary-row ${pending ? 'warn' : 'ok'}"><span>${pending ? ICON.warn : ICON.check}</span><div><strong>管理员安全</strong><p>${pending ? '仍在使用公开的初始密码，请回上一步修改，或至少立即改密。' : '管理员初始密码已更新。'}</p></div>${pending ? '<button class="ob-link" type="button" data-ob="goto" data-step="1">去设置</button>' : ''}</div>
      <div class="ob-summary-row ${modelOk ? 'ok' : 'warn'}"><span>${modelOk ? ICON.check : ICON.warn}</span><div><strong>模型连接</strong><p>${modelOk ? `已配置：${esc(configured.name)} · ${esc(configured.model)}${s.testResult?.ok ? ' · 本次测试通过' : ''}` : '仍是占位配置或没有启用的模型，手机现在无法正常聊天。'}</p></div>${modelOk ? '' : '<button class="ob-link" type="button" data-ob="goto" data-step="2">去配置</button>'}</div>
      <div class="ob-summary-row ${url ? 'ok' : 'warn'}"><span>${url ? ICON.check : ICON.warn}</span><div><strong>手机访问</strong><p>${url ? `HTTPS 入口：${esc(url)}` : '尚未开启公网入口；目前仅这台电脑可以打开控制台，可稍后再开启 Funnel。'}</p></div>${url ? '' : '<button class="ob-link" type="button" data-ob="goto" data-step="3">去开启</button>'}</div>
    </div>
    <div class="ob-private"><span>${ICON.shield}</span><div><strong>接下来</strong><p>进入控制台后，可在“账户与设备”生成一次性本机邀请码给可信的手机用户；在“模型”里管理更多模型；在“设置与连接”查看公网入口或导出记录。Windows 安装包不包含模型权重，且桌面程序本版需要手动升级。</p></div></div>
    ${errHtml()}
    <div class="ob-actions"><button class="btn ghost" type="button" data-ob="back" ${s.busy ? 'disabled' : ''}>${ICON.back}上一步</button><span class="spacer"></span><button class="btn primary" type="button" data-ob="finish" ${s.busy ? 'disabled' : ''}>${s.busy ? '正在保存…' : '完成并进入控制台'} ${ICON.arrow}</button></div>`;
}

function render() {
  if (!root || !s) return;
  const body = [welcomeHtml, securityHtml, modelHtml, phoneHtml, finishHtml][s.step]();
  root.innerHTML = `<div class="ob-backdrop">
    <section class="ob-panel" role="dialog" aria-modal="true" aria-labelledby="obTitle">
      <header class="ob-top">
        <div class="ob-brand"><span class="ob-brand-mark">✦</span><div><strong>芙芙 · 首次配置向导</strong><small>FUFU ONBOARDING</small></div></div>
        <button type="button" class="btn ghost small" data-ob="skip" ${s.busy ? 'disabled' : ''}>稍后配置</button>
      </header>
      ${stepperHtml()}
      <div class="ob-content">${body}</div>
      <footer class="ob-foot"><span>${ICON.shield} 仅在本机控制台显示 · 管理密钥只保存在此窗口会话</span><span>${s.step + 1} / ${STEPS.length}</span></footer>
    </section>
  </div>`;
  // 高对比度二维码保证可扫描，其余界面跟随控制台水蓝主题。
  const qrSvg = root.querySelector('.ob-qr-frame svg'); if (qrSvg) qrSvg.setAttribute('style', 'width:168px;height:168px;display:block');
}

function error(message) {
  s.error = message;
  const slot = root?.querySelector('[data-ob-error-slot]');
  if (slot) { slot.hidden = false; const text = slot.querySelector('span'); if (text) text.textContent = message; }
  else render();
}

async function discover(force = false) {
  if (s.discovery !== null && !force) return;
  s.discovery = null; s.discoveryFailed = false; render();
  try {
    const res = await hooks.api('/api/admin/onboarding/discover-local-models');
    s.discovery = Array.isArray(res.candidates) ? res.candidates : [];
    const first = s.discovery.find((c) => c.reachable && c.models.length);
    if (first && s.draft && !s.draft.model && !s.savedModelId) {
      const preset = PRESETS[first.id] || null;
      if (preset) { choosePreset(first.id); s.draft.model = first.models[0]; }
    }
  } catch { s.discovery = []; s.discoveryFailed = true; }
  render();
}

async function go(step) {
  s.step = Math.max(0, Math.min(STEPS.length - 1, step)); s.error = ''; s.funnelError = ''; s.funnelMessage = '';
  if (s.step === 2) {
    if (!s.draft) choosePreset('ollama');
    if (s.discovery === null) await discover(); else render();
    return;
  }
  render();
}

async function submitSecurity(form) {
  if (s.busy) return;
  const f = new FormData(form); const password = String(f.get('newPassword') || ''); const confirm = String(f.get('confirmPassword') || '');
  if (password.length < 10) return error('新密码至少需要 10 个字符。');
  if (password === 'admin123456') return error('不能继续使用公开的初始密码。');
  if (password !== confirm) return error('两次输入的新密码不一致。');
  const account = currentAccount(); if (!account) return error('找不到默认管理员账户，请刷新后重试。');
  s.busy = true; s.error = ''; render();
  try {
    await hooks.api(`/api/admin/accounts/${encodeURIComponent(account.id)}`, { method: 'PUT', body: { password } });
    await hooks.refreshData({ silent: true });
    s.busy = false; s.securityDone = true; hooks.toast('管理员密码已更新，旧登录会话已撤销');
    await go(2);
  } catch (err) { s.busy = false; error(err?.message || '更新管理员密码失败'); }
}

async function submitOwner(form) {
  if (s.busy) return;
  const f = new FormData(form); const username = String(f.get('username') || '').trim(); const password = String(f.get('password') || ''); const confirm = String(f.get('passwordConfirm') || '');
  if (!username) return error('请输入管理员用户名。');
  if (password.length < 12) return error('管理员密码至少需要 12 个字符。');
  if (password !== confirm) return error('两次输入的管理员密码不一致。');
  if (password.toLowerCase() === 'admin123456' || password.toLowerCase().includes(username.toLowerCase())) return error('管理员密码不能包含用户名或使用公开初始密码。');
  s.busy = true; s.error = ''; render();
  try {
    await hooks.api('/api/setup/owner', { method: 'POST', body: { username, password, passwordConfirm: confirm } });
    await hooks.refreshData({ silent: true });
    s.busy = false; s.securityDone = true; hooks.toast('主机管理员已创建；无需接入模型即可继续下一步');
    await go(2);
  } catch (err) { s.busy = false; error(err?.message || '创建管理员失败，请检查用户名和密码要求'); }
}

async function submitModel(form) {
  if (s.busy || s.testing) return;
  const f = new FormData(form);
  const draft = {
    existingId: s.draft?.existingId || null,
    name: String(f.get('name') || '').trim(), kind: String(f.get('kind') || 'local') === 'thirdparty' ? 'thirdparty' : 'local',
    baseUrl: String(f.get('baseUrl') || '').trim(), model: String(f.get('model') || '').trim(), apiKey: String(f.get('apiKey') || '').trim(),
    contextWindow: Number(f.get('contextWindow')), maxTokens: Number(f.get('maxTokens'))
  };
  s.draft = draft;
  if (!draft.name || !draft.baseUrl || !draft.model) return error('请填写显示名称、API 地址与真实的上游模型 ID。');
  if (!Number.isInteger(draft.contextWindow) || draft.contextWindow < 512) return error('上下文窗口必须是不小于 512 的整数。');
  if (!Number.isInteger(draft.maxTokens) || draft.maxTokens < 1 || draft.maxTokens > draft.contextWindow) return error('单次最大输出必须大于 0，且不能超过上下文窗口。');
  const payload = {
    name: draft.name, kind: draft.kind, baseUrl: draft.baseUrl, model: draft.model, contextWindow: draft.contextWindow, maxTokens: Math.min(draft.maxTokens, 1_000_000),
    temperature: 0.7, topP: 0.8, enabled: true, isDefault: true, reasoning: true, autoCompress: true, compressThreshold: 0.65, compressRecentTokens: 12288, summaryMaxTokens: 2048
  };
  if (draft.apiKey) payload.apiKey = draft.apiKey;
  s.busy = true; s.error = ''; s.testResult = null; render();
  let saved;
  try {
    const res = draft.existingId ? await hooks.api(`/api/admin/models/${encodeURIComponent(draft.existingId)}`, { method: 'PUT', body: payload }) : await hooks.api('/api/admin/models', { method: 'POST', body: payload });
    saved = res?.model; if (!saved?.id) throw new Error('模型保存响应异常');
    s.savedModelId = saved.id; s.draft.existingId = saved.id; s.draft.apiKey = '';
    await hooks.refreshData({ silent: true });
  } catch (err) { s.busy = false; return error(err?.message || '保存模型配置失败'); }
  s.busy = false; await testSaved();
}

async function testSaved() {
  if (s.testing || !s.savedModelId) return;
  s.testing = true; s.error = ''; s.testResult = null; render();
  try {
    const res = await hooks.api(`/api/admin/models/${encodeURIComponent(s.savedModelId)}/test`, { method: 'POST' });
    s.testResult = res?.result || { ok: false, message: '没有收到测试结果' };
  } catch (err) { s.testResult = { ok: false, message: err?.message || '测试模型连接失败' }; }
  s.testing = false; render();
  if (s.testResult?.ok) hooks.toast?.('模型连接测试通过，配置已保存到本机');
}

async function enableFunnel() {
  if (s.busy) return;
  if (!window.confirm('高风险提示：Funnel 会把芙芙登录入口开放给整个互联网。\n\n请确保管理员使用独立强密码，不要分享邀请码给不信任的人。\n\n确认开启 Tailscale Funnel 吗？')) return;
  s.busy = true; s.funnelError = ''; s.funnelMessage = ''; s.error = ''; render();
  try {
    const res = await hooks.api('/api/admin/funnel', { method: 'POST', body: { action: 'enable', acknowledgePublicRisk: true } });
    s.funnelMessage = res?.message || 'Funnel 操作完成';
    await hooks.refreshData({ silent: true });
  } catch (err) {
    s.funnelError = err?.message || '开启 Funnel 失败，请确认 Tailscale 已登录且有权限启用。';
    try { await hooks.refreshData({ silent: true }); } catch { /* ignore */ }
  }
  s.busy = false; render();
}

async function refreshPhone() {
  if (s.busy) return;
  s.busy = true; s.error = ''; s.funnelError = ''; render();
  try { await hooks.refreshData({ silent: true }); } catch { /* ignore */ }
  s.busy = false; render();
}

async function onClick(e) {
  const btn = e.target.closest?.('[data-ob]'); if (!btn || btn.disabled) return;
  const action = btn.dataset.ob;
  if (action === 'skip') return finishWizard(true);
  if (action === 'finish') return finishWizard(false);
  if (action === 'next') return go(s.step + 1);
  if (action === 'back') return go(s.step - 1);
  if (action === 'goto') return go(Number(btn.dataset.step));
  if (action === 'preset') { choosePreset(btn.dataset.preset); render(); return; }
  if (action === 'use-found') {
    const candidate = (s.discovery || []).find((c) => c.baseUrl === btn.dataset.url);
    s.activePreset = candidate?.id && PRESETS[candidate.id] ? candidate.id : 'thirdparty';
    s.draft = { existingId: isPlaceholderConfiguration() ? (hooks.getModels()[0]?.id || null) : null, name: `${btn.dataset.name} · ${btn.dataset.model}`.slice(0, 60), kind: btn.dataset.kind === 'thirdparty' ? 'thirdparty' : 'local', baseUrl: btn.dataset.url, model: btn.dataset.model, apiKey: '', contextWindow: '32768', maxTokens: '8192' };
    s.error = ''; s.testResult = null; s.savedModelId = null; render(); return;
  }
  if (action === 'edit-existing') { s.editExisting = true; if (!s.draft) choosePreset('ollama'); render(); return; }
  if (action === 'test-saved') return testSaved();
  if (action === 'retry-discover') return discover(true);
  if (action === 'funnel-enable') return enableFunnel();
  if (action === 'retry-phone') return refreshPhone();
  if (action === 'copy-url') { await hooks.copyText(btn.dataset.url || activePublicUrl()); hooks.toast('手机访问地址已复制'); return; }
  if (action === 'copy-winget') { await hooks.copyText('winget install --id Tailscale.Tailscale -e'); hooks.toast('安装命令已复制'); return; }
}

function onInput(e) {
  const field = e.target?.dataset?.obField;
  if (!field || !s?.draft) return;
  s.draft[field] = e.target.value;
  if (field === 'kind') render();
}

async function onSubmit(e) {
  if (e.target.id === 'obSecurityForm') { e.preventDefault(); await submitSecurity(e.target); }
  else if (e.target.id === 'obOwnerForm') { e.preventDefault(); await submitOwner(e.target); }
  else if (e.target.id === 'obModelForm') { e.preventDefault(); await submitModel(e.target); }
}

function close() {
  if (root) root.remove();
  root = null; s = null;
  document.removeEventListener('keydown', onKeydown);
}

function onKeydown(e) {
  if (e.key === 'Escape' && root && !s?.busy) { e.preventDefault(); finishWizard(true); }
}

export function createOnboarding(options) {
  hooks = options;
  return {
    isOpen: () => !!root,
    auto() {
      const ov = hooks.getOverview();
      if (!ov || !ov.onboarding || ov.onboarding.completed || root) return;
      this.open();
    },
    open() {
      close(); s = freshState();
      root = document.createElement('div'); root.id = 'onboardingRoot';
      root.addEventListener('click', onClick); root.addEventListener('input', onInput); root.addEventListener('change', onInput); root.addEventListener('submit', onSubmit);
      document.body.appendChild(root); document.addEventListener('keydown', onKeydown); render();
    }
  };
}
