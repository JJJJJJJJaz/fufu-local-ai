import { renderMarkdown, escapeHtml } from './markdown.js';
import { mountFirstRunNotice } from '/notice.js';
import qrcode from '/vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const LS = {
  token: 'jinshan.token.v1',
  account: 'jinshan.account.v1',
  device: 'jinshan.device.v1',
  cache: 'jinshan.cache.v1',
  hidden: 'jinshan.hidden.v1',
  settings: 'jinshan.settings.v1'
};
const VERSION = '0.12.10';

const state = {
  thinkingDeep: false,
  token: localStorage.getItem(LS.token) || '',
  account: readJSON(localStorage.getItem(LS.account), null),
  device: readJSON(localStorage.getItem(LS.device), null),
  settings: { theme: 'auto', ...(readJSON(localStorage.getItem(LS.settings), {}) || {}) },
  server: { name: '芙芙主机', version: VERSION },
  models: [],
  defaultModelId: null,
  selectedModelId: null,
  conversations: [],
  activeId: null,
  hiddenIds: new Set(readJSON(localStorage.getItem(LS.hidden), []) || []),
  isStreaming: false,
  abortCtrl: null,
  streamingConvId: null,
  activeSheet: null,
  health: 'connecting',
  authMode: 'login',
  authBusy: false,
  invitations: [],
  lastInvitation: null,
  inviteLoading: false,
  managedAccounts: [],
  managedAccountsLoading: false,
  assistants: [],
  activeAssistantId: null,
  historyQuery: '',
  historyArchived: false,
  totpEnabled: false,
  totpPending: null,
  totpRecoveryCodes: [],
  authTotpNeeded: false,
  nearBottom: true,
  booted: false
};

const els = {};
for (const id of [
  'bootScreen', 'authView', 'authTitle', 'authLead', 'authTabLogin', 'authTabRegister', 'authForm', 'authUsername', 'authPassword', 'authTotpFields', 'authTotpCode', 'authPasswordConfirm', 'authInvite', 'authRegisterFields', 'authDeviceName', 'authError', 'authSubmit',
  'offlineView', 'offlineRetry', 'offlineUnpair',
  'appShell', 'serverName', 'statusPill', 'statusText', 'menuBtn', 'newBtn', 'chat', 'welcome', 'greeting', 'welcomeLead', 'assistantDeck', 'assistantChip', 'jumpLatest', 'suggestions', 'messages',
  'statsStrip', 'statCtx', 'statCache', 'statTotal', 'modelChip', 'modelChipName', 'privacyNote', 'privacyText', 'composerForm', 'input', 'sendBtn',
  'drawerOverlay', 'drawer', 'drawerClose', 'drawerNewBtn', 'historySearch', 'historyArchiveToggle', 'historyList', 'drawerAvatar', 'drawerUsername', 'drawerAccountMeta', 'drawerInviteBtn', 'manageAccountsBtn',
  'sheetOverlay', 'statsSheet', 'modelSheet', 'modelList', 'settingsSheet', 'themePicker', 'inviteSheet', 'inviteTtl', 'inviteCreateBtn', 'inviteLatest', 'inviteList', 'accountsSheet', 'accountsList',
  'ctxRing', 'ctxPercent', 'ctxUsed', 'ctxLimit', 'ctxBarFill', 'ctxHint', 'sTotal', 'sPrompt', 'sCompletion', 'sCache', 'sCacheNote', 'sTtft', 'sSpeed', 'statsSource',
  'settingsAccount', 'settingsRole', 'settingsDevice', 'settingsServer', 'settingsModels', 'settingsStatus', 'refreshModelsBtn', 'clearCacheBtn', 'unpairBtn', 'settingsVersion',
  'changePasswordBtn', 'passwordForm', 'currentPassword', 'newPassword', 'confirmPassword', 'passwordError', 'savePasswordBtn', 'cancelPasswordBtn',
  'totpPanel', 'totpStatus', 'totpHint', 'totpSetupBtn', 'totpSetupForm', 'totpSetupPassword', 'totpSetupError', 'totpBeginBtn', 'totpEnroll', 'totpQr', 'totpSecret', 'totpCopySecret', 'totpRecoveryCodes', 'totpEnrollForm', 'totpEnrollCode', 'totpEnrollError', 'totpConfirmBtn', 'totpCancelBtn', 'totpEnabledActions', 'totpManageBtn', 'totpManageForm', 'totpManagePassword', 'totpManageCode', 'totpManageError', 'totpRotateBtn', 'totpDisableBtn', 'totpRotatedCodes', 'totpRotatedList', 'totpDismissCodes',
  'toast', 'toastText', 'toastAction', 'aboutBtn', 'aboutSheet', 'aboutVersion', 'aboutVersionDetail', 'memoryStats'
]) els[id] = $(id);

const ICON = {
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/></svg>',
  retry: '<svg viewBox="0 0 24 24"><path d="M4 11a8 8 0 0 1 14-4.5L20 8M20 4v4h-4M20 13a8 8 0 0 1-14 4.5L4 16m0 4v-4h4"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  alert: '<svg viewBox="0 0 24 24"><path d="M12 8v5m0 3.3v.2M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>',
  chevron: '<svg class="reasoning-caret" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
  mountain: '<svg viewBox="0 0 48 48"><circle cx="29" cy="16" r="7.5"/><path d="M5 38 18 20l8 11 6-7 11 14Z"/></svg>',
  local: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="11" rx="2"/><path d="M8 20h8m-4-4v4"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .7-7.9A6 6 0 0 0 6.2 9.4 4.4 4.4 0 0 0 7 18Z"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="m9 3 6 6m-3-1 4-4 1 1-3 5 4 5-6-1-5 8 2-8-4-4 5-3Z"/></svg>',
  rename: '<svg viewBox="0 0 24 24"><path d="m4 20 4-1 10-10-3-4L5 16l-1 4Zm10-15 3 4"/></svg>',
  archive: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v10h14V9M9 13h6"/></svg>',
  restore: '<svg viewBox="0 0 24 24"><path d="M4 11a8 8 0 1 1 2 6M4 5v6h6"/></svg>'
};
const DEFAULT_WELCOME_LEAD = els.welcomeLead?.textContent || '';
const DEFAULT_GREETING = els.greeting?.innerHTML || '';
const DEFAULT_SUGGESTIONS = els.suggestions?.innerHTML || '';
let assistantsLoading = false;
async function ensureAssistants() {
  if (assistantsLoading || state.assistants.length || !state.token) return;
  assistantsLoading = true;
  try { const res = await api('/api/assistants'); state.assistants = Array.isArray(res?.assistants) ? res.assistants : []; }
  catch { state.assistants = []; }
  finally { assistantsLoading = false; }
  if (state.assistants.length && state.booted) { renderChrome(); renderHistory(); }
}

function readJSON(raw, fallback) {
  try { const v = JSON.parse(raw); return v ?? fallback; } catch { return fallback; }
}

// ============================ 主题 ============================
const darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
function resolvedTheme() {
  const choice = state.settings.theme || 'auto';
  return choice === 'auto' ? (darkMedia.matches ? 'dark' : 'light') : choice;
}
function applyTheme() {
  const theme = resolvedTheme();
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#08111f' : '#edf5fd');
  renderThemePicker();
}
function renderThemePicker() {
  if (!els.themePicker) return;
  for (const btn of els.themePicker.querySelectorAll('button')) btn.classList.toggle('active', btn.dataset.themeChoice === (state.settings.theme || 'auto'));
}
darkMedia.addEventListener('change', () => { if ((state.settings.theme || 'auto') === 'auto') applyTheme(); });

function saveSettings() { localStorage.setItem(LS.settings, JSON.stringify(state.settings)); }
function setTheme(choice) {
  state.settings.theme = choice;
  saveSettings();
  applyTheme();
}

// ============================ TOTP 两步验证 UI（秘密/恢复码只保存在内存，不写 localStorage） ============================
function renderTotpCodeList(el, codes) {
  if (!el) return;
  el.replaceChildren(...codes.map((code) => { const li = document.createElement('li'); li.textContent = code; return li; }));
}
function renderTotpPanel() {
  if (!els.totpEnabledActions) return;
  const enabled = !!state.totpEnabled;
  els.totpStatus.textContent = enabled ? '两步验证（TOTP）已启用' : '两步验证（TOTP）未启用';
  els.totpHint.textContent = enabled ? '新设备登录需要密码 + 验证器动态码或一次性恢复码；当前已登录设备保持登录。' : '启用后，新设备登录除了密码还需验证器动态码或恢复码。';
  els.totpSetupBtn.hidden = enabled || !!state.totpPending;
  els.totpSetupForm.hidden = enabled || !!state.totpPending || els.totpSetupForm.hidden;
  els.totpEnroll.hidden = enabled || !state.totpPending;
  els.totpEnabledActions.hidden = !enabled;
  if (state.totpPending) {
    els.totpSecret.textContent = state.totpPending.secret;
    if (!state.totpPending.qrReady) {
      try {
        const qr = qrcode(0, 'M'); qr.addData(state.totpPending.otpauthUri); qr.make();
        els.totpQr.src = qr.createDataURL(4, 2); els.totpQr.hidden = false;
      } catch { els.totpQr.hidden = true; }
      state.totpPending.qrReady = true;
    }
    renderTotpCodeList(els.totpRecoveryCodes, state.totpRecoveryCodes);
  }
  const showRotated = enabled && state.totpRecoveryCodes.length > 0;
  els.totpRotatedCodes.hidden = !showRotated;
  if (showRotated) renderTotpCodeList(els.totpRotatedList, state.totpRecoveryCodes);
  if (!showRotated) els.totpRotatedList.replaceChildren();
}
function closeTotpPanels() {
  els.totpSetupForm.hidden = true; els.totpSetupPassword.value = ''; els.totpSetupError.hidden = true;
  els.totpManageForm.hidden = true; els.totpManagePassword.value = ''; els.totpManageCode.value = ''; els.totpManageError.hidden = true;
  renderTotpPanel();
}

// ============================ 基础工具 ============================
const nf = new Intl.NumberFormat('zh-CN');
function fmtNum(n) { return n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : nf.format(Number(n)); }
function fmtCompact(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 10_000) return (n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return fmtNum(n);
}
function fmtContextLimit(n) { return n >= 1000 ? n.toLocaleString('en-US') : String(n); }
function fmtDuration(ms) { return ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : Math.round(ms) + ' ms'; }
function fmtAgo(ts) {
  if (!ts) return '刚刚';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 172_800_000) return '昨天';
  const d = new Date(ts);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
function deriveTitle(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const chars = [...clean];
  return chars.length > 24 ? chars.slice(0, 24).join('') + '…' : (clean || '新对话');
}
function greetText() {
  const h = new Date().getHours();
  if (h >= 5 && h < 11) return '早上好';
  if (h >= 11 && h < 13) return '中午好';
  if (h >= 13 && h < 18) return '下午好';
  return '晚上好';
}
function activeModel() {
  return state.models.find((m) => m.id === state.selectedModelId) || state.models.find((m) => m.id === state.defaultModelId) || state.models[0] || null;
}
function modelName(id) { return state.models.find((m) => m.id === id)?.name || '模型'; }
function getActive() { return state.conversations.find((c) => c.id === state.activeId) || null; }
function defaultModelId() { return state.models.find((m) => m.isDefault)?.id || state.defaultModelId || state.models[0]?.id || null; }

// ============================ 本地缓存 ============================
function saveCache() {
  try {
    localStorage.setItem(LS.cache, JSON.stringify({ savedAt: Date.now(), accountId: state.account?.id || '', activeId: state.activeId, conversations: state.conversations.slice(0, 40) }));
  } catch { /* 存储已满时不影响在线使用 */ }
}
function saveHidden() { try { localStorage.setItem(LS.hidden, JSON.stringify([...state.hiddenIds])); } catch { /* ignore */ } }
function loadCache() {
  const data = readJSON(localStorage.getItem(LS.cache), null);
  if (!data || !Array.isArray(data.conversations) || !state.account || data.accountId !== state.account.id) return;
  state.conversations = data.conversations.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.messages)).map((c) => ({
    ...c,
    messages: c.messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).map((m) => {
      if (m.pending) return (m.content || m.reasoning) ? { ...m, pending: false, aborted: true, finishReason: 'aborted' } : null;
      return m;
    }).filter(Boolean)
  })).filter((c) => !state.hiddenIds.has(c.id));
  state.activeId = data.activeId && state.conversations.some((c) => c.id === data.activeId) ? data.activeId : null;
}
function clearAuthAndCache(clearHidden = true) {
  if (state.abortCtrl) { try { state.abortCtrl.abort(); } catch { /* ignore */ } }
  state.token = '';
  state.account = null;
  state.device = null;
  state.models = [];
  state.defaultModelId = null;
  state.selectedModelId = null;
  state.conversations = [];
  state.activeId = null;
  state.activeAssistantId = null;
  state.isStreaming = false;
  state.abortCtrl = null;
  state.invitations = [];
  for (const k of [LS.token, LS.account, LS.device, LS.cache]) localStorage.removeItem(k);
  if (clearHidden) { state.hiddenIds.clear(); localStorage.removeItem(LS.hidden); }
}

// ============================ 网络封装 ============================
async function api(pathname, { method = 'GET', body, signal } = {}) {
  const headers = {};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const opts = { method, headers, signal };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(pathname, opts);
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    const e = new Error('network'); e.code = 'network'; throw e;
  }
  let text = '';
  try { text = await res.text(); } catch { /* ignore */ }
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  if (!res.ok) {
    const e = new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
    e.status = res.status;
    e.code = data?.error?.type || 'http_error';
    throw e;
  }
  return data;
}

// ============================ 屏幕切换 ============================
function formatInviteDisplay(raw) {
  const clean = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  return clean.replace(/(.{4})(?=.)/g, '$1-');
}
function renderAuthMode() {
  const register = state.authMode === 'register';
  const setup = state.authMode === 'setup';
  els.authView.classList.toggle('setup-mode', setup);
  els.authTabLogin.classList.toggle('active', !register);
  els.authTabRegister.classList.toggle('active', register);
  els.authTabLogin.setAttribute('aria-selected', String(!register));
  els.authTabRegister.setAttribute('aria-selected', String(register));
  els.authRegisterFields.hidden = !(register || setup);
  const inviteLabel = document.getElementById('authInviteLabel');
  if (inviteLabel) inviteLabel.hidden = setup;
  els.authInvite.hidden = setup;
  const deviceLabel = document.getElementById('authDeviceNameLabel'); if (deviceLabel) deviceLabel.hidden = setup; els.authDeviceName.hidden = setup;
  const authTabs = els.authView.querySelector('.auth-tabs'); if (authTabs) authTabs.hidden = setup;
  els.authTotpFields.hidden = register || !state.authTotpNeeded;
  els.authTitle.textContent = setup ? '创建主机管理员' : (register ? '用邀请码注册' : '登录芙芙');
  els.authLead.textContent = setup
    ? (state.setupCanCreate ? '这台主机是全新实例。请先创建唯一的管理员账户；主机不会预置公开默认用户名或密码。完成后用此账户登录配置模型与服务。' : '主机尚未初始化。请在你的主机电脑本机打开此页面创建管理员；Docker/Linux 无头主机请在终端执行 bootstrap-url 获取一次性初始化链接。手机端不能抢先创建管理员。')
    : (register
    ? '填写用户名、密码和本机管理员提供的邀请码。注册成功后会登录并绑定这台设备，之后可以同步该账户的全部聊天记录。'
    : '登录账户后，会自动绑定这台设备，并同步该账户在电脑上的全部聊天记录。');
  els.authPassword.setAttribute('autocomplete', register ? 'new-password' : 'current-password');
  els.authPassword.placeholder = register ? '设置登录密码（至少 8 位）' : '输入登录密码';
  els.authSubmit.textContent = setup ? '创建主机管理员' : (register ? '注册并登录' : '登录并同步记录');
  els.authSubmit.disabled = setup && !state.setupCanCreate;
  els.authError.hidden = true;
  els.authError.textContent = '';
}
function showAuthView(message = '', mode = '') {
  closeDrawer(); closeSheet(); hideToast();
  els.bootScreen.hidden = true;
  els.appShell.hidden = true;
  els.offlineView.hidden = true;
  els.authView.hidden = false;
  if (mode === 'login' || mode === 'register' || mode === 'setup') state.authMode = mode;
  els.authUsername.value = state.account?.username || localStorage.getItem('jinshan.lastUsername') || '';
  els.authPassword.value = '';
  state.authTotpNeeded = false;
  els.authTotpCode.value = '';
  els.authPasswordConfirm.value = '';
  els.authDeviceName.value = localStorage.getItem('jinshan.deviceName') || defaultDeviceName();
  els.authSubmit.disabled = state.authMode === 'setup' && !state.setupCanCreate;
  renderAuthMode();
  if (message) { els.authError.hidden = false; els.authError.textContent = message; }
}
function showOffline() {
  closeDrawer(); closeSheet(); hideToast();
  els.bootScreen.hidden = true;
  els.authView.hidden = true;
  els.appShell.hidden = true;
  els.offlineView.hidden = false;
}
function showApp() {
  els.bootScreen.hidden = true;
  els.authView.hidden = true;
  els.offlineView.hidden = true;
  els.appShell.hidden = false;
}
function defaultDeviceName() {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return '我的 iPhone';
  if (/Android/i.test(ua)) return '我的安卓手机';
  return '我的手机';
}

// ============================ 连接状态 ============================
function setConnection(kind, text) {
  els.statusPill.dataset.state = kind;
  els.statusText.textContent = text;
  if (els.settingsStatus) els.settingsStatus.textContent = text;
  els.modelChip.dataset.state = kind === 'ready' ? 'ready' : 'warn';
}
function applyMe(me) {
  if (me.account) {
    state.account = me.account;
    localStorage.setItem(LS.account, JSON.stringify(state.account));
  }
  state.device = me.device;
  state.server = me.server || state.server;
  state.models = Array.isArray(me.models) ? me.models : [];
  state.defaultModelId = me.defaultModelId || defaultModelId();
  state.totpEnabled = !!me.capabilities?.totpEnabled;
  if (Array.isArray(me.assistants)) state.assistants = me.assistants;
  localStorage.setItem(LS.device, JSON.stringify(state.device));
  if (!state.models.some((m) => m.id === state.selectedModelId)) {
    const active = getActive();
    state.selectedModelId = (active && state.models.some((m) => m.id === active.modelId) && active.modelId) || state.defaultModelId || state.models[0]?.id || null;
  }
  renderChrome();
  renderTotpPanel();
}
function updateConnFromModels() {
  if (state.models.length) setConnection('ready', '模型就绪');
  else setConnection('warn', '未启用模型');
}
async function refreshHealth({ manual = false } = {}) {
  if (!state.token) return false;
  try {
    const me = await api('/api/me');
    state.health = 'ready';
    applyMe(me);
    updateConnFromModels();
    if (manual) showToast('已连接电脑，模型列表已刷新');
    return true;
  } catch (err) {
    if (['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) { authLost(); return false; }
    state.health = 'offline';
    setConnection('offline', '电脑离线');
    if (manual) showToast('仍无法连接电脑，请检查电脑端与 Tailscale');
    return false;
  }
}
function authLost() {
  clearAuthAndCache(true);
  if (window.FufuNative && typeof window.FufuNative.getCredentialId === 'function') {
    let credentialId = ''; try { credentialId = String(window.FufuNative.getCredentialId() || ''); } catch { credentialId = ''; }
    if (credentialId) { autoLoginWithNativeTrustedDevice('管理员会话已失效：'); return; }
  }
  showAuthView('登录已失效，请重新登录账户。', 'login');
}

// ============================ 顶栏 / 模型 / 统计渲染 ============================
function selectedAssistant() {
  const conv = getActive();
  const id = conv ? conv.assistantId : state.activeAssistantId;
  return state.assistants.find((a) => a.id === id) || null;
}
function assistantDeckHtml(selectedId) {
  const free = `<button class="preset-card free ${!selectedId ? 'active' : ''}" type="button" data-assistant="" aria-pressed="${!selectedId}"><span class="assistant-emoji">💬</span><span><strong>自由聊天</strong><small>不附加预设，直接开始</small></span></button>`;
  return free + state.assistants.map((a) => `<button class="preset-card accent-${escapeHtml(a.accent || 'aqua')} ${selectedId === a.id ? 'active' : ''}" type="button" data-assistant="${escapeHtml(a.id)}" aria-pressed="${selectedId === a.id}"><span class="assistant-emoji">${escapeHtml(a.emoji)}</span><span><strong>${escapeHtml(a.name)}</strong><small>${escapeHtml(a.tagline)}</small></span></button>`).join('');
}
function renderAssistantDeck(assistant) {
  if (!els.assistantDeck) return;
  els.assistantDeck.hidden = !state.assistants.length;
  els.assistantDeck.innerHTML = state.assistants.length ? assistantDeckHtml(assistant?.id || '') : '';
  if (assistant) {
    els.suggestions.innerHTML = assistant.suggestions.map((text) => `<button class="suggestion assistant-suggestion" type="button" data-prompt="${escapeHtml(text)}"><span class="suggestion-icon">${escapeHtml(assistant.emoji)}</span><span class="suggestion-copy"><strong>${escapeHtml(text)}</strong><small>点击填入输入框，可继续修改</small></span><svg class="suggestion-arrow" viewBox="0 0 24 24"><path d="M5 12h14m-5-5 5 5-5 5"/></svg></button>`).join('');
  } else {
    els.suggestions.innerHTML = DEFAULT_SUGGESTIONS;
  }
  els.suggestions.dataset.assistant = assistant ? assistant.id : '';
}
function renderChrome() {
  if (!state.assistants.length) { ensureAssistants(); }
  els.serverName.textContent = state.server?.name || '芙芙主机';
  els.settingsServer.textContent = state.server?.name || '—';
  if (els.settingsAccount) els.settingsAccount.textContent = state.account?.username || '—';
  if (els.settingsRole) els.settingsRole.textContent = state.account?.isAdmin ? '管理员（可生成邀请码）' : '普通账户';
  els.settingsDevice.textContent = state.device?.name || '—';
  els.settingsModels.textContent = state.models.length ? `${state.models.length} 个` : '未启用';
  els.settingsVersion.textContent = 'v' + (state.server?.version || VERSION);
  const assistant = selectedAssistant();
  els.greeting.innerHTML = assistant ? `${escapeHtml(assistant.emoji)} ${escapeHtml(assistant.name)}<br><em>${escapeHtml(assistant.tagline)}</em>` : '欢迎回来，想从哪里开始？';
  els.welcomeLead.textContent = assistant ? assistant.opening : DEFAULT_WELCOME_LEAD;
  els.input.placeholder = assistant ? `给${assistant.name}发消息…` : '给芙芙发消息…';
  if (els.assistantChip) {
    els.assistantChip.hidden = !assistant || !!getActive();
    els.assistantChip.innerHTML = assistant ? `${escapeHtml(assistant.emoji)} ${escapeHtml(assistant.name)}` : '';
    els.assistantChip.title = '当前助手仅在新对话中生效，点击可重新选择';
  }
  renderAssistantDeck(assistant);
  if (els.drawerUsername) {
    els.drawerUsername.textContent = state.account?.username || '—';
    els.drawerAccountMeta.textContent = `${state.account?.isAdmin ? '管理员' : '普通账户'} · ${state.device?.name || '当前设备'}`;
    els.drawerAvatar.textContent = [...(state.account?.username || '近')][0].toUpperCase();
    els.drawerInviteBtn.hidden = !state.account?.isAdmin;
    if (els.manageAccountsBtn) els.manageAccountsBtn.hidden = !state.account?.isAdmin;
  }
  renderModelChip();
}
function renderModelChip() {
  const model = activeModel();
  if (!model) {
    els.modelChipName.textContent = '电脑端未启用模型';
    els.modelChip.title = '请先在电脑控制台配置并启用模型';
    els.modelChip.dataset.state = 'warn';
    return;
  }
  els.modelChipName.textContent = model.name;
  els.modelChip.title = `${model.name} · 上下文 ${fmtNum(model.contextWindow)} tokens`;
  els.modelChip.dataset.state = 'ready';
  if (els.privacyText) {
    const local = model.kind === 'local';
    els.privacyNote.classList.toggle('third-party', !local);
    els.privacyText.textContent = local ? '仅在本机处理' : '消息将发送至第三方';
    els.privacyNote.title = local ? '本轮由这台电脑上的模型服务处理' : '本轮内容会发送到你所选择的第三方模型 API';
  }
}
function usageMessages(conv) { return (conv?.messages || []).filter((m) => m.role === 'assistant' && m.usage); }
function computeStats(conv) {
  const model = activeModel();
  const limit = Number(model?.contextWindow) || 0;
  const withUsage = usageMessages(conv);
  let total = 0, prompt = 0, completion = 0, cached = 0, estimatedAny = false;
  for (const m of withUsage) {
    const u = m.usage;
    total += Number(u.totalTokens) || 0;
    prompt += Number(u.promptTokens) || 0;
    completion += Number(u.completionTokens) || 0;
    cached += Number(u.cachedTokens) || 0;
    if (u.estimated) estimatedAny = true;
  }
  const last = withUsage.length ? withUsage[withUsage.length - 1] : null;
  const lu = last?.usage || null;
  const ctxUsed = lu ? (Number(lu.totalTokens) || ((Number(lu.promptTokens) || 0) + (Number(lu.completionTokens) || 0))) : 0;
  const pct = limit > 0 ? Math.min(100, (ctxUsed / limit) * 100) : 0;
  const cachePct = lu && lu.cachedTokens !== null && lu.cachedTokens !== undefined && lu.promptTokens ? (Number(lu.cachedTokens) / Number(lu.promptTokens)) * 100 : null;
  let speed = null;
  if (last && lu?.completionTokens && last.elapsedMs > 0) {
    const genMs = last.elapsedMs - (last.ttftMs || 0);
    if (genMs > 50) speed = Number(lu.completionTokens) / (genMs / 1000);
    else speed = Number(lu.completionTokens) / (last.elapsedMs / 1000);
  }
  return { limit, total, prompt, completion, cached, estimatedAny, last, ctxUsed, pct, cachePct, speed };
}
function renderStats() {
  const conv = getActive();
  const hasMessages = !!conv && Array.isArray(conv.messages) && conv.messages.length > 0 && !conv._loading;
  els.statsStrip.hidden = !hasMessages;
  if (hasMessages) {
    const s = computeStats(conv);
    els.statCtx.textContent = s.limit ? `${fmtCompact(s.ctxUsed)} / ${fmtCompact(s.limit)}` : fmtCompact(s.ctxUsed);
    els.statCache.textContent = s.cachePct === null ? '—' : `${s.cachePct.toFixed(1)}%`;
    els.statTotal.textContent = `${s.estimatedAny ? '≈' : ''}${fmtCompact(s.total)}`;
  }
  if (state.activeSheet === 'stats') renderStatsSheet();
}
function renderStatsSheet() {
  const conv = getActive();
  const s = computeStats(conv);
  els.ctxRing.style.setProperty('--pct', `${s.pct.toFixed(1)}%`);
  els.ctxPercent.textContent = `${s.pct.toFixed(s.pct > 0 && s.pct < 10 ? 1 : 0)}%`;
  els.ctxUsed.textContent = s.last ? fmtNum(s.ctxUsed) : '0';
  els.ctxLimit.textContent = s.limit ? ` / ${fmtContextLimit(s.limit)} tokens` : ' tokens';
  els.ctxBarFill.style.width = `${s.pct.toFixed(1)}%`;
  if (!s.last) els.ctxHint.textContent = '发送第一条消息后开始统计';
  else if (!s.limit) els.ctxHint.textContent = '电脑端未设置模型上下文上限，暂只显示用量';
  else if (s.pct >= 90) els.ctxHint.textContent = '上下文即将用满，建议开启一段新对话';
  else if (s.pct >= 80) els.ctxHint.textContent = '上下文已用超过 80%，可以准备开启新对话';
  else els.ctxHint.textContent = `还剩约 ${fmtNum(Math.max(0, s.limit - s.ctxUsed))} tokens 的上下文空间`;
  els.sTotal.textContent = `${s.estimatedAny ? '≈' : ''}${fmtNum(s.total)}`;
  els.sPrompt.textContent = s.last?.usage?.promptTokens !== null && s.last?.usage?.promptTokens !== undefined ? fmtNum(s.last.usage.promptTokens) : '—';
  els.sCompletion.textContent = s.last?.usage?.completionTokens !== null && s.last?.usage?.completionTokens !== undefined ? fmtNum(s.last.usage.completionTokens) : '—';
  if (s.cachePct !== null) {
    els.sCache.textContent = `${s.cachePct.toFixed(1)}%`;
    els.sCacheNote.textContent = `最近一轮缓存命中 ${fmtNum(s.last.usage.cachedTokens)} / ${fmtNum(s.last.usage.promptTokens)} 输入 tokens`;
  } else {
    els.sCache.textContent = '—';
    els.sCacheNote.textContent = s.last ? '该模型没有返回缓存命中字段' : '最近一轮输入中的缓存 token';
  }
  els.sTtft.textContent = s.last?.ttftMs !== null && s.last?.ttftMs !== undefined ? fmtDuration(s.last.ttftMs) : '—';
  els.sSpeed.textContent = s.speed !== null ? `${s.estimatedAny ? '≈' : ''}${s.speed.toFixed(1)} tok/s` : '—';
  els.statsSource.textContent = !s.last
    ? '发送第一条消息后，这里会显示当前上下文、累计 token、缓存命中、首字延迟和生成速度。'
    : s.estimatedAny
      ? '部分轮次模型服务未返回 usage，带 ≈ 的数字由电脑端按字符数估算，仅供参考；缓存命中无法估算。'
      : '用量来自模型服务返回的 usage 字段：最近一轮输入 + 输出 ≈ 当前上下文；累计值包含每轮重复携带的历史。';
  const mem = conv?.memory;
  const comp = mem?.compression;
  if (mem && ((comp && comp.calls > 0) || mem.compressedCount > 0)) {
    els.memoryStats.hidden = false;
    els.memoryStats.innerHTML = `<div class="memory-stat-head"><span>✦ 自动上下文压缩</span><b>${mem.compressedCount ? `已归档 ${fmtNum(mem.compressedCount)} 条原始消息` : '已启用'}</b></div>
      <div class="memory-stat-grid"><span>当前记忆摘要约 <b>${fmtNum(mem.tokens)}</b> tokens</span>${comp && comp.calls > 0 ? `<span>整理累计消耗 <b>${fmtCompact(comp.totalTokens)}</b> tokens（${comp.calls} 次）</span>` : ''}</div>
      ${mem.summary ? `<details class="memory-stat-details"><summary>查看模型正在使用的记忆摘要</summary><div class="memory-stat-text">${escapeHtml(mem.summary)}</div><div class="memory-actions"><button type="button" data-memory-action="edit">编辑摘要</button> <button type="button" data-memory-action="clear">清除摘要并恢复原文</button></div></details>` : ''}
      <p class="memory-hint">摘要是可能出错的历史背景，不是当前指令；原文始终保留。清除后下次达到阈值会重新整理。</p>`;
    els.memoryStats.querySelector('[data-memory-action="edit"]')?.addEventListener('click', editConversationMemory);
    els.memoryStats.querySelector('[data-memory-action="clear"]')?.addEventListener('click', clearConversationMemory);
  } else {
    els.memoryStats.hidden = true;
    els.memoryStats.innerHTML = '';
  }
}
let memoryEditorInitial = ''; let memoryEditorSaving = false; let memoryEditorConvId = null; let memoryEditorRevision = 0;
function memoryEditorNodes() { return { overlay: document.getElementById('memoryEditorOverlay'), dialog: document.getElementById('memoryEditorDialog'), input: document.getElementById('memoryEditorText'), count: document.getElementById('memoryEditorCount'), dirty: document.getElementById('memoryEditorDirty'), error: document.getElementById('memoryEditorError'), save: document.getElementById('memoryEditorSave'), reset: document.getElementById('memoryEditorReset'), cancel: document.getElementById('memoryEditorCancel'), close: document.getElementById('memoryEditorClose') }; }
function updateMemoryEditor() { const n = memoryEditorNodes(); if (!n.input) return; n.count.textContent = `${n.input.value.length} / 32000`; const dirty = n.input.value !== memoryEditorInitial; n.dirty.hidden = !dirty; n.reset.disabled = memoryEditorSaving || !dirty; n.save.disabled = memoryEditorSaving; n.cancel.disabled = memoryEditorSaving; n.close.disabled = memoryEditorSaving; n.input.readOnly = memoryEditorSaving; n.save.textContent = memoryEditorSaving ? '正在保存…' : '保存摘要'; }
function setMemoryEditorError(message = '') { const n = memoryEditorNodes(); n.error.hidden = !message; n.error.textContent = message; }
function closeMemoryEditor(force = false) { const n = memoryEditorNodes(); if (!n.dialog || n.dialog.hidden || memoryEditorSaving) return false; if (!force && n.input.value !== memoryEditorInitial && !window.confirm('摘要还有未保存的修改，确定放弃吗？')) return false; n.dialog.hidden = true; n.overlay.hidden = true; memoryEditorConvId = null; setMemoryEditorError(''); return true; }
function editConversationMemory() { const conv = getActive(); if (!conv || !conv.id || conv.id.startsWith('local_')) return; if (state.isStreaming) { showToast('正在生成回答，请先停止或等待完成'); return; } const n = memoryEditorNodes(); memoryEditorConvId = conv.id; memoryEditorRevision = Number(conv.memory?.revision || 0); memoryEditorInitial = conv.memory?.summary || ''; n.input.value = memoryEditorInitial; setMemoryEditorError(''); memoryEditorSaving = false; updateMemoryEditor(); n.overlay.hidden = false; n.dialog.hidden = false; n.input.setCustomValidity(''); requestAnimationFrame(() => { try { n.input.focus({ preventScroll: true }); n.input.setSelectionRange(0, 0); n.input.scrollTop = 0; } catch { /* ignore */ } }); }
async function saveMemoryEditor() { if (memoryEditorSaving) return; const n = memoryEditorNodes(); const value = n.input.value; if (value.length > 32000) { setMemoryEditorError('摘要过长，请控制在 32000 字符以内。'); return; } const conv = state.conversations.find((c) => c.id === memoryEditorConvId); if (!conv) { setMemoryEditorError('对话已不在当前列表，无法保存。'); return; } memoryEditorSaving = true; setMemoryEditorError(''); updateMemoryEditor(); try { const res = await api(`/api/conversations/${encodeURIComponent(conv.id)}/memory`, { method: 'POST', body: { summary: value, expectedRevision: memoryEditorRevision } }); conv.memory = res.memory; if (state.activeId === conv.id) renderStats(); saveCache(); memoryEditorSaving = false; memoryEditorInitial = value; closeMemoryEditor(true); showToast(res.memory.summary ? '记忆摘要已更新，下一轮生效' : '摘要已清除，原始消息将在后续上下文恢复使用'); } catch (err) { memoryEditorSaving = false; setMemoryEditorError(err?.code === 'memory_busy' ? '这段对话刚刚开始生成或整理，未保存你的修改；请等待完成后再试。' : (err?.message || '更新摘要失败，修改仍保留在编辑框。')); updateMemoryEditor(); if (['auth_failed', 'auth_required', 'device_auth_required', 'device_auth_failed', 'admin_trusted_device_required'].includes(err?.code)) authLost(); } }
async function clearConversationMemory() {
  const conv = getActive(); if (!conv || !conv.id || conv.id.startsWith('local_')) return;
  if (state.isStreaming) { showToast('正在生成回答，请先停止或等待完成'); return; }
  if (!window.confirm('确定清除当前记忆摘要并恢复全部原始消息作为上下文吗？原始聊天记录不会删除，下一次达到压缩阈值会重新自动整理。')) return;
  try {
    const res = await api(`/api/conversations/${encodeURIComponent(conv.id)}/memory`, { method: 'DELETE', body: { expectedRevision: Number(conv.memory?.revision || 0) } });
    conv.memory = res.memory; renderStats(); saveCache(); showToast('摘要已清除；原始消息保留，下次达到阈值会重建');
  } catch (err) { showToast(err?.message || '清除摘要失败'); }
}

// ============================ 消息渲染 ============================
function lastAssistantIndex(conv) {
  if (!conv?.messages?.length) return -1;
  for (let i = conv.messages.length - 1; i >= 0; i--) if (conv.messages[i].role === 'assistant') return i;
  return -1;
}
function assistantCardBody(msg, index, open = false) {
  const parts = [];
  const live = !!msg.pending;
  if (!live && msg.compressionWarning) parts.push(`<div class="compression-warning">${escapeHtml(msg.compressionWarning)}</div>`);
  if (msg.reasoning) {
    const len = [...msg.reasoning].length;
    const summary = live && !msg.content ? '正在思考…' : (live ? '思考过程' : `已深度思考 · ${len} 字`);
    const thinkingLive = live && !msg.content;
    parts.push(`<details class="reasoning ${thinkingLive ? 'reasoning-live' : ''}" ${(open || thinkingLive) ? 'open' : ''}><summary><span class="reasoning-title">${summary}</span>${ICON.chevron}</summary><div class="reasoning-body">${escapeHtml(msg.reasoning)}</div></details>`);
  }
  if (msg.content) {
    parts.push(`<div class="answer ${live ? 'streaming' : ''}">${renderMarkdown(msg.content)}${live ? '<span class="stream-cursor"></span>' : ''}</div>`);
  } else if (live && !msg.reasoning) {
    if (msg.compressionStage === 'start') parts.push('<div class="answer"><span class="memory-working">正在整理较早的对话记忆…</span></div>');
    else parts.push('<div class="answer"><span class="typing-dots" aria-label="正在思考"><i></i><i></i><i></i></span></div>');
  }
  if (msg.errorMessage && msg.errorCode === 'stream_background') {
    parts.push(`<div class="aborted-note">◌ ${escapeHtml(msg.errorMessage)}</div>`);
  } else if (msg.errorMessage) {
    parts.push(`<div class="error-box ${msg.content || msg.reasoning ? 'partial' : ''}">${ICON.alert}<div><strong>没能完成这次回答</strong><span>${escapeHtml(msg.errorMessage)}</span></div></div>`);
  }
  if (msg.aborted && !msg.pending) parts.push('<div class="aborted-note">■ 已停止生成</div>');
  if (msg.imageProgress && live) parts.push(`<div class="image-progress" role="status"><span class="typing-dots"><i></i><i></i><i></i></span><span>${escapeHtml(msg.imageProgress)}</span></div>`);
  if (Array.isArray(msg.images) && msg.images.length) parts.push(`<div class="generated-images">${msg.images.map((img) => `<button type="button" class="generated-image-open" data-action="open-generated-image" data-src="${escapeHtml(img.url || ('/api/images/' + img.id))}" title="点击查看大图"><img data-fufu-image="${escapeHtml(img.id)}" alt="${escapeHtml(img.prompt || '本机生成的图片')}" loading="lazy"><span>点击放大 · ${escapeHtml(String(img.width || ''))} × ${escapeHtml(String(img.height || ''))}</span></button>`).join('')}</div>`);
  if (msg.imageWarning && !live) parts.push(`<div class="compression-warning">${escapeHtml(msg.imageWarning)}</div>`);
  const conv = getActive();
  const isLastAssistant = conv && index === lastAssistantIndex(conv) && index === conv.messages.length - 1;
  if (!live) {
    const meta = [];
    if (msg.usage) {
      const est = msg.usage.estimated;
      const total = msg.usage.totalTokens ?? ((msg.usage.promptTokens || 0) + (msg.usage.completionTokens || 0));
      meta.push(`<span class="meta-pill ${est ? 'estimated' : ''}" title="${est ? '模型未返回用量，按字符数估算' : '模型服务返回的实际用量'}">${est ? '≈ ' : ''}${fmtNum(total)} tokens${est ? ' · 估算' : ''}</span>`);
    }
    if (msg.elapsedMs !== null && msg.elapsedMs !== undefined) meta.push(`<span class="meta-pill">${(msg.elapsedMs / 1000).toFixed(1)} s</span>`);
    if (msg.content) meta.push(`<button class="msg-action" type="button" data-action="copy">${ICON.copy}复制</button>`);
    if (isLastAssistant && !msg.pending && conv && msg.errorCode !== 'stream_background') {
      const label = msg.errorMessage ? '重试' : '重新生成';
      meta.push(`<button class="msg-action retry" type="button" data-action="retry">${ICON.retry}${label}</button>`);
    }
    if (meta.length) parts.push(`<div class="msg-meta">${meta.join('')}</div>`);
  }
  return parts.join('');
}
function messageHtml(msg, index) {
  if (msg.role === 'user') {
    return `<div class="msg user" data-msg-index="${index}"><div class="bubble-user">${escapeHtml(msg.content)}</div></div>`;
  }
  const cls = ['msg', 'assistant'];
  if (msg.errorMessage && msg.errorCode !== 'stream_background') cls.push('error-state');
  else if (msg.aborted) cls.push('partial-state');
  if (msg.errorMessage && msg.errorCode !== 'stream_background' && !(msg.content || msg.reasoning)) cls.push('retry-inline');
  return `<div class="${cls.join(' ')}" data-msg-index="${index}"><div class="assistant-avatar" aria-hidden="true">${ICON.mountain}</div><div class="assistant-card">${assistantCardBody(msg, index, false)}</div></div>`;
}
function renderMessages({ keepScroll = false } = {}) {
  const conv = getActive();
  if (!conv) {
    els.welcome.hidden = false;
    els.messages.hidden = true;
    els.messages.innerHTML = '';
    renderStats();
    updateJumpButton();
    return;
  }
  if (!conv.messages || conv.messages.length === 0) {
    if (conv._loading) {
      els.welcome.hidden = true;
      els.messages.hidden = false;
      els.messages.innerHTML = '<div class="history-empty"><strong>正在打开对话</strong>从电脑取回这段记录…</div>';
    } else {
      els.welcome.hidden = false;
      els.messages.hidden = true;
      els.messages.innerHTML = '';
    }
    renderStats();
    updateJumpButton();
    return;
  }
  els.welcome.hidden = true;
  els.messages.hidden = false;
  const atBottom = state.nearBottom;
  els.messages.innerHTML = memoryBannerHtml(conv) + conv.messages.map((m, i) => messageHtml(m, i)).join('');
  hydrateGeneratedImages(els.messages);
  if (!keepScroll || atBottom) scrollToBottom(false);
  renderStats();
  updateJumpButton();
}
function memoryBannerHtml(conv) {
  const mem = conv?.memory;
  if (!mem || !mem.summary) return '';
  const parts = [];
  if (mem.compressedCount > 0) parts.push(`已自动压缩较早的 ${fmtNum(mem.compressedCount)} 条消息为<strong>记忆摘要</strong>`);
  else parts.push('已启用<strong>记忆摘要</strong>');
  return `<details class="memory-banner"><summary><span class="memory-spark">✦</span><span class="memory-title">${parts.join('')}</span><span class="memory-pill">约 ${fmtCompact(mem.tokens)} tokens</span>${ICON.chevron}</summary><div class="memory-body">${escapeHtml(mem.summary)}</div></details>`;
}
function updateAssistantDom(conv, assistant) {
  if (conv.id !== state.activeId) return;
  const index = conv.messages.indexOf(assistant);
  if (index < 0) return;
  const card = els.messages.querySelector(`.msg[data-msg-index="${index}"] .assistant-card`);
  if (!card) return;
  const open = !!card.querySelector('.reasoning')?.open;
  card.innerHTML = assistantCardBody(assistant, index, open);
  hydrateGeneratedImages(card);
  if (state.nearBottom) scrollToBottom(false);
}
function scrollToBottom(force = false) {
  if (!force && !state.nearBottom) return;
  state.nearBottom = true;
  const c = els.chat;
  c.scrollTop = c.scrollHeight;
  updateJumpButton();
}
function convHasMessages(conv) { return !!conv && Array.isArray(conv.messages) && conv.messages.length > 0; }
function updateJumpButton() {
  if (!els.jumpLatest) return;
  const visible = convHasMessages(getActive()) && !els.messages.hidden;
  els.jumpLatest.hidden = !visible || state.nearBottom || state.isStreaming;
}

// ============================ 历史对话抽屉 ============================
function renderHistory() {
  if (els.historySearch && els.historySearch.value !== state.historyQuery) els.historySearch.value = state.historyQuery;
  if (els.historyArchiveToggle) {
    els.historyArchiveToggle.classList.toggle('active', state.historyArchived);
    els.historyArchiveToggle.setAttribute('aria-pressed', String(state.historyArchived));
    els.historyArchiveToggle.textContent = state.historyArchived ? '返回对话' : '已归档';
  }
  const q = state.historyQuery.trim().toLowerCase();
  const all = [...state.conversations].sort((a, b) => {
    const ap = a.pinnedAt ? 1 : 0; const bp = b.pinnedAt ? 1 : 0;
    if (ap !== bp) return bp - ap;
    if (a.pinnedAt && b.pinnedAt && a.pinnedAt !== b.pinnedAt) return b.pinnedAt - a.pinnedAt;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
  const countArchived = all.filter((c) => c.archivedAt).length;
  const list = all.filter((c) => !!c.archivedAt === state.historyArchived && (!q || String(c.title || '新对话').toLowerCase().includes(q)));
  if (!list.length) {
    els.historyList.innerHTML = state.historyArchived
      ? `<div class="history-empty"><strong>${q ? '归档里没有匹配的对话' : '还没有已归档对话'}</strong>${q ? '换个关键词试试。' : '不再常用的对话可以归档，之后仍可随时恢复。'}</div>`
      : `<div class="history-empty"><strong>${q ? '没有找到匹配的对话' : '还没有对话'}</strong>${q ? '可以搜索已归档对话或换个关键词。' : '点上方按钮，或直接在首页提出第一个问题。'}</div>`;
    return;
  }
  els.historyList.innerHTML = list.map((conv) => {
    const count = conv.messages?.length ?? conv.messageCount ?? 0;
    const mdl = state.models.find((m) => m.id === conv.modelId)?.name;
    const assistant = state.assistants.find((a) => a.id === conv.assistantId);
    const active = conv.id === state.activeId ? ' active' : '';
    return `<div class="history-item${active}${conv.pinnedAt ? ' pinned' : ''}" data-id="${escapeHtml(conv.id)}">
      <button class="history-main" type="button" data-history-open="${escapeHtml(conv.id)}">
        <span class="history-title">${conv.pinnedAt ? '<span class="pin-mark" aria-label="已置顶">📌</span>' : ''}${assistant ? `<span class="assistant-mark" title="${escapeHtml(assistant.name)}">${escapeHtml(assistant.emoji)}</span>` : ''}${escapeHtml(conv.title || '新对话')}</span>
        <span class="history-meta"><span>${fmtAgo(conv.updatedAt)}</span><span class="h-dot"></span><span>${count} 条</span>${mdl ? `<span class="h-dot"></span><span class="h-model">${escapeHtml(mdl)}</span>` : ''}</span>
      </button>
      <div class="history-actions">
        ${state.historyArchived
          ? `<button class="history-action" type="button" data-history-archive="${escapeHtml(conv.id)}" aria-label="恢复对话" title="恢复">${ICON.restore}</button>`
          : `<button class="history-action ${conv.pinnedAt ? 'on' : ''}" type="button" data-history-pin="${escapeHtml(conv.id)}" aria-label="${conv.pinnedAt ? '取消置顶' : '置顶对话'}" title="${conv.pinnedAt ? '取消置顶' : '置顶'}">${ICON.pin}</button><button class="history-action" type="button" data-history-rename="${escapeHtml(conv.id)}" aria-label="重命名对话" title="重命名">${ICON.rename}</button><button class="history-action" type="button" data-history-archive="${escapeHtml(conv.id)}" aria-label="归档对话" title="归档">${ICON.archive}</button>`}
        <button class="history-delete" type="button" data-history-delete="${escapeHtml(conv.id)}" aria-label="从手机列表移除这段对话">${ICON.trash}</button>
      </div>
    </div>`;
  }).join('');
}
function openDrawer() {
  closeSheet();
  renderHistory();
  els.drawer.classList.add('open');
  els.drawer.setAttribute('aria-hidden', 'false');
  els.drawerOverlay.hidden = false;
}
async function patchConversation(id, patch, { success = '', startFresh = false } = {}) {
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;
  if (state.isStreaming && state.streamingConvId === id) { showToast('正在生成回答，请完成或停止后再管理这段对话'); return; }
  const previous = { title: conv.title, pinnedAt: conv.pinnedAt || null, archivedAt: conv.archivedAt || null };
  if (patch.title !== undefined) conv.title = patch.title;
  if (patch.pinned !== undefined) conv.pinnedAt = patch.pinned ? Date.now() : null;
  if (patch.archived !== undefined) conv.archivedAt = patch.archived ? Date.now() : null;
  if (!conv.id.startsWith('local_')) {
    try { await api(`/api/conversations/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }); }
    catch (err) {
      Object.assign(conv, previous);
      if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
      showToast(err?.message || '同步对话设置失败，已恢复原状态'); renderHistory(); return;
    }
  }
  if (startFresh || patch.archived === true) {
    if (state.activeId === id) {
      state.activeId = null; state.activeAssistantId = null; state.selectedModelId = defaultModelId(); state.nearBottom = true;
      renderMessages(); closeDrawer(); closeSheet();
    }
  }
  saveCache(); renderAll(); if (success) showToast(success);
}
function renameConversation(conv) {
  const value = window.prompt('重命名对话（最多 80 个字符）', conv.title || '新对话');
  if (value === null) return;
  const title = value.trim().slice(0, 80);
  if (!title) { showToast('对话标题不能为空'); return; }
  if (title === conv.title) return;
  patchConversation(conv.id, { title }, { success: '对话已重命名' });
}
function closeDrawer() {
  els.drawer.classList.remove('open');
  els.drawer.setAttribute('aria-hidden', 'true');
  els.drawerOverlay.hidden = true;
  els.drawer.style.removeProperty('--drawer-drag');
}
// 手机左侧抽屉：从屏幕左边缘向右滑打开；打开后可从抽屉内向左滑关闭。只处理单指、水平意图明确的手势，不抢垂直滚动。
const drawerSwipe = { active: false, mode: '', startX: 0, startY: 0, lastX: 0, lastY: 0, startedAt: 0, decision: '' };
function resetDrawerSwipe() { drawerSwipe.active = false; drawerSwipe.mode = ''; drawerSwipe.decision = ''; }
function canOpenDrawerBySwipe() {
  if (els.drawer.classList.contains('open') || !state.booted) return false;
  if (!els.sheetOverlay.hidden) return false;
  const app = document.getElementById('appShell');
  return !!app && !app.hidden;
}
function installDrawerGestures() {
  // CSS px：左侧 96px（约四分之一手机宽度）内起手都可向右滑开抽屉；原生侧同步申请 96dp 系统手势排除区。
  const EDGE_ZONE = 96;
  document.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1 || !event.isTrusted) return;
    const touch = event.touches[0]; resetDrawerSwipe();
    if (els.drawer.classList.contains('open')) {
      if (!event.target?.closest?.('#drawer')) return;
      drawerSwipe.mode = 'close';
    } else {
      if (touch.clientX > EDGE_ZONE || !canOpenDrawerBySwipe()) return;
      drawerSwipe.mode = 'open';
    }
    Object.assign(drawerSwipe, { active: true, startX: touch.clientX, startY: touch.clientY, lastX: touch.clientX, lastY: touch.clientY, startedAt: Date.now() });
  }, { passive: true });
  document.addEventListener('touchmove', (event) => {
    if (!drawerSwipe.active || event.touches.length !== 1) return;
    const touch = event.touches[0]; const dx = touch.clientX - drawerSwipe.startX; const dy = touch.clientY - drawerSwipe.startY;
    if (!drawerSwipe.decision) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 0.85) { resetDrawerSwipe(); return; }
      if (drawerSwipe.mode === 'open' ? dx > 0 : dx < 0) drawerSwipe.decision = drawerSwipe.mode; else { resetDrawerSwipe(); return; }
    }
    if (event.cancelable) event.preventDefault(); // 手势已判定为抽屉横向滑动，避免页面同时横向拖动/文本选择。
    drawerSwipe.lastX = touch.clientX; drawerSwipe.lastY = touch.clientY;
  }, { passive: false });
  const finish = () => {
    if (!drawerSwipe.active) return;
    const dx = drawerSwipe.lastX - drawerSwipe.startX; const dy = drawerSwipe.lastY - drawerSwipe.startY;
    const elapsed = Math.max(1, Date.now() - drawerSwipe.startedAt); const velocity = Math.abs(dx) / elapsed;
    const horizontal = Math.abs(dx) >= Math.max(40, Math.abs(dy) * 1.05);
    if (drawerSwipe.decision === 'open' && horizontal && (dx >= 48 || (dx >= 28 && velocity >= 0.35))) openDrawer();
    else if (drawerSwipe.decision === 'close' && horizontal && (dx <= -42 || (dx <= -24 && velocity >= 0.4))) closeDrawer();
    resetDrawerSwipe();
  };
  document.addEventListener('touchend', finish, { passive: true });
  document.addEventListener('touchcancel', resetDrawerSwipe, { passive: true });
}
function hideConversationLocally(id) {
  const idx = state.conversations.findIndex((c) => c.id === id);
  if (idx < 0) return;
  const [removed] = state.conversations.splice(idx, 1);
  state.hiddenIds.add(id);
  saveHidden();
  if (state.activeId === id) {
    state.activeId = state.conversations.length ? [...state.conversations].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0].id : null;
    syncSelectedToActive();
    closeDrawer();
  }
  saveCache();
  renderAll();
  if (state.activeId && getActive()?._loading && !state.isStreaming) syncConversation(state.activeId);
  showToast('已从手机列表移除，电脑端日志仍保留', {
    action: '撤销', duration: 5200,
    onAction: () => {
      state.hiddenIds.delete(id);
      saveHidden();
      state.conversations.splice(Math.min(idx, state.conversations.length), 0, removed);
      saveCache();
      renderAll();
    }
  });
}
function syncSelectedToActive() {
  const active = getActive();
  if (active && state.models.some((m) => m.id === active.modelId)) state.selectedModelId = active.modelId;
  else if (active) state.selectedModelId = defaultModelId();
  if (active && !active.messages) active._loading = true;
}
async function syncConversation(id) {
  try {
    const data = await api(`/api/conversations/${encodeURIComponent(id)}`);
    const idx = state.conversations.findIndex((c) => c.id === id);
    if (idx < 0) return null;
    const merged = { ...state.conversations[idx], ...data.conversation, messages: data.messages, _loading: false };
    state.conversations[idx] = merged;
    if (state.activeId === id) {
      if (state.models.some((m) => m.id === merged.modelId)) state.selectedModelId = merged.modelId;
      renderMessages();
      renderModelChip();
      renderStats();
      updateSendState();
      scrollToBottom(false);
    }
    saveCache();
    renderHistory();
    return merged;
  } catch (err) {
    const conv = state.conversations.find((c) => c.id === id);
    if (conv) conv._loading = false;
    if (['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) { authLost(); return null; }
    if (err?.status === 404) {
      state.conversations = state.conversations.filter((c) => c.id !== id);
      if (state.activeId === id) state.activeId = null;
      saveCache(); renderAll();
      return null;
    }
    if (state.activeId === id) { renderMessages(); renderStats(); showToast(err?.code === 'network' ? '无法连接电脑，暂时不能载入这段对话' : (err?.message || '载入对话失败')); }
    return null;
  }
}
async function selectConversation(id) {
  if (state.isStreaming) { showToast('正在生成回答，请先停止当前生成'); return; }
  const conv = state.conversations.find((c) => c.id === id);
  if (!conv) return;
  state.activeId = id;
  closeDrawer();
  syncSelectedToActive();
  renderModelChip();
  renderMessages();
  renderHistory();
  renderStats();
  updateSendState();
  saveCache();
  state.nearBottom = true;
  requestAnimationFrame(() => scrollToBottom(true));
  if (!Array.isArray(conv.messages) || conv._loading) {
    const loaded = await syncConversation(id);
    if (loaded) state.nearBottom = true;
  }
}
async function loadConversationsFromServer() {
  try {
    const data = await api('/api/conversations');
    if (data.account) {
      state.account = data.account;
      localStorage.setItem(LS.account, JSON.stringify(state.account));
      renderChrome();
    }
    const oldMap = new Map(state.conversations.map((c) => [c.id, c]));
    const merged = (data.conversations || []).filter((c) => !state.hiddenIds.has(c.id)).map((c) => {
      const old = oldMap.get(c.id);
      if (old && Array.isArray(old.messages) && old.updatedAt === c.updatedAt) return { ...old, ...c, messages: old.messages };
      return { ...c };
    });
    state.conversations = merged;
    if (state.activeId && !merged.some((c) => c.id === state.activeId)) state.activeId = null;
    if (state.activeId) {
      const active = getActive();
      syncSelectedToActive();
      if (!active.messages) active._loading = true;
      renderMessages();
      renderStats();
      updateSendState();
    }
    renderAll();
    saveCache();
    // 账户历史同步：服务器上的每一段该账户对话都取回正文；新设备登录后不是只看到本机新增记录。
    for (const item of [...state.conversations]) {
      if (!state.token) break;
      if (!state.conversations.some((c) => c.id === item.id)) continue;
      if (state.isStreaming && state.streamingConvId === item.id) continue;
      await syncConversation(item.id);
    }
    if (state.activeId) {
      const active = getActive();
      if (active && state.models.some((m) => m.id === active.modelId)) state.selectedModelId = active.modelId;
      renderModelChip();
    }
    saveCache();
  } catch (err) {
    if (['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) authLost();
  }
}
function renderAll() {
  renderChrome();
  renderMessages({ keepScroll: true });
  renderHistory();
  renderModelList();
  renderStats();
  updateSendState();
}

// ============================ 模型选择 ============================
function renderModelList() {
  if (!els.modelList) return;
  if (!state.models.length) {
    els.modelList.innerHTML = '<div class="model-empty">电脑端还没有启用任何模型。<br>请打开电脑上的「芙芙」控制台，在「模型」里配置并启用。</div>';
    return;
  }
  els.modelList.innerHTML = state.models.map((m) => {
    const selected = m.id === (activeModel()?.id);
    const badge = m.kind === 'local' ? '<span class="model-badge">本机</span>' : '<span class="model-badge third">第三方</span>';
    const def = m.isDefault ? '<span class="model-badge default">默认</span>' : '';
    return `<button class="model-item ${selected ? 'selected' : ''}" type="button" data-model-id="${escapeHtml(m.id)}">
      <span class="model-item-icon">${m.kind === 'local' ? ICON.local : ICON.cloud}</span>
      <span class="model-item-copy"><strong>${escapeHtml(m.name)}${badge}${def}</strong><small>${escapeHtml(m.model)} · ${fmtCompact(m.contextWindow)} 上下文</small></span>
      <span class="model-check">${ICON.check}</span>
    </button>`;
  }).join('');
}
async function selectModel(id) {
  if (state.isStreaming) { showToast('正在生成回答，请先停止或等待完成'); return; }
  const model = state.models.find((m) => m.id === id);
  if (!model) return;
  state.selectedModelId = id;
  const conv = getActive();
  if (conv) {
    conv.modelId = id;
    if (!conv.id.startsWith('local_')) {
      try { await api(`/api/conversations/${encodeURIComponent(conv.id)}`, { method: 'PATCH', body: { modelId: id } }); } catch (err) { if (['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) { authLost(); return; } }
    }
  }
  saveCache();
  renderModelChip();
  renderModelList();
  renderStats();
  updateSendState();
  closeSheet();
  showToast(`已切换到「${model.name}」`);
}

// ============================ 发送 / 流式接收 ============================
function autoResize() {
  els.input.style.height = 'auto';
  els.input.style.height = Math.max(52, Math.min(els.input.scrollHeight, 180)) + 'px';
}
function updateSendState() {
  { const tb = document.getElementById('thinkingToggle'); const m = activeModel(); if (tb) { const supported = !!m?.thinkingControl; tb.hidden = !supported; tb.classList.toggle('active', state.thinkingDeep && supported); tb.setAttribute('aria-pressed', state.thinkingDeep && supported ? 'true' : 'false'); } }
  const hasText = els.input.value.trim().length > 0;
  const model = activeModel();
  els.sendBtn.classList.toggle('streaming', state.isStreaming);
  if (state.isStreaming) {
    els.sendBtn.disabled = false;
    els.sendBtn.setAttribute('aria-label', '停止生成');
  } else {
    els.sendBtn.disabled = !hasText || !model;
    els.sendBtn.setAttribute('aria-label', '发送消息');
  }
}
function fillInput(text) {
  els.input.value = text;
  autoResize();
  updateSendState();
  els.input.focus();
  const len = els.input.value.length;
  els.input.setSelectionRange(len, len);
}
async function startNewChat() {
  if (state.isStreaming) {
    stopGeneration();
    const started = Date.now();
    while (state.isStreaming && Date.now() - started < 1800) await new Promise((r) => setTimeout(r, 20));
    if (state.isStreaming) { showToast('正在停止上一条回答，请稍后再试'); return; }
  }
  state.activeId = null;
  state.selectedModelId = defaultModelId();
  state.nearBottom = true;
  els.input.value = '';
  autoResize();
  closeDrawer(); closeSheet();
  renderMessages();
  renderHistory();
  renderModelChip();
  renderStats();
  updateSendState();
  saveCache();
  els.chat.scrollTop = 0;
  els.input.focus();
}
function scheduleAssistantUpdate(conv, assistant) {
  if (assistant._raf) return;
  assistant._raf = requestAnimationFrame(() => {
    assistant._raf = null;
    updateAssistantDom(conv, assistant);
    renderStats();
  });
}
function handleChatEvent(ev, conv, assistant) {
  if (!ev || typeof ev !== 'object') return;
  if (ev.type === 'meta') {
    const oldId = conv.id;
    if (ev.conversationId && conv.id !== ev.conversationId) {
      conv.id = ev.conversationId;
      if (state.activeId === oldId) state.activeId = conv.id;
    }
    if (ev.title) conv.title = ev.title;
    if (ev.model?.id) { conv.modelId = ev.model.id; assistant.modelId = ev.model.id; }
    if (ev.userMessage) {
      const userMsg = conv.messages[conv.messages.indexOf(assistant) - 1];
      if (userMsg && userMsg.role === 'user') { userMsg.id = ev.userMessage.id; userMsg.createdAt = ev.userMessage.createdAt; }
    }
  } else if (ev.type === 'compression') {
    if (ev.phase === 'start') {
      assistant.compressionStage = 'start';
      scheduleAssistantUpdate(conv, assistant);
    } else if (ev.phase === 'done') {
      assistant.compressionStage = null;
      if (ev.memory) conv.memory = ev.memory;
      scheduleAssistantUpdate(conv, assistant);
      renderStats();
    } else if (ev.phase === 'failed') {
      assistant.compressionStage = null;
      assistant.compressionWarning = ev.message || '自动整理较早对话失败，本次仅保留最近原文继续回答。';
      scheduleAssistantUpdate(conv, assistant);
    }
  } else if (ev.type === 'reasoning') {
    assistant.reasoning = (assistant.reasoning || '') + (ev.content || '');
    scheduleAssistantUpdate(conv, assistant);
  } else if (ev.type === 'content') {
    assistant.content = (assistant.content || '') + (ev.content || '');
    scheduleAssistantUpdate(conv, assistant);
  } else if (ev.type === 'usage') {
    assistant.usage = ev.usage;
    scheduleAssistantUpdate(conv, assistant);
  } else if (ev.type === 'image') {
    if (ev.phase === 'done' && ev.image) { assistant.images = [...(assistant.images || []), ev.image]; assistant.imageProgress = null; }
    else if (ev.phase === 'failed') { assistant.imageProgress = null; assistant.imageWarning = ev.message || '本机图片生成失败。'; }
    else { assistant.imageProgress = ev.message || (ev.phase === 'planning' ? '正在判断是否需要生图并整理画面提示词…' : ev.phase === 'queued' ? '图片任务已进入本机绘图队列…' : '已暂停对话任务，正在生成本地图片…'); }
    scheduleAssistantUpdate(conv, assistant);
  } else if (ev.type === 'done') {
    const rec = ev.message || {};
    Object.assign(assistant, {
      id: rec.id, content: rec.content ?? assistant.content, reasoning: rec.reasoning ?? assistant.reasoning,
      usage: rec.usage ?? assistant.usage ?? null, elapsedMs: rec.elapsedMs ?? null, ttftMs: rec.ttftMs ?? null,
      finishReason: rec.finishReason || 'stop', errorCode: null, errorMessage: null, aborted: false, pending: false, createdAt: rec.createdAt, images: rec.images ?? assistant.images ?? []
    });
    assistant.imageProgress = null;
    if (ev.conversation) {
      conv.title = ev.conversation.title || conv.title;
      conv.modelId = ev.conversation.modelId || conv.modelId;
      conv.updatedAt = ev.conversation.updatedAt || Date.now();
      if (ev.conversation.memory) conv.memory = ev.conversation.memory;
    }
    assistant._settled = 'done';
  } else if (ev.type === 'error') {
    const rec = ev.message || {};
    if (rec.content) assistant.content = rec.content;
    if (rec.reasoning) assistant.reasoning = rec.reasoning;
    if (rec.usage) assistant.usage = rec.usage;
    assistant.id = rec.id ?? assistant.id;
    assistant.elapsedMs = rec.elapsedMs ?? assistant.elapsedMs ?? null;
    assistant.ttftMs = rec.ttftMs ?? assistant.ttftMs ?? null;
    assistant.finishReason = rec.finishReason || 'error';
    assistant.errorCode = ev.error?.code || rec.errorCode || 'upstream_error';
    assistant.errorMessage = ev.error?.message || rec.errorMessage || '生成回答失败，请稍后重试。';
    assistant.pending = false;
    assistant._settled = 'error';
  }
}
async function streamAssistant(conv, assistant, payload) {
  state.isStreaming = true;
  state.abortCtrl = new AbortController();
  state.streamingConvId = conv.id;
  assistant.pending = true;
  assistant.aborted = false;
  assistant.errorMessage = null;
  assistant.errorCode = null;
  assistant.compressionStage = null;
  assistant.compressionWarning = null;
  assistant._settled = null;
  renderMessages();
  renderHistory();
  renderStats();
  updateSendState();
  scrollToBottom(true);
  saveCache();
  const ctrl = state.abortCtrl;
  let networkFailure = false;
  let startedResponse = false;
  try {
    let res;
    try {
      res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${state.token}`, 'X-Fufu-Background': '1' },
        body: JSON.stringify(payload), signal: ctrl.signal
      });
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      networkFailure = true;
      const e = new Error('network'); e.code = 'network'; throw e;
    }
    if (!res.ok) {
      let data = null;
      try { data = JSON.parse(await res.text()); } catch { /* ignore */ }
      const e = new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
      e.status = res.status; e.code = data?.error?.type || 'http_error';
      throw e;
    }
    state.health = 'ready';
    updateConnFromModels();
    startedResponse = true;
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.body) throw new Error('电脑端没有返回内容。');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).replace(/\r$/, '');
        buffer = buffer.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        let ev;
        try { ev = JSON.parse(raw); } catch { continue; }
        if (ev.type === 'meta') handleChatEvent(ev, conv, assistant);
        else if (ev.type === 'done' || ev.type === 'error') {
          handleChatEvent(ev, conv, assistant);
          finished = true;
          break;
        } else if (ctype.includes('application/json')) { /* normalized SSE always json */ }
        else handleChatEvent(ev, conv, assistant);
      }
      if (finished) break;
      if (ctrl.signal.aborted) break;
    }
    if (!finished) {
      if (ctrl.signal.aborted) {
        assistant.pending = false;
        assistant.aborted = true;
        assistant.finishReason = 'aborted';
      } else {
        const tail = buffer.trim();
        if (tail.startsWith('data:')) {
          try { const ev = JSON.parse(tail.slice(5).trim()); handleChatEvent(ev, conv, assistant); } catch { /* ignore */ }
        }
        if (assistant._settled === 'done' || assistant._settled === 'error') finished = true;
        else {
          assistant.pending = false;
          if (assistant.content || assistant.reasoning) { assistant.aborted = true; assistant.finishReason = 'aborted'; assistant.errorMessage = '连接中断，回答可能不完整。'; }
          else { assistant.errorMessage = '连接中断，没有收到回答。请确认电脑端仍在运行，然后重试。'; assistant.errorCode = 'stream_interrupted'; assistant.finishReason = 'error'; }
        }
      }
    }
  } catch (err) {
    if (err?.name === 'AbortError' || ctrl.signal.aborted) {
      assistant.pending = false;
      assistant.aborted = true;
      assistant.finishReason = 'aborted';
    } else if (startedResponse && !ctrl.signal.aborted && conv.id && !conv.id.startsWith('local_')) {
      // 电脑端采用后台续写：HTTP/SSE 可能因手机切后台、锁屏或网络切换而中断，但生成任务仍继续并最终落库。
      // 不把这种情况标成回答失败或可重试，回前台后轮询同步最终助手消息即可。
      assistant.pending = false;
      assistant.aborted = false;
      assistant.finishReason = null;
      assistant.errorCode = 'stream_background';
      assistant.errorMessage = '手机连接暂时中断，回答仍在电脑上继续生成；回到前台会自动同步完整内容。';
    } else if (err?.status === 401 || ['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) {
      assistant.pending = false;
      state.isStreaming = false; state.abortCtrl = null; state.streamingConvId = null;
      renderMessages(); updateSendState();
      authLost();
      return;
    } else {
      assistant.pending = false;
      assistant.finishReason = 'error';
      assistant.errorCode = err?.code || 'network';
      if (networkFailure || err?.code === 'network') {
        assistant.errorMessage = '无法连接电脑，请启动电脑端及其 AI 配置，并确认手机上的 Tailscale 已开启。';
        state.health = 'offline';
        setConnection('offline', '电脑离线');
      } else if (err?.code === 'model_not_available' || ['auth_failed', 'auth_required'].includes(err?.code)) {
        assistant.errorMessage = err.message || '当前模型不可用。';
      } else {
        assistant.errorMessage = err?.message || '生成回答时出错，请稍后重试。';
      }
    }
  } finally {
    if (assistant._raf) { cancelAnimationFrame(assistant._raf); assistant._raf = null; }
    if (assistant.pending) { assistant.pending = false; if (!assistant.errorMessage) { assistant.aborted = true; assistant.finishReason = 'aborted'; } }
    if ((!assistant.errorMessage || assistant.errorCode === 'stream_background') && assistant.aborted) assistant.errorMessage = null;
    conv.updatedAt = Date.now();
    if (conv.id.startsWith('local_') && assistant.errorMessage) {
      // 从未到达服务器的临时对话：保留为本地失败气泡，重试时走首次发送
    }
    const wasAborted = assistant.aborted;
    if (state.abortCtrl === ctrl) state.abortCtrl = null;
    state.isStreaming = false;
    state.streamingConvId = null;
    renderAll();
    if (state.activeId === conv.id) { state.nearBottom = true; scrollToBottom(true); }
    saveCache();
    if (assistant.errorCode === 'stream_background' && conv.id === state.activeId) setTimeout(() => { resumeBackgroundGeneration(); }, 800);
    if (wasAborted && conv.id && !conv.id.startsWith('local_')) {
      setTimeout(async () => {
        for (let attempt = 0; attempt < 24; attempt++) {
          if (state.isStreaming || !state.token) return;
          try {
            const status = await api(`/api/conversations/${encodeURIComponent(conv.id)}`);
            if (status.activeGeneration) { await new Promise((resolve) => setTimeout(resolve, 150)); continue; }
          } catch { await new Promise((resolve) => setTimeout(resolve, 180)); continue; }
          const merged = await syncConversation(conv.id);
          const tail = merged?.messages?.[merged.messages.length - 1];
          if (tail && tail.role === 'assistant' && !tail.pending) return;
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
      }, 200);
    }
  }
}
async function sendCurrent() {
  if (state.isStreaming) return;
  const text = els.input.value.trim();
  if (!text) return;
  const model = activeModel();
  if (!model) {
    showToast('电脑端还没有启用模型，请先在电脑控制台配置');
    refreshHealth({ manual: false });
    return;
  }
  let conv = getActive();
  const now = Date.now();
  if (!conv) {
    const tempId = `local_${now.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    conv = { id: tempId, title: deriveTitle(text), modelId: model.id, assistantId: state.activeAssistantId || '', createdAt: now, updatedAt: now, messages: [] };
    state.conversations.unshift(conv);
    state.activeId = tempId;
  }
  conv.modelId = model.id;
  conv.messages.push({ role: 'user', content: text, createdAt: now, modelId: model.id });
  const assistant = { role: 'assistant', content: '', reasoning: '', pending: true, modelId: model.id, createdAt: now };
  conv.messages.push(assistant);
  conv.updatedAt = now;
  els.input.value = '';
  autoResize();
  state.nearBottom = true;
  await streamAssistant(conv, assistant, { conversationId: conv.id.startsWith('local_') ? undefined : conv.id, message: text, modelId: model.id, assistantId: conv.assistantId || undefined, ...(model.thinkingControl ? { thinking: state.thinkingDeep } : {}) });
}
async function stopGeneration() {
  if (!state.isStreaming || !state.abortCtrl) return;
  // 后台可继续模式：先明确通知电脑停止上游并保存部分回答，再释放本机读取；不能只断开连接，否则电脑会继续生成。
  // 新对话首个 meta 到达后，本地临时 id 会替换为服务器 id；以当前流所属会话的真实 id 为准。
  const activeConv = getActive();
  const convId = (activeConv && activeConv.id) || state.streamingConvId;
  if (convId && !convId.startsWith('local_') && state.token) {
    try { await api('/api/chat/stop', { method: 'POST', body: { conversationId: convId } }); } catch { /* 即使网络失败也释放界面读取；电脑超时后自行结束 */ }
  }
  try { state.abortCtrl.abort(); } catch { /* ignore */ }
}
/** v0.12.10：启动、回前台、online、pageshow 或断线后，从服务端持久快照恢复部分回答；隐藏时停止轮询。 */
let generationSnapshotTimer = null;
async function reconcileGenerationSnapshot() {
  if (generationSnapshotTimer) { clearTimeout(generationSnapshotTimer); generationSnapshotTimer = null; }
  if (!state.token || !state.booted || document.hidden) return;
  const conv = getActive();
  if (!conv || !conv.id || conv.id.startsWith('local_') || !Array.isArray(conv.messages)) return;
  const id = conv.id;
  const schedule = (ms) => { if (generationSnapshotTimer) clearTimeout(generationSnapshotTimer); generationSnapshotTimer = setTimeout(() => { reconcileGenerationSnapshot(); }, ms); };
  try {
    const savedCursor = conv._snapshotPending && Number.isSafeInteger(conv._snapshotCursor) && conv._snapshotCursor >= 0 ? conv._snapshotCursor : null;
    const data = await api(`/api/conversations/${encodeURIComponent(id)}/generation${savedCursor !== null ? `?afterChunkId=${savedCursor}` : ''}`);
    if (!state.token || document.hidden || state.activeId !== id) return;
    const gen = data.generation;
    if (!gen) { conv._snapshotCursor = null; conv._snapshotJobId = null; conv._snapshotPollMs = 0; if (conv._snapshotPending) { conv._snapshotPending = false; await syncConversation(id); } return; }
    if (gen.status === 'running') {
      if (state.isStreaming && state.streamingConvId === id) return;
      const sameJob = savedCursor !== null && conv._snapshotJobId === gen.id;
      conv._snapshotPending = true;
      let tail = conv.messages[conv.messages.length - 1];
      if (!tail || tail.role !== 'assistant' || !tail._snapshot) { tail = { role: 'assistant', content: '', reasoning: '', pending: true, modelId: gen.modelId || conv.modelId, createdAt: gen.createdAt, _snapshot: true }; conv.messages.push(tail); }
      if (sameJob && gen.incremental && !gen.reset) {
        // 新协议只追加游标之后的新增块；旧后端无 incremental 时仍用完整 content 覆盖。
        tail.content += gen.delta?.content || ''; tail.reasoning += gen.delta?.reasoning || '';
      } else { tail.content = gen.incremental ? (gen.delta?.content || '') : (gen.content || ''); tail.reasoning = gen.incremental ? (gen.delta?.reasoning || '') : (gen.reasoning || ''); }
      if (Number.isSafeInteger(gen.nextCursor)) conv._snapshotCursor = gen.nextCursor;
      conv._snapshotJobId = gen.id;
      const previousPoll = Number(conv._snapshotPollMs) || 800;
      // 首轮较快让用户看到进度，随后自适应退避到约3秒；游标仍保证不丢失、不重复块。
      conv._snapshotPollMs = Math.min(3000, Math.max(800, Math.round(previousPoll * 1.35)));
      tail.pending = true; tail.aborted = false; tail.errorCode = null; tail.errorMessage = null;
      renderMessages(); renderStats(); updateSendState(); saveCache(); schedule(conv._snapshotPollMs); return;
    }
    if (gen.status === 'interrupted') {
      conv._snapshotCursor = null; conv._snapshotJobId = null; conv._snapshotPollMs = 0;
      if (gen.messageId) { conv._snapshotPending = false; await syncConversation(id); showToast('主机已重启，已保留中断前保存的部分回答，可重新生成', { duration: 3600 }); return; }
      let tail = conv.messages[conv.messages.length - 1];
      if (!tail || tail.role !== 'assistant' || tail.errorCode !== 'host_restarted') { tail = { role: 'assistant', content: '', reasoning: '', pending: false, createdAt: gen.completedAt || Date.now(), aborted: true, finishReason: 'interrupted', errorCode: 'host_restarted', errorMessage: '上次回答在保存内容前被主机重启中断，没有可恢复的正文，可重新生成。', _snapshot: true }; conv.messages.push(tail); }
      renderMessages(); renderStats(); updateSendState(); saveCache(); return;
    }
    if (['completed', 'aborted', 'failed'].includes(gen.status)) {
      conv._snapshotCursor = null; conv._snapshotJobId = null; conv._snapshotPollMs = 0;
      const wasBackgroundPending = !!conv._snapshotPending;
      if (wasBackgroundPending || gen.messageId) { conv._snapshotPending = false; await syncConversation(id); }
      // 只有本机曾显示过后台运行占位才提示一次；前台实时完成的回答切回页面不再重复弹提示。
      if (gen.status === 'completed' && wasBackgroundPending && state.activeId === id) showToast('后台回答已完成，已同步到手机');
      return;
    }
  } catch (err) {
    if (['auth_failed', 'auth_required', 'device_auth_failed', 'device_auth_required'].includes(err?.code)) { authLost(); return; }
    schedule(3000);
  }
}
async function resumeBackgroundGeneration() { await reconcileGenerationSnapshot(); }
async function resumeBackgroundGenerationLegacy() {
  if (state.isStreaming) return;
  const conv = getActive(); if (!conv || !conv.id || conv.id.startsWith('local_') || !Array.isArray(conv.messages)) return;
  const last = conv.messages[conv.messages.length - 1];
  if (!last || last.role !== 'assistant' || last.errorCode !== 'stream_background') return;
  const id = conv.id;
  for (let attempt = 0; attempt < 300; attempt++) {
    if (state.activeId !== id || state.isStreaming || !state.token) return;
    try {
      const data = await api(`/api/conversations/${encodeURIComponent(id)}`);
      if (data.activeGeneration) {
        const current = getActive();
        if (current && current.id === id) {
          const tail = current.messages[current.messages.length - 1];
          if (tail && tail.errorCode === 'stream_background') { tail.errorMessage = '回到手机了，回答仍在电脑上生成，请稍候…'; renderMessages(); updateSendState(); }
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      const loaded = await syncConversation(id);
      if (state.activeId === id) {
        const finalTail = loaded?.messages?.[loaded.messages.length - 1];
        showToast(finalTail?.role === 'assistant' ? '后台回答已完成，已同步到手机' : '后台生成已结束，但未找到完整回答，可在电脑控制台查看日志');
      }
      return;
    } catch { await new Promise((resolve) => setTimeout(resolve, 1500)); }
  }
}
async function retryAssistant(index) {
  if (state.isStreaming) return;
  const conv = getActive();
  if (!conv || index !== conv.messages.length - 1) return;
  const old = conv.messages[index];
  if (!old || old.role !== 'assistant') return;
  const prev = conv.messages[index - 1];
  if (!prev || prev.role !== 'user') return;
  const model = activeModel();
  if (!model) { showToast('电脑端还没有启用模型'); return; }
  conv.messages.splice(index, 1);
  const assistant = { role: 'assistant', content: '', reasoning: '', pending: true, modelId: model.id, createdAt: Date.now() };
  conv.messages.push(assistant);
  const isLocal = conv.id.startsWith('local_');
  const payload = isLocal ? { message: prev.content, modelId: model.id, assistantId: conv.assistantId || undefined } : { conversationId: conv.id, regenerate: true, modelId: model.id, ...(model.thinkingControl ? { thinking: state.thinkingDeep } : {}) };
  await streamAssistant(conv, assistant, payload);
}

// ============================ 提示、复制、面板 ============================
let toastTimer = null;
function hideToast() {
  els.toast.classList.remove('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { if (!els.toast.classList.contains('show')) els.toast.hidden = true; }, 230);
}
function showToast(text, { action = '', onAction = null, duration = 2400 } = {}) {
  clearTimeout(toastTimer);
  els.toastText.textContent = text;
  if (action && onAction) {
    els.toastAction.hidden = false;
    els.toastAction.textContent = action;
    els.toastAction.onclick = () => { hideToast(); onAction(); };
  } else {
    els.toastAction.hidden = true;
    els.toastAction.onclick = null;
  }
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add('show'));
  toastTimer = setTimeout(hideToast, duration);
}
async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.className = 'clipboard-shim';
    ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  } catch { return false; }
}
/** 原原生顶栏的绑定/刷新/服务器已迁入设置；仅原生壳显示连接工具，仅管理员显示可信手机绑定。 */
function updateNativeSettingsGroups() {
  const bridge = window.FufuNative;
  const connection = document.getElementById('nativeConnectionGroup');
  const adminTools = document.getElementById('nativeAdminTools');
  if (connection) connection.hidden = !(bridge && typeof bridge.openServerSettings === 'function');
  if (adminTools) adminTools.hidden = !(bridge && typeof bridge.openAdminPairingDialog === 'function' && state.account?.role === 'admin');
  const info = document.getElementById('settingsServerInfo');
  if (info) info.textContent = `当前电脑：${state.server?.name || '芙芙主机'} · 网关 ${state.server?.version || VERSION} · ${state.health === 'offline' ? '离线' : '已连接'}`;
  const updateVersion = document.getElementById('nativeAppVersion');
  if (updateVersion && bridge && typeof bridge.getAppVersion === 'function') { try { updateVersion.textContent = '当前手机端：' + bridge.getAppVersion(); } catch { /* ignore */ } }
}
function openSheet(name) {
  closeDrawer();
  state.activeSheet = name;
  els.sheetOverlay.hidden = false;
  for (const s of [els.statsSheet, els.modelSheet, els.settingsSheet, els.aboutSheet, els.inviteSheet, els.accountsSheet]) s.hidden = true;
  const map = { stats: els.statsSheet, model: els.modelSheet, settings: els.settingsSheet, about: els.aboutSheet, invite: els.inviteSheet, accounts: els.accountsSheet };
  if (map[name]) map[name].hidden = false;
  if (name === 'stats') renderStatsSheet();
  if (name === 'model') renderModelList();
  if (name === 'settings') { renderThemePicker(); updateNativeSettingsGroups(); }
  if (name === 'about') renderAbout();
  if (name === 'invite') { state.lastInvitation = null; loadInvitations(); }
  if (name === 'accounts') loadManagedAccounts();
}
function closeSheet() {
  if (!state.activeSheet) { els.sheetOverlay.hidden = true; return; }
  state.activeSheet = null;
  els.sheetOverlay.hidden = true;
  for (const s of [els.statsSheet, els.modelSheet, els.settingsSheet, els.aboutSheet, els.inviteSheet, els.accountsSheet]) s.hidden = true;
}
function renderAbout() {
  const version = state.server?.version || VERSION;
  if (els.aboutVersion) els.aboutVersion.textContent = 'v' + version;
  if (els.aboutVersionDetail) els.aboutVersionDetail.textContent = version;
}
function inviteStatusLabel(row) {
  return row.status === 'active' ? '可使用' : row.status === 'used' ? '已使用' : row.status === 'revoked' ? '已撤销' : '已过期';
}
function inviteMeta(row) {
  const created = row.createdByName || (row.createdByType === 'desktop' ? '电脑端' : '管理员');
  const exp = new Date(row.expiresAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${created} 生成 · ${row.usedAt ? `由「${row.usedByUsername || '新账户'}」使用` : `有效期至 ${exp}`}`;
}
function renderInviteLatest() {
  const inv = state.lastInvitation;
  if (!inv) { els.inviteLatest.hidden = true; els.inviteLatest.innerHTML = ''; return; }
  els.inviteLatest.hidden = false;
  els.inviteLatest.innerHTML = `<div><small>新邀请码 · 仅这台电脑有效 · 仅可使用一次</small><strong>${escapeHtml(inv.displayCode)}</strong><p>把它发给要注册的人：打开手机网页「用邀请码注册」，填写自己的用户名、密码和这个邀请码。</p></div><button class="invite-copy-btn" type="button" data-copy-invite="${escapeHtml(inv.code)}">${ICON.copy}复制</button>`;
}
function renderInvitationList() {
  renderInviteLatest();
  if (state.inviteLoading && !state.invitations.length) { els.inviteList.innerHTML = '<div class="invite-empty">正在读取邀请码…</div>'; return; }
  if (!state.invitations.length) { els.inviteList.innerHTML = '<div class="invite-empty">还没有邀请码。点击上方按钮生成一个，再发给要注册的人。</div>'; return; }
  els.inviteList.innerHTML = state.invitations.map((inv) => `<div class="invite-item ${inv.status}">
    <div class="invite-item-main"><strong>${escapeHtml(inv.displayCode)}</strong><span class="invite-status ${inv.status}">${inviteStatusLabel(inv)}</span><small>${escapeHtml(inviteMeta(inv))}</small></div>
    <div class="invite-item-actions">${inv.active ? `<button class="invite-copy-btn" type="button" data-copy-invite="${escapeHtml(inv.code)}">复制</button><button class="invite-revoke-btn" type="button" data-revoke-invite="${escapeHtml(inv.code)}">撤销</button>` : ''}</div>
  </div>`).join('');
}
async function loadInvitations() {
  if (!state.account?.isAdmin) { showToast('只有管理员账户可以管理邀请码'); closeSheet(); return; }
  state.inviteLoading = true;
  renderInvitationList();
  try {
    const data = await api('/api/account/invitations');
    state.invitations = data.invitations || [];
  } catch (err) {
    if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
    showToast(err?.message || '读取邀请码失败');
  } finally {
    state.inviteLoading = false;
    if (state.activeSheet === 'invite') renderInvitationList();
  }
}
async function createInvitation() {
  if (state.activeSheet !== 'invite') return;
  if (els.inviteCreateBtn.disabled) return;
  els.inviteCreateBtn.disabled = true;
  els.inviteCreateBtn.textContent = '正在生成…';
  try {
    const data = await api('/api/account/invitations', { method: 'POST', body: { ttlMinutes: Number(els.inviteTtl.value) || 1440 } });
    state.lastInvitation = data.invitation;
    state.invitations = [data.invitation, ...state.invitations.filter((x) => x.code !== data.invitation.code)];
    renderInvitationList();
    showToast('已生成新的本机邀请码');
  } catch (err) {
    if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
    showToast(err?.message || '生成邀请码失败');
  } finally {
    els.inviteCreateBtn.disabled = false;
    els.inviteCreateBtn.textContent = '生成新邀请码';
  }
}
async function revokeInvitation(code) {
  try {
    await api(`/api/account/invitations/${encodeURIComponent(code)}`, { method: 'DELETE' });
    const inv = state.invitations.find((x) => x.code === code);
    if (inv) { inv.status = 'revoked'; inv.active = false; inv.revokedAt = Date.now(); }
    if (state.lastInvitation?.code === code) state.lastInvitation = null;
    renderInvitationList();
    showToast('邀请码已撤销');
  } catch (err) { showToast(err?.message || '撤销邀请码失败'); }
}
function renderManagedAccounts() {
  if (!els.accountsList) return;
  if (state.managedAccountsLoading && !state.managedAccounts.length) { els.accountsList.innerHTML = '<div class="invite-empty">正在读取账户…</div>'; return; }
  if (!state.managedAccounts.length) { els.accountsList.innerHTML = '<div class="invite-empty">还没有其他可管理的账户。</div>'; return; }
  els.accountsList.innerHTML = state.managedAccounts.map((a) => {
    const admin = a.role === 'admin';
    const self = a.id === state.account?.id;
    const role = admin ? (self ? '管理员 · 当前账户' : '管理员') : '普通账户';
    const action = admin
      ? '<span class="managed-account-lock">仅电脑端可删</span>'
      : `<button class="manage-delete-btn" type="button" data-delete-account="${escapeHtml(a.id)}" aria-label="永久删除普通账户 ${escapeHtml(a.username)}">删除</button>`;
    return `<div class="managed-account ${admin ? 'is-admin' : ''}" data-managed-account="${escapeHtml(a.id)}">
      <div class="managed-account-head">
        <span class="managed-account-avatar" aria-hidden="true">${escapeHtml([...(a.username || '芙')][0].toUpperCase())}</span>
        <div class="managed-account-copy"><strong>${escapeHtml(a.username)}</strong><span class="managed-role ${admin ? 'admin' : ''}">${role}</span></div>
        ${action}
      </div>
      <div class="managed-account-meta">${Number(a.activeDeviceCount) || 0} 台在线设备 · ${Number(a.conversationCount) || 0} 段对话 · ${Number(a.totalTokens) || 0} tokens</div>
    </div>`;
  }).join('');
}
async function loadManagedAccounts() {
  if (!state.account?.isAdmin) { showToast('只有管理员账户可以管理账户'); closeSheet(); return; }
  state.managedAccountsLoading = true;
  if (state.activeSheet === 'accounts') renderManagedAccounts();
  try {
    const data = await api('/api/account/accounts');
    state.managedAccounts = data.accounts || [];
  } catch (err) {
    if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
    showToast(err?.message || '读取账户列表失败');
  } finally {
    state.managedAccountsLoading = false;
    if (state.activeSheet === 'accounts') renderManagedAccounts();
  }
}
async function deleteManagedAccount(id, btn) {
  const target = state.managedAccounts.find((a) => a.id === id);
  if (!target) return;
  if (target.role === 'admin') { showToast('管理员账户只能由电脑端删除'); return; }
  if (btn) { btn.disabled = true; btn.textContent = '正在删除…'; }
  try {
    const data = await api(`/api/account/accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.managedAccounts = state.managedAccounts.filter((a) => a.id !== id);
    renderManagedAccounts();
    showToast(`已永久删除普通账户「${data.deletedAccount.username}」及其设备、对话和私有数据`);
  } catch (err) {
    if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
    showToast(err?.message || '删除账户失败，未改动任何数据');
    renderManagedAccounts();
  }
}
function confirmButton(btn, label, action) {
  if (btn.dataset.armed === '1') {
    btn.dataset.armed = '';
    clearTimeout(btn._armTimer);
    action();
    return;
  }
  btn.dataset.armed = '1';
  btn.dataset.label = btn.textContent;
  btn.textContent = label;
  btn.classList.add('confirming');
  btn._armTimer = setTimeout(() => {
    btn.dataset.armed = '';
    btn.textContent = btn.dataset.label;
    btn.classList.remove('confirming');
  }, 3200);
}
function resetConfirm(btn) {
  btn.dataset.armed = '';
  clearTimeout(btn._armTimer);
  if (btn.dataset.label) btn.textContent = btn.dataset.label;
  btn.classList.remove('confirming');
}

// ============================ 账户认证与离线事件 ============================
async function finishTrustedAuth(data, { register = false, deviceName, username, pendingInvite = '' } = {}) {
  clearAuthAndCache(true);
  state.token = data.token; state.account = data.account; state.device = data.device;
  state.server = { name: data.serverName || '芙芙主机', version: data.version || VERSION };
  localStorage.setItem(LS.token, state.token);
  localStorage.setItem(LS.account, JSON.stringify(state.account));
  localStorage.setItem(LS.device, JSON.stringify(state.device));
  localStorage.setItem('jinshan.deviceName', deviceName);
  localStorage.setItem('jinshan.lastUsername', data.account?.username || username);
  els.authPassword.value = ''; els.authTotpCode.value = ''; state.authTotpNeeded = false; els.authPasswordConfirm.value = ''; els.authInvite.value = pendingInvite;
  try { history.replaceState(null, '', location.pathname); } catch { /* ignore */ }
  setConnection('connecting', '正在同步账户');
  const ok = await refreshHealth({ manual: false });
  if (!ok) throw new Error('已登录，但读取账户信息失败，请重试。');
  state.health = 'ready'; saveCache(); renderAll(); showApp();
  state.booted = true;
  showToast(register ? `注册成功，已登录账户「${state.account.username}」` : `欢迎回来，${state.account.username}`, { duration: 2800 });
  await loadConversationsFromServer();
  await reconcileGenerationSnapshot();
}
/** 原生 Android：用不可导出 Keystore 私钥签服务器随机挑战；服务器只验已配对公钥。 */
async function requestNativeTrustedAuth() {
  const bridge = window.FufuNative;
  const credentialId = bridge && typeof bridge.getCredentialId === 'function' ? String(bridge.getCredentialId() || '') : '';
  if (!credentialId) throw new Error('管理员只允许已批准的可信手机。请先在电脑本机控制台「管理员可信手机」生成配对码，再用本 App 顶部「绑定」扫码/粘贴完成配对。普通成员不需要绑定。');
  const challenge = await api('/api/auth/admin-device/challenge', { method: 'POST', body: { credentialId } });
  let signature = ''; try { signature = String((await bridge.signBase64(challenge.payloadBase64)) || ''); } catch { signature = ''; }
  if (!signature) throw new Error('手机系统密钥未能完成签名；请在电脑本机撤销旧设备并重新配对。');
  return api('/api/auth/admin-device/verify', { method: 'POST', body: { challengeId: challenge.challengeId, signature } });
}
async function signInTrustedAdminDevice({ deviceName, username }) {
  const data = await requestNativeTrustedAuth();
  await finishTrustedAuth(data, { deviceName, username });
}

let nativeAutoLoginBusy = false;
/** 原生 App 已配对时：启动或会话失效后直接以 Keystore 签名换新令牌，不先询问管理员密码。失败只展示恢复提示，不循环重试。 */
async function autoLoginWithNativeTrustedDevice(failurePrefix = '') {
  if (nativeAutoLoginBusy || !window.FufuNative || typeof window.FufuNative.getCredentialId !== 'function') return false;
  let credentialId = ''; try { credentialId = String(window.FufuNative.getCredentialId() || ''); } catch { credentialId = ''; }
  if (!credentialId) return false;
  nativeAutoLoginBusy = true;
  try {
    els.bootScreen.hidden = false; els.authView.hidden = true; els.offlineView.hidden = true;
    const hint = els.bootScreen.querySelector('.boot-hint'); if (hint) hint.textContent = '正在使用本机可信密钥恢复管理员会话…';
    const data = await requestNativeTrustedAuth();
    const deviceName = localStorage.getItem('jinshan.deviceName') || defaultDeviceName();
    await finishTrustedAuth(data, { deviceName, username: data.account.username });
    state.booted = true;
    return true;
  } catch (err) {
    const detail = err?.code === 'network' ? '无法连接电脑，请确认电脑端在线。' : (err?.message || '本机可信设备未获电脑批准或已被撤销。');
    showAuthView(`${failurePrefix || '管理员可信手机自动登录未完成：'}${detail}\n请确认电脑端在线；若设备已撤销，请在电脑本机控制台删除旧设备、生成新配对码，再用本 App 顶部「绑定」重新配对。`);
    return false;
  } finally { nativeAutoLoginBusy = false; }
}
async function submitAuth(event) {
  event.preventDefault();
  if (state.authBusy) return;
  const register = state.authMode === 'register';
  const setup = state.authMode === 'setup';
  const username = els.authUsername.value.trim();
  const password = els.authPassword.value;
  const deviceName = els.authDeviceName.value.trim().slice(0, 40) || defaultDeviceName();
  const showError = (text) => { els.authError.hidden = false; els.authError.textContent = text; };
  if (!username) { showError('请输入用户名。'); els.authUsername.focus(); return; }
  if (!password) { showError('请输入密码。'); els.authPassword.focus(); return; }
  if (setup) {
    if (!state.setupCanCreate) { showError('请在主机电脑本机或使用 colab/host 提供的 bootstrap-url 初始化，手机端不能创建首位管理员。'); return; }
    if (password.length < 12) { showError('管理员密码至少需要 12 个字符，建议使用独立长口令。'); els.authPassword.focus(); return; }
    if (password !== els.authPasswordConfirm.value) { showError('两次输入的管理员密码不一致。'); els.authPasswordConfirm.focus(); return; }
    state.authBusy = true; els.authSubmit.disabled = true; els.authSubmit.textContent = '正在创建主机管理员…'; els.authError.hidden = true;
    try {
      const created = await api('/api/setup/owner', { method: 'POST', body: { username, password, passwordConfirm: els.authPasswordConfirm.value, ...(state.bootstrapToken ? { bootstrapToken: state.bootstrapToken } : {}) } });
      state.bootstrapToken = ''; state.setupCanCreate = false; localStorage.setItem('jinshan.lastUsername', created.account.username);
      els.authPassword.value = ''; els.authPasswordConfirm.value = '';
      state.authMode = 'login'; state.account = { username: created.account.username };
      showAuthView('管理员账户已创建。请使用刚设置的密码登录；不存在默认密码。', 'login');
      showToast('主机管理员创建成功');
    } catch (err) { showError(err?.message || '创建管理员失败'); }
    finally { state.authBusy = false; els.authSubmit.disabled = false; renderAuthModeTitleOnly(); }
    return;
  }
  if (register) {
    if (password.length < 8) { showError('密码至少需要 8 个字符。'); els.authPassword.focus(); return; }
    if (password !== els.authPasswordConfirm.value) { showError('两次输入的密码不一致。'); els.authPasswordConfirm.focus(); return; }
    const code = els.authInvite.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 12) { showError('请输入完整的 12 位邀请码（仅管理员或电脑端可提供，且仅在本机有效）。'); els.authInvite.focus(); return; }
  }
  els.authError.hidden = true;
  state.authBusy = true;
  els.authSubmit.disabled = true;
  els.authSubmit.textContent = register ? '正在注册并登录…' : '正在登录并绑定设备…';
  try {
    const body = { username, password, deviceName };
    if (!register && state.authTotpNeeded) body.totpCode = els.authTotpCode.value.trim();
    if (register) body.inviteCode = els.authInvite.value;
    const data = await api(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
    const pendingInvite = register ? '' : (els.authInvite.value || '');
    await finishTrustedAuth(data, { register, deviceName, username, pendingInvite });
  } catch (err) {
    if (err?.code === 'network') showError('无法连接你的电脑。请确认电脑端已启动，且网络可以访问它。');
    else if (!register && err?.code === 'admin_trusted_device_required' && window.FufuNative) {
      try { await signInTrustedAdminDevice({ deviceName, username }); }
      catch (trustedErr) { showError(trustedErr?.message || '管理员可信设备验证失败，请重新配对。'); }
    }
    else if (!register && ['totp_required', 'totp_invalid'].includes(err?.code)) { state.authTotpNeeded = true; renderAuthMode(); showError(err.message || '请输入两步验证码。'); els.authTotpCode.focus(); }
    else showError(err?.message || '登录时出现问题，请稍后再试。');
  } finally {
    state.authBusy = false;
    els.authSubmit.disabled = false;
    renderAuthModeTitleOnly();
  }
}
function renderAuthModeTitleOnly() {
  if (els.authTitle) els.authSubmit.textContent = state.authMode === 'setup' ? '创建主机管理员' : (state.authMode === 'register' ? '注册并登录' : '登录并同步记录');
  return;
}
async function retryOffline() {
  els.offlineView.hidden = true;
  els.bootScreen.hidden = false;
  els.bootScreen.querySelector('.boot-hint').textContent = '正在重新连接电脑…';
  const ok = await refreshHealth({ manual: false });
  if (ok) {
    state.health = 'ready';
    updateConnFromModels();
    renderAll();
    showApp();
    state.booted = true;
    await loadConversationsFromServer();
    await reconcileGenerationSnapshot();
  } else if (state.token) {
    showOffline();
  }
}
function logoutLocal(message = '已退出当前账户登录') {
  state.totpRecoveryCodes = []; state.totpPending = null; state.totpEnabled = false;
  clearAuthAndCache(true);
  closeDrawer(); closeSheet();
  showAuthView(message, 'login');
}
async function logoutAccount() {
  if (state.isStreaming) stopGeneration();
  try { if (state.token) await api('/api/auth/logout', { method: 'POST' }); } catch { /* 离线也允许清除本机登录态 */ }
  logoutLocal('已退出登录。手机上的账户缓存已清除，再次使用需要重新登录。');
}

// ============================ 事件绑定 ============================
function bindEvents() {
  els.authForm.addEventListener('submit', submitAuth);
  els.authTabLogin.addEventListener('click', () => { state.authMode = 'login'; renderAuthMode(); });
  els.authTabRegister.addEventListener('click', () => { state.authMode = 'register'; renderAuthMode(); });
  els.authInvite.addEventListener('input', () => {
    els.authInvite.value = formatInviteDisplay(els.authInvite.value);
    els.authError.hidden = true;
  });
  els.offlineRetry.addEventListener('click', retryOffline);
  els.offlineUnpair.addEventListener('click', () => logoutLocal());

  els.menuBtn.addEventListener('click', openDrawer);
  els.drawerClose.addEventListener('click', closeDrawer);
  els.drawerOverlay.addEventListener('click', closeDrawer);
  installDrawerGestures();
  els.newBtn.addEventListener('click', startNewChat);
  els.drawerNewBtn.addEventListener('click', startNewChat);
  const updateVersionLabel = document.getElementById('nativeAppVersion');
  const updateButton = document.getElementById('checkUpdateBtn');
  const updateHint = document.getElementById('updateCheckHint');
  const nativeUpdateBridge = window.FufuNative && typeof window.FufuNative.checkForUpdatesNow === 'function' ? window.FufuNative : null;
  const reloadConnectionBtn = document.getElementById('reloadConnectionBtn');
  const changeServerBtn = document.getElementById('changeServerBtn');
  const bindAdminPhoneBtn = document.getElementById('bindAdminPhoneBtn');
  if (reloadConnectionBtn) reloadConnectionBtn.addEventListener('click', () => { try { window.FufuNative?.reloadFromServer?.(); } catch { showToast('刷新失败，请重新打开 App'); } });
  if (changeServerBtn) changeServerBtn.addEventListener('click', () => { try { window.FufuNative?.openServerSettings?.(); } catch { showToast('无法打开服务器设置'); } });
  if (bindAdminPhoneBtn) bindAdminPhoneBtn.addEventListener('click', () => { try { window.FufuNative?.openAdminPairingDialog?.(); } catch { showToast('无法打开管理员绑定'); } });
  updateNativeSettingsGroups();
  if (nativeUpdateBridge) {
    try { updateVersionLabel.textContent = '当前手机端：' + (typeof nativeUpdateBridge.getAppVersion === 'function' ? nativeUpdateBridge.getAppVersion() : '原生 App'); } catch { updateVersionLabel.textContent = '当前运行：芙芙 Android 原生 App'; }
    updateButton.addEventListener('click', () => {
      updateButton.disabled = true; updateHint.textContent = '正在检查电脑端更新…';
      try { nativeUpdateBridge.checkForUpdatesNow(); } catch { updateButton.disabled = false; updateHint.textContent = '无法启动原生更新检查，请重启 App 后重试。'; return; }
      setTimeout(() => { updateButton.disabled = false; updateHint.textContent = '检查完成：如有新版会弹出下载与安装确认；已是最新或无法连接也会明确提示。'; }, 1800);
    });
  } else {
    updateVersionLabel.textContent = '当前使用浏览器 / PWA 方式，不经过 Android 安装器更新。';
    updateButton.textContent = '查询电脑端手机壳版本';
    updateButton.addEventListener('click', async () => {
      updateButton.disabled = true; updateHint.textContent = '正在查询电脑端…';
      try {
        const res = await fetch('/api/mobile/update', { headers: { Accept: 'application/json' }, cache: 'no-store' }); if (!res.ok) throw new Error('电脑端没有提供手机更新信息');
        const payload = await res.json(); const u = payload.update;
        updateHint.textContent = u ? `电脑端提供 Android 手机壳 v${u.versionName}（${u.versionCode}）。浏览器/PWA 无法通过系统安装 APK，请在安卓 App 内检查并安装更新。` : '电脑端尚未提供 Android 手机壳更新包。';
      } catch (err) { updateHint.textContent = err?.message || '查询失败，请确认电脑端在线。'; }
      finally { updateButton.disabled = false; }
    });
  }
  els.drawerInviteBtn.addEventListener('click', () => openSheet('invite'));
  els.manageAccountsBtn.addEventListener('click', () => openSheet('accounts'));
  document.getElementById('drawerSettingsBtn').addEventListener('click', () => openSheet('settings'));
  els.aboutBtn.addEventListener('click', () => openSheet('about'));
  els.statusPill.addEventListener('click', () => openSheet('settings'));
  els.modelChip.addEventListener('click', () => openSheet('model'));
  els.statsStrip.addEventListener('click', () => openSheet('stats'));
  els.sheetOverlay.addEventListener('click', closeSheet);
  for (const btn of document.querySelectorAll('[data-close-sheet]')) btn.addEventListener('click', closeSheet);
  els.inviteCreateBtn.addEventListener('click', createInvitation);
  els.inviteSheet.addEventListener('click', async (e) => {
    const copy = e.target.closest('[data-copy-invite]');
    if (copy) { showToast(await copyText(copy.dataset.copyInvite) ? '邀请码已复制，发给对方即可注册' : '复制失败，请手动选择邀请码'); return; }
    const revoke = e.target.closest('[data-revoke-invite]');
    if (revoke) confirmButton(revoke, '再点一次确认撤销', () => { const code = revoke.dataset.revokeInvite; resetConfirm(revoke); revokeInvitation(code); });
  });
  els.accountsSheet.addEventListener('click', (e) => {
    const remove = e.target.closest('[data-delete-account]');
    if (!remove) return;
    confirmButton(remove, '再点一次永久删除', () => {
      const id = remove.dataset.deleteAccount;
      resetConfirm(remove);
      deleteManagedAccount(id, remove);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeSheet(); closeDrawer(); }
  });

  els.suggestions.addEventListener('click', (e) => {
    const btn = e.target.closest('.suggestion');
    if (!btn) return;
    if (state.isStreaming) { showToast('正在生成回答，请稍等片刻'); return; }
    fillInput(btn.dataset.prompt || '');
  });
  els.assistantDeck?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-assistant]');
    if (!card) return;
    if (state.isStreaming) { showToast('正在生成回答，请稍后切换助手'); return; }
    state.activeAssistantId = card.dataset.assistant || null;
    renderChrome(); updateSendState(); saveCache();
    els.input.focus();
  });
  els.assistantChip?.addEventListener('click', () => {
    if (state.isStreaming) { showToast('正在生成回答，请稍后切换助手'); return; }
    state.activeAssistantId = null; renderChrome(); els.input.focus();
  });
  els.jumpLatest?.addEventListener('click', () => { state.nearBottom = true; scrollToBottom(true); updateJumpButton(); });
  els.historySearch?.addEventListener('input', () => { state.historyQuery = els.historySearch.value; renderHistory(); });
  els.historyArchiveToggle?.addEventListener('click', () => { state.historyArchived = !state.historyArchived; state.historyQuery = ''; renderHistory(); });
  els.input.addEventListener('input', () => { autoResize(); updateSendState(); });
  // Enter 保留浏览器默认换行；发送只由右侧圆形发送按钮/明确表单提交触发。

  els.composerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.isStreaming) stopGeneration();
    else sendCurrent();
  });
  els.chat.addEventListener('scroll', () => {
    const c = els.chat;
    state.nearBottom = c.scrollHeight - c.scrollTop - c.clientHeight < 110;
    updateJumpButton();
  }, { passive: true });

  els.historyList.addEventListener('click', (e) => {
    const pin = e.target.closest('[data-history-pin]');
    if (pin) { e.stopPropagation(); const c = state.conversations.find((x) => x.id === pin.dataset.historyPin); if (c) patchConversation(c.id, { pinned: !c.pinnedAt }, { success: c.pinnedAt ? '已取消置顶' : '已置顶' }); return; }
    const rename = e.target.closest('[data-history-rename]');
    if (rename) { e.stopPropagation(); const c = state.conversations.find((x) => x.id === rename.dataset.historyRename); if (c) renameConversation(c); return; }
    const archive = e.target.closest('[data-history-archive]');
    if (archive) { e.stopPropagation(); const c = state.conversations.find((x) => x.id === archive.dataset.historyArchive); if (c) patchConversation(c.id, { archived: !c.archivedAt }, { success: c.archivedAt ? '对话已恢复到列表' : '对话已归档，可在“已归档”里找回' }); return; }
    const del = e.target.closest('[data-history-delete]');
    if (del) { e.stopPropagation(); hideConversationLocally(del.dataset.historyDelete); return; }
    const open = e.target.closest('[data-history-open]');
    if (open) selectConversation(open.dataset.historyOpen);
  });
  els.messages.addEventListener('click', async (e) => {
    const codeBtn = e.target.closest('.code-copy');
    if (codeBtn) {
      const code = codeBtn.closest('.code-block')?.querySelector('code')?.textContent || '';
      const ok = await copyText(code);
      codeBtn.textContent = ok ? '已复制' : '复制失败';
      setTimeout(() => { if (codeBtn.isConnected) codeBtn.textContent = '复制'; }, 1600);
      return;
    }
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const msgEl = btn.closest('.msg');
    const idx = Number(msgEl?.dataset.msgIndex);
    const conv = getActive();
    if (!conv || !conv.messages[idx]) return;
    if (btn.dataset.action === 'copy') {
      const ok = await copyText(conv.messages[idx].content || '');
      showToast(ok ? '回答已复制' : '复制失败，请手动长按选择文字');
    } else if (btn.dataset.action === 'retry') {
      retryAssistant(idx);
    }
  });
  els.themePicker.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-choice]');
    if (btn) setTheme(btn.dataset.themeChoice);
  });
  els.modelList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-model-id]');
    if (btn) selectModel(btn.dataset.modelId);
  });
  els.refreshModelsBtn.addEventListener('click', async () => {
    const ok = await refreshHealth({ manual: true });
    if (ok) renderAll();
  });
  els.totpSetupBtn.addEventListener('click', () => {
    els.totpSetupForm.hidden = false; els.totpSetupError.hidden = true; renderTotpPanel(); els.totpSetupPassword.focus();
  });
  for (const btn of document.querySelectorAll('[data-totp-cancel]')) btn.addEventListener('click', closeTotpPanels);
  els.totpSetupForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = els.totpSetupPassword.value;
    const fail = (msg) => { els.totpSetupError.hidden = false; els.totpSetupError.textContent = msg; };
    if (!password) return fail('请输入当前登录密码。');
    els.totpSetupError.hidden = true; els.totpBeginBtn.disabled = true;
    try {
      const data = await api('/api/account/totp/setup', { method: 'POST', body: { currentPassword: password } });
      els.totpSetupPassword.value = '';
      state.totpPending = { secret: data.secret, otpauthUri: data.otpauthUri, qrReady: false };
      state.totpRecoveryCodes = data.recoveryCodes || [];
      els.totpSetupForm.hidden = true; els.totpEnrollCode.value = ''; els.totpEnrollError.hidden = true; renderTotpPanel(); els.totpEnrollCode.focus();
    } catch (err) {
      if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
      fail(err?.message || '获取验证器密钥失败');
    } finally { els.totpBeginBtn.disabled = false; }
  });
  els.totpEnrollForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = els.totpEnrollCode.value.replace(/\s+/g, '');
    const fail = (msg) => { els.totpEnrollError.hidden = false; els.totpEnrollError.textContent = msg; };
    if (!/^\d{6}$/.test(code)) return fail('请输入验证器当前的 6 位数字验证码。');
    els.totpEnrollError.hidden = true; els.totpConfirmBtn.disabled = true;
    try {
      const data = await api('/api/account/totp/enable', { method: 'POST', body: { code } });
      state.totpEnabled = data.enabled === true; state.totpPending = null; els.totpEnrollCode.value = ''; renderTotpPanel(); showToast('两步验证已启用，请妥善保存恢复码', { duration: 3600 });
    } catch (err) { fail(err?.message || '启用两步验证失败'); }
    finally { els.totpConfirmBtn.disabled = false; }
  });
  els.totpCancelBtn.addEventListener('click', () => { state.totpPending = null; state.totpRecoveryCodes = []; els.totpEnrollCode.value = ''; els.totpEnrollError.hidden = true; renderTotpPanel(); });
  els.totpCopySecret.addEventListener('click', async () => { if (!els.totpSecret.textContent) return; showToast(await copyText(els.totpSecret.textContent) ? '验证器密钥已复制，请勿发送给他人' : '复制失败，请手动选择密钥'); });
  els.totpDismissCodes.addEventListener('click', () => { state.totpRecoveryCodes = []; renderTotpPanel(); });
  els.totpManageBtn.addEventListener('click', () => { els.totpManageForm.hidden = !els.totpManageForm.hidden; els.totpManageError.hidden = true; if (!els.totpManageForm.hidden) els.totpManagePassword.focus(); });
  els.totpDisableBtn.addEventListener('click', async () => {
    const password = els.totpManagePassword.value; const code = els.totpManageCode.value.trim();
    const fail = (msg) => { els.totpManageError.hidden = false; els.totpManageError.textContent = msg; };
    if (!password || !code) return fail('请输入当前登录密码以及验证器验证码或恢复码。');
    if (!window.confirm('关闭后，新设备登录只需密码。确定验证并关闭两步验证吗？')) return;
    els.totpManageError.hidden = true; els.totpDisableBtn.disabled = true;
    try {
      const data = await api('/api/account/totp/disable', { method: 'POST', body: { currentPassword: password, code } });
      state.totpEnabled = data.enabled === true; state.totpRecoveryCodes = []; els.totpManagePassword.value = ''; els.totpManageCode.value = ''; els.totpManageForm.hidden = true; renderTotpPanel(); showToast('两步验证已关闭');
    } catch (err) { fail(err?.message || '关闭两步验证失败'); }
    finally { els.totpDisableBtn.disabled = false; }
  });
  els.totpRotateBtn.addEventListener('click', async () => {
    const password = els.totpManagePassword.value; const code = els.totpManageCode.value.trim();
    const fail = (msg) => { els.totpManageError.hidden = false; els.totpManageError.textContent = msg; };
    if (!password || !code) return fail('请输入当前登录密码以及验证器验证码或恢复码。');
    els.totpManageError.hidden = true; els.totpRotateBtn.disabled = true;
    try {
      const data = await api('/api/account/totp/recovery-codes', { method: 'POST', body: { currentPassword: password, code } });
      state.totpRecoveryCodes = data.recoveryCodes || []; els.totpManagePassword.value = ''; els.totpManageCode.value = ''; els.totpManageForm.hidden = true; renderTotpPanel(); showToast('恢复码已重新生成，旧恢复码全部失效', { duration: 3600 });
    } catch (err) { fail(err?.message || '重新生成恢复码失败'); }
    finally { els.totpRotateBtn.disabled = false; }
  });
  els.totpManageForm.addEventListener('submit', (e) => { e.preventDefault(); els.totpRotateBtn.click(); });
  els.changePasswordBtn.addEventListener('click', () => {
    els.passwordForm.hidden = !els.passwordForm.hidden;
    if (!els.passwordForm.hidden) els.currentPassword.focus();
  });
  els.cancelPasswordBtn.addEventListener('click', () => {
    els.passwordForm.reset();
    els.passwordForm.hidden = true;
    els.passwordError.hidden = true;
  });
  els.passwordForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = els.currentPassword.value;
    const newPassword = els.newPassword.value;
    const showPwdError = (text) => { els.passwordError.hidden = false; els.passwordError.textContent = text; };
    if (!currentPassword) return showPwdError('请输入当前密码。');
    if (newPassword.length < 8) return showPwdError('新密码至少需要 8 个字符。');
    if (newPassword !== els.confirmPassword.value) return showPwdError('两次输入的新密码不一致。');
    els.passwordError.hidden = true;
    els.savePasswordBtn.disabled = true;
    try {
      await api('/api/account/password', { method: 'POST', body: { currentPassword, newPassword } });
      els.passwordForm.reset();
      els.passwordForm.hidden = true;
      showToast('登录密码已修改，请妥善保管新密码');
    } catch (err) {
      if (['auth_failed', 'auth_required'].includes(err?.code)) { authLost(); return; }
      showPwdError(err?.message || '修改密码失败');
    } finally { els.savePasswordBtn.disabled = false; }
  });
  els.clearCacheBtn.addEventListener('click', () => {
    confirmButton(els.clearCacheBtn, '再点一次确认清除', async () => {
      resetConfirm(els.clearCacheBtn);
      try { localStorage.removeItem(LS.cache); } catch { /* ignore */ }
      for (const c of state.conversations) delete c.messages;
      state.conversations = state.conversations.map((c) => ({ ...c }));
      if (state.activeId) {
        state.activeId = null;
        closeSheet();
        renderAll();
        showToast('手机缓存已清除，电脑端日志未受影响');
        await loadConversationsFromServer();
      } else {
        saveCache();
        closeSheet();
        showToast('手机缓存已清除');
        await loadConversationsFromServer();
      }
    });
  });
  els.unpairBtn.addEventListener('click', () => {
    confirmButton(els.unpairBtn, '再点一次，确认退出登录', () => { resetConfirm(els.unpairBtn); logoutAccount(); });
  });
  els.toastAction.addEventListener('click', hideToast);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.token && state.booted) { refreshHealth({ manual: false }); reconcileGenerationSnapshot(); }
  });
  window.addEventListener('online', () => { if (state.token && state.booted) reconcileGenerationSnapshot(); });
  window.addEventListener('pageshow', () => { if (state.token && state.booted) reconcileGenerationSnapshot(); });
  setInterval(() => {
    if (!document.hidden && state.token && !state.isStreaming && state.booted) refreshHealth({ manual: false });
  }, 30_000);
}

// ============================ 启动 ============================
async function boot() {
  applyTheme();
  mountFirstRunNotice();
  bindEvents();
  updateSendState();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 仅 HTTPS/localhost 可用，失败不影响在线使用 */ });
  }
  const params = new URLSearchParams(location.search);
  const invitedCode = params.get('invite') || '';
  if (invitedCode) state.authMode = 'register';
  // 初始化探测异步进行，绝不阻塞缓存外壳首屏。全新主机稍后切换为创建管理员；已安装 PWA 无网络时仍立即显示缓存的登录/应用外壳。
  const setupProbe = fetch('/api/setup/status', { cache: 'no-store' }).then((r) => r.json()).catch(() => null);
  const applySetupMode = (info) => {
    if (!info?.needsSetup) return false;
    let token = ''; const match = /[#&]bootstrap=([^&]+)/.exec(location.hash || ''); if (match) { try { token = decodeURIComponent(match[1]); } catch { token = ''; } }
    state.bootstrapToken = token; state.setupCanCreate = !!info.local || !!token;
    if (match) { try { history.replaceState(null, '', location.pathname + location.search); } catch { /* ignore */ } }
    showAuthView('', 'setup'); return true;
  };
  if (!state.token) {
    if (window.FufuNative && typeof window.FufuNative.getCredentialId === 'function') {
      let credentialId = ''; try { credentialId = String(window.FufuNative.getCredentialId() || ''); } catch { credentialId = ''; }
      if (credentialId) { autoLoginWithNativeTrustedDevice(); return; }
    }
    showAuthView('', state.authMode);
    if (invitedCode) els.authInvite.value = formatInviteDisplay(invitedCode);
    setupProbe.then((info) => { if (!state.token) applySetupMode(info); });
    return;
  }
  loadCache();
  state.selectedModelId = getActive()?.modelId || null;
  try {
    const me = await api('/api/me');
    state.health = 'ready';
    applyMe(me);
    updateConnFromModels();
    renderAll();
    showApp();
    state.booted = true;
    await loadConversationsFromServer();
    await reconcileGenerationSnapshot();
  } catch (err) {
    if (['auth_failed', 'auth_required', 'device_auth_required', 'device_auth_failed', 'admin_trusted_device_required'].includes(err?.code)) {
      authLost();
    } else {
      setConnection('offline', '电脑离线');
      showOffline();
    }
  }
}

boot();

// 摘要编辑弹层：独立控件，不依赖单行 window.prompt；关闭时保留未保存文本直到用户确认。
for (const [id, event, handler] of [['memoryEditorInput', 'input', updateMemoryEditor], ['memoryEditorText', 'input', updateMemoryEditor], ['memoryEditorReset', 'click', () => { const n = memoryEditorNodes(); n.input.value = memoryEditorInitial; setMemoryEditorError(''); updateMemoryEditor(); n.input.focus(); }], ['memoryEditorCancel', 'click', () => closeMemoryEditor(false)], ['memoryEditorClose', 'click', () => closeMemoryEditor(false)], ['memoryEditorOverlay', 'click', () => closeMemoryEditor(false)], ['memoryEditorSave', 'click', saveMemoryEditor]]) { const el = document.getElementById(id); if (el) el.addEventListener(event, handler); }
document.addEventListener('keydown', (event) => { if (event.key !== 'Escape') return; const n = memoryEditorNodes(); if (!n.dialog || n.dialog.hidden) return; event.preventDefault(); closeMemoryEditor(false); });

document.getElementById('thinkingToggle')?.addEventListener('click', () => { const model = activeModel(); if (!model?.thinkingControl) return; state.thinkingDeep = !state.thinkingDeep; updateSendState(); try { showToast(state.thinkingDeep ? '深度思考已开启：本轮按模型配置的强思考参数请求，可能更慢并消耗更多 tokens' : '深度思考已关闭：本轮使用默认思考参数'); } catch { /* ignore */ } });

const generatedImageUrls = new Map();
async function hydrateGeneratedImages(root) { for (const img of root.querySelectorAll('img[data-fufu-image]')) { const id=img.dataset.fufuImage; if(!id||img.dataset.loadingStarted)continue; img.dataset.loadingStarted='1'; try{let url=generatedImageUrls.get(id);if(!url){const r=await fetch('/api/images/'+encodeURIComponent(id),{headers:{Authorization:'Bearer '+state.token}});if(!r.ok)throw new Error('image '+r.status);url=URL.createObjectURL(await r.blob());generatedImageUrls.set(id,url);}img.src=url;img.closest('.generated-image-open')?.setAttribute('data-src',url);}catch{img.alt='图片暂时无法读取';} } }
document.addEventListener('click',e=>{const b=e.target.closest?.('.generated-image-open');if(!b||!b.dataset.src)return;const w=window.open(b.dataset.src,'_blank','noopener');if(!w)showToast('请允许弹出窗口以查看大图');});
