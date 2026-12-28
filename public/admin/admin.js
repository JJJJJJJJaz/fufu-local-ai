import { renderMarkdown, escapeHtml } from '/markdown.js';
import { mountFirstRunNotice } from '/notice.js';
import { createOnboarding } from '/admin/onboarding.js';
import qrcode from '../vendor/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const esc = (v) => escapeHtml(v ?? '');
const ADMIN_TOKEN_KEY = 'jinshan.admin.token';
let adminToken = '';
try { adminToken = sessionStorage.getItem(ADMIN_TOKEN_KEY) || ''; } catch { /* sessionStorage unavailable */ }
// start.ps1 会把一次性管理密钥放在 URL fragment（不会发送给服务器或写入访问日志），
// 这里读出后立刻从地址栏抹掉，仅保留在当前控制台窗口的 sessionStorage。
try {
  const tokenMatch = /[#&]token=([^&]+)/.exec(location.hash || '');
  if (tokenMatch) {
    adminToken = decodeURIComponent(tokenMatch[1]);
    sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken);
    history.replaceState(null, '', location.pathname + location.search);
  }
} catch { /* ignore */ }
const nf = new Intl.NumberFormat('en-US');
const fmtNum = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—' : nf.format(Number(n)));
const fmtCompact = (n) => {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 10_000) return (n / 1000).toFixed(n >= 100_000 ? 0 : 1).replace(/\.0$/, '') + 'k';
  return fmtNum(n);
};
const pad = (n) => String(n).padStart(2, '0');
function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtClock(ts) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function fmtDay(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function fmtAgo(ts) {
  if (!ts) return '从未';
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 172_800_000) return '昨天';
  return `${Math.floor(diff / 86_400_000)} 天前`;
}
function fmtUptime(ms) {
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec} 秒`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} 小时 ${min % 60} 分钟`;
  return `${Math.floor(h / 24)} 天 ${h % 24} 小时`;
}

const ICON = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M4 11a8 8 0 0 1 14-4.5L20 8M20 4v4h-4M20 13a8 8 0 0 1-14 4.5L4 16m0 4v-4h4"/></svg>',
  copy: '<svg viewBox="0 0 24 24"><rect x="8" y="8" width="11" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  warn: '<svg viewBox="0 0 24 24"><path d="M12 8v5m0 3.3v.2M10.3 4.2 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><rect x="7" y="2.8" width="10" height="18.4" rx="2.6"/><path d="M10.5 18.4h3M10 6h4"/></svg>',
  local: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="11" rx="2"/><path d="M8 20h8m-4-4v4"/></svg>',
  cloud: '<svg viewBox="0 0 24 24"><path d="M7 18h10a4 4 0 0 0 .7-7.9A6 6 0 0 0 6.2 9.4 4.4 4.4 0 0 0 7 18Z"/></svg>',
  chat: '<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8A2.5 2.5 0 0 1 17.5 16H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z"/><path d="M8 8h8M8 11.5h5"/></svg>',
  tokens: '<svg viewBox="0 0 24 24"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="m4 7.5 8 4.5 8-4.5M12 12v9"/></svg>',
  message: '<svg viewBox="0 0 24 24"><path d="M5 5h14v11H9l-4 3V5Z"/></svg>',
  users: '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-5.6 6-5.6s6 2.3 6 5.6M16 4.8a3 3 0 0 1 0 5.8m1.2 4c2.3.5 3.8 2.4 3.8 5.4"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 3v12m-4.5-4.5L12 15l4.5-4.5M4 20h16"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="m4 20 4.5-1 10-10-3.5-3.5-10 10L4 20Zm10-13 3.5 3.5"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4.5h6V7"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3 5 6v5c0 4.4 2.8 8.4 7 10 4.2-1.6 7-5.6 7-10V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>',
  mountain: '<svg viewBox="0 0 48 48"><circle cx="29" cy="16" r="7.5"/><path d="M5 38 18 20l8 11 6-7 11 14Z"/></svg>',
  empty: '<svg viewBox="0 0 24 24"><rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 10h8M8 14h5"/></svg>'
};

const VIEW_META = {
  overview: { kicker: 'OVERVIEW', title: '总览' },
  devices: { kicker: 'ACCOUNTS & DEVICES', title: '账户与设备' },
  models: { kicker: 'MODELS', title: '模型' },
  conversations: { kicker: 'TRANSCRIPTS', title: '对话记录' },
  logs: { kicker: 'EVENT LOG', title: '使用日志' },
  settings: { kicker: 'SETTINGS', title: '设置与连接' },
  about: { kicker: 'ABOUT', title: '关于芙芙' }
};

const state = {
  view: 'overview',
  overview: null,
  models: [],
  accounts: [],
  invitations: [],
  backups: [],
  adminDevices: [],
  adminDevicePolicy: null,
  adminPairing: null,
  lastRestore: null,
  guiRestoreAvailable: false,
  restoreBusy: false,
  devices: [],
  conversations: [],
  convDetail: null,
  selectedConvId: null,
  events: [],
  logFilter: 'all',
  convQuery: '',
  accountEditBusy: null,
  testResults: {},
  testing: null,
  modelScan: null,
  modelScanning: false,
  modelScanError: '',
  imageConfig: null,
  modal: null,
  loading: true,
  refreshing: false,
  dataEpoch: 0,
  funnelBusy: false
};

const els = {
  viewRoot: $('viewRoot'), modalRoot: $('modalRoot'), toast: $('toast'), toastText: $('toastText'),
  sectionKicker: $('sectionKicker'), sectionTitle: $('sectionTitle'), tailscalePill: $('tailscalePill'), tailscalePillText: $('tailscalePillText'),
  hostName: $('hostName'), hostPort: $('hostPort'), sideVersion: $('sideVersion'), refreshBtn: $('refreshBtn')
};

const onboarding = createOnboarding({
  api, refreshData, toast, copyText,
  getOverview: () => state.overview,
  getModels: () => state.models,
  getAccounts: () => state.accounts,
  onFinished: () => renderView()
});

let toastTimer = null;
function toast(text) {
  clearTimeout(toastTimer);
  els.toastText.textContent = text;
  els.toast.hidden = false;
  // 重新触发入场动画
  els.toast.style.animation = 'none';
  void els.toast.offsetWidth;
  els.toast.style.animation = '';
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2700);
}

async function api(pathname, { method = 'GET', body } = {}) {
  const headers = {};
  if (adminToken) headers['X-Admin-Token'] = adminToken;
  const opts = { method, headers };
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(pathname, opts); } catch { throw new Error('无法连接电脑端服务，请确认服务仍在运行。'); }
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

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fallthrough */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.top = '0';
    document.body.appendChild(ta); ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  } catch { return false; }
}

function updateChrome() {
  const meta = VIEW_META[state.view];
  els.sectionKicker.textContent = meta.kicker;
  els.sectionTitle.textContent = meta.title;
  for (const btn of document.querySelectorAll('.nav-item')) btn.classList.toggle('active', btn.dataset.view === state.view);
  if (!state.overview) return;
  const ov = state.overview;
  els.hostName.textContent = ov.server.name;
  els.hostPort.textContent = `:${location.port || '8787'}`;
  els.sideVersion.textContent = 'v' + ov.app.version;
  const ts = ov.tailscale || {};
  if (ts.funnelActive && ts.online) {
    els.tailscalePill.className = 'pill ok';
    els.tailscalePillText.textContent = 'Funnel 公网已开启';
  } else if (ts.url && ts.online) {
    els.tailscalePill.className = 'pill warn';
    els.tailscalePillText.textContent = 'Tailscale 在线 · Funnel 未开启';
  } else if (ts.available) {
    els.tailscalePill.className = 'pill warn';
    els.tailscalePillText.textContent = 'Tailscale 未登录';
  } else {
    els.tailscalePill.className = 'pill neutral';
    els.tailscalePillText.textContent = 'Tailscale 未检测到';
  }
}

function armButton(btn, armedLabel, action) {
  if (btn.classList.contains('armed')) {
    clearTimeout(btn._armTimer);
    btn.classList.remove('armed');
    btn.innerHTML = btn._origHtml || '';
    action();
    return;
  }
  btn._origHtml = btn.innerHTML;
  btn.textContent = armedLabel;
  btn.classList.add('armed');
  btn._armTimer = setTimeout(() => {
    if (btn.isConnected) { btn.classList.remove('armed'); btn.innerHTML = btn._origHtml || ''; }
  }, 3300);
}
function showConfirm({ title, detail, confirmLabel = '确认删除', onConfirm }) {
  state.modal = { type: 'confirm', title, detail, confirmLabel, onConfirm, busy: false };
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><div class="modal confirm-modal" role="alertdialog" aria-modal="true" aria-labelledby="confirmDialogTitle" aria-describedby="confirmDialogDetail"><div class="modal-head"><div><p class="modal-kicker danger-kicker">CONFIRM ACTION</p><h2 id="confirmDialogTitle">${esc(title)}</h2></div><button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="取消并关闭">${ICON.x}</button></div><div class="modal-body"><p id="confirmDialogDetail" class="confirm-detail">${esc(detail)}</p><p class="confirm-error" role="alert" data-confirm-error hidden></p></div><div class="confirm-actions"><button class="btn ghost" type="button" data-action="confirm-cancel">取消</button><button class="btn danger" type="button" data-action="confirm-accept">${esc(confirmLabel)}</button></div></div></div>`;
  els.modalRoot.querySelector('[data-action="confirm-cancel"]')?.focus();
}
async function acceptConfirm(btn) {
  const m = state.modal; if (!m || m.type !== 'confirm' || m.busy || typeof m.onConfirm !== 'function') return;
  m.busy = true; const cancel = els.modalRoot.querySelector('[data-action="confirm-cancel"]'); const errEl = els.modalRoot.querySelector('[data-confirm-error]');
  if (cancel) cancel.disabled = true; if (btn) { btn.disabled = true; btn.textContent = '正在处理…'; } if (errEl) errEl.hidden = true;
  try { await m.onConfirm(); if (state.modal === m) closeModal(); }
  catch (err) { m.busy = false; if (state.modal !== m) return; if (btn) { btn.disabled = false; btn.textContent = m.confirmLabel; } if (cancel) cancel.disabled = false; if (errEl) { errEl.hidden = false; errEl.textContent = err?.message || '操作失败，请稍后重试。'; } }
}

// ============================ 数据加载 ============================
function renderAdminLock(message = '') {
  els.viewRoot.innerHTML = `<div class="lock-screen"><div class="card lock-card">
    <div class="lock-icon">${ICON.shield}</div>
    <p class="modal-kicker">ADMIN ACCESS · LOCAL ONLY</p>
    <h2>需要电脑端管理密钥</h2>
    <p class="lock-lead">这是芙芙电脑端控制台。管理密钥在首次启动时随机生成，只保存在这台电脑的 <span class="mono">data/admin-token.txt</span> 中；模型 API Key 与手机账户登录令牌不能用来登录控制台。</p>
    <div class="note-box spaced"><b>最简单的方式：</b>关闭此窗口，重新双击「启动芙芙.cmd」。启动器会自动带上管理密钥并在独立窗口为你解锁。</div>
    <form id="unlockForm" class="lock-form" autocomplete="off">
      <div class="field"><label for="adminTokenInput">管理密钥</label><input id="adminTokenInput" name="token" type="password" autocomplete="current-password" placeholder="粘贴 data/admin-token.txt 里的密钥" required></div>
      <button class="btn primary" type="submit">${ICON.shield}解锁控制台</button>
    </form>
    <p class="lock-error" data-lock-error ${message ? '' : 'hidden'}>${esc(message)}</p>
  </div></div>`;
  setTimeout(() => $('adminTokenInput')?.focus(), 40);
}

async function refreshData({ silent = false, withDetail = false } = {}) {
  if (state.refreshing) {
    if (silent) return;
    while (state.refreshing) await new Promise((r) => setTimeout(r, 25));
  }
  state.refreshing = true;
  const epoch = state.dataEpoch;
  try {
    const q = state.view === 'conversations' ? state.convQuery : '';
    const [overview, modelsRes, devicesRes, convRes, eventsRes, accountsRes, invitationsRes, backupsRes, adminDevicesRes, imageRes] = await Promise.all([
      api('/api/admin/overview'),
      api('/api/admin/models'),
      api('/api/admin/devices'),
      api('/api/admin/conversations' + (q ? `?q=${encodeURIComponent(q)}` : '')),
      api('/api/admin/events?limit=300'),
      api('/api/admin/accounts'),
      api('/api/admin/invitations'),
      api('/api/admin/backups'),
      api('/api/admin/admin-devices'),
      api('/api/admin/image-config')
    ]);
    // 数据清理等破坏性操作会递增 epoch；已经过期的在途响应不得把旧数据写回来。
    if (epoch !== state.dataEpoch) return;
    state.overview = overview;
    state.models = modelsRes.models || [];
    state.accounts = accountsRes.accounts || [];
    state.invitations = invitationsRes.invitations || [];
    state.devices = devicesRes.devices || [];
    state.conversations = convRes.conversations || [];
    state.events = eventsRes.events || [];
    state.backups = backupsRes.backups || [];
    state.adminDevices = adminDevicesRes.devices || [];
    state.adminDevicePolicy = adminDevicesRes;
    state.imageConfig = imageRes;
    state.lastRestore = backupsRes.lastRestore || null;
    state.guiRestoreAvailable = !!backupsRes.guiRestoreAvailable;
    state.loading = false;
    updateChrome();
    if (state.view === 'conversations') {
      if (state.selectedConvId && !state.conversations.some((c) => c.id === state.selectedConvId) && !state.convQuery) {
        // 选中的对话已被电脑端清理
        if (state.convDetail && state.convDetail.conversation.id === state.selectedConvId) { state.selectedConvId = null; state.convDetail = null; }
      }
      if (!state.selectedConvId && state.conversations.length) {
        state.selectedConvId = state.conversations[0].id;
        if (!silent) await loadConvDetail(state.selectedConvId);
      }
      if (state.selectedConvId && (!state.convDetail || state.convDetail.conversation.id !== state.selectedConvId || withDetail)) {
        await loadConvDetail(state.selectedConvId);
      }
    }
    if (!silent) renderView();
    else applySilentRefresh();
  } catch (err) {
    if (epoch !== state.dataEpoch) return;
    if (err?.code === 'admin_auth_required' || err?.status === 401) {
      state.loading = false;
      adminToken = '';
      try { sessionStorage.removeItem(ADMIN_TOKEN_KEY); } catch { /* ignore */ }
      state.overview = null;
      renderAdminLock(err.message || '需要电脑端管理密钥。');
      return;
    }
    if (!silent) toast(err?.message || '刷新失败');
    if (state.loading) {
      state.loading = false;
      els.viewRoot.innerHTML = `<div class="card empty-state">${ICON.warn}<strong>无法读取控制台数据</strong>${esc(err?.message || '请确认服务仍在运行')}<div class="mt-14"><button class="btn soft" data-action="refresh-data" type="button">${ICON.refresh}重试</button></div></div>`;
    }
  } finally {
    state.refreshing = false;
  }
}

function isEditing() {
  const a = document.activeElement;
  return !!a && els.viewRoot.contains(a) && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName);
}

// 静默轮询只做局部更新，绝不重建当前页面：
// - 总览 / 模型 / 手机 / 设置保持原 DOM 不动（顶栏状态仍由 updateChrome 更新）
// - 使用日志页只有出现新事件时才替换日志卡片，让新日志自然追加，不产生整页闪烁
function applySilentRefresh() {
  if (state.modal || isEditing()) return;
  if (state.view !== 'logs') return;
  const current = els.viewRoot.querySelector('.logs-card');
  if (!current) return;
  const sig = state.events.map((e) => e.id).join(',');
  if (sig === state.renderedLogsSig) return;
  const temp = document.createElement('div');
  temp.innerHTML = logsHtml();
  const fresh = temp.querySelector('.logs-card');
  if (fresh) {
    current.replaceWith(fresh);
    state.renderedLogsSig = sig;
  }
}

async function loadConvDetail(id) {
  try {
    const data = await api(`/api/admin/conversations/${encodeURIComponent(id)}`);
    state.convDetail = data;
  } catch (err) {
    state.convDetail = null;
    if (!/不存在/.test(err.message)) toast(err.message || '读取对话失败');
  }
}

async function setView(view) {
  if (!VIEW_META[view]) return;
  closeModal();
  state.view = view;
  state.logFilter = state.logFilter || 'all';
  updateChrome();
  if (view === 'conversations') {
    if (!state.selectedConvId && state.conversations.length) {
      state.selectedConvId = state.conversations[0].id;
      await loadConvDetail(state.selectedConvId);
    } else if (state.selectedConvId && !state.convDetail) {
      await loadConvDetail(state.selectedConvId);
    }
  }
  renderView();
  if (view === 'conversations' && !state.conversations.length) refreshData({ silent: true });
}

// ============================ 视图：总览 ============================
function heroArt() {
  return `<svg viewBox="0 0 260 160" aria-hidden="true">
            <defs><linearGradient id="hvSun" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8be9ff"/><stop offset="1" stop-color="#2aa9ee"/></linearGradient></defs>
    <circle class="hv-orbit" cx="130" cy="74" r="56"/><circle class="hv-orbit dash" cx="130" cy="74" r="76"/><circle class="hv-orbit" cx="130" cy="74" r="95" opacity=".45"/>
    <circle class="hv-sun" cx="130" cy="67" r="36"/>
    <path class="hv-back" d="M2 146 58 86l34 27 44-55 47 57 31-29 42 38v22Z"/>
    <path class="hv-mid" d="M0 150 45 119l37 16 44-41 37 33 42-24 55 33v14Z"/>
    <path class="hv-front" d="M0 160 36 141l48 11 45-23 44 21 39-12 48 15v7Z"/>
    <circle class="hv-star" cx="43" cy="38" r="2"/><circle class="hv-star" cx="213" cy="48" r="1.6"/><circle class="hv-star" cx="190" cy="23" r="1.2"/>
  </svg>`;
}

function overviewHtml() {
  const ov = state.overview;
  const u = ov.usage;
  const recent = state.events.slice(0, 6);
  const enabledModels = state.models.filter((m) => m.enabled).length;
  const hasKeyModels = state.models.filter((m) => m.enabled && m.hasApiKey).length;
  return `<div class="page-fade">
    ${ov.onboarding?.defaultAdminPending ? `<div class="onboarding-warning" role="status">${ICON.shield}<div><strong>管理员仍在使用公开的初始密码</strong><span>在把手机入口开放到公网之前，请先运行首次配置向导修改密码并检查模型。</span></div><button class="btn primary small" type="button" data-action="open-onboarding">打开配置向导</button></div>` : ''}
    <section class="hero-card">
      <div class="hero-copy">
        <p class="eyebrow">YOUR PRIVATE AI · RUNNING LOCALLY</p>
        <h1 class="hero-title">你的本地 AI，<br><span>正在这台电脑上待命。</span></h1>
        <p class="hero-desc">手机只是网页窗口，推理和记录都留在你手里。在这里配置可用模型、管理账户与本机邀请码，并查看每一段来自手机的对话与用量。</p>
        <div class="hero-actions">
          <button class="btn primary" type="button" data-view="devices">${ICON.phone}账户与邀请码</button>
          <button class="btn ghost" type="button" data-view="models">${ICON.spark}管理模型</button>
          <button class="btn ghost" type="button" data-view="conversations">${ICON.chat}查看对话</button>
        </div>
        <div class="hero-foot">
          <span>网关已运行 <b>${fmtUptime(ov.server.uptimeMs)}</b></span>
          <span>已开放模型 <b>${enabledModels} / ${state.models.length}</b></span>
          <span>端口 <b>127.0.0.1:${location.port || '8787'}</b></span>
        </div>
      </div>
      <div class="hero-visual">${heroArt()}</div>
    </section>

    <section class="metric-grid">
      <div class="metric-card accent"><div class="metric-head"><span class="metric-icon">${ICON.users}</span>已登录设备</div><div class="metric-value">${fmtNum(ov.counts.devices)}<small>台</small></div><div class="metric-foot">${fmtNum(ov.counts.accounts || 0)} 个账户 · ${ov.counts.revoked ? `${ov.counts.revoked} 台已撤销` : '网页登录后自动绑定账户'}</div></div>
      <div class="metric-card"><div class="metric-head"><span class="metric-icon">${ICON.chat}</span>对话总数</div><div class="metric-value">${fmtNum(ov.counts.conversations)}<small>段</small></div><div class="metric-foot">${ov.lastActivityAt ? `最近活动 ${fmtAgo(ov.lastActivityAt)}` : '等待第一条手机提问'}</div></div>
      <div class="metric-card gold"><div class="metric-head"><span class="metric-icon">${ICON.message}</span>用户消息</div><div class="metric-value">${fmtNum(ov.counts.userMessages)}<small>条</small></div><div class="metric-foot">${ov.counts.replies} 轮回答已记录</div></div>
      <div class="metric-card moss"><div class="metric-head"><span class="metric-icon">${ICON.tokens}</span>累计 tokens</div><div class="metric-value">${fmtCompact(u.total)}</div><div class="metric-foot">输入 ${fmtCompact(u.prompt)} · 输出 ${fmtCompact(u.completion)} · 缓存 ${fmtCompact(u.cached)}</div></div>
    </section>

    <div class="overview-grid">
      <section class="card">
        <div class="panel-head"><h3>可用模型<span class="sub">${enabledModels} 个已开放给手机</span></h3><button class="panel-link" type="button" data-view="models">管理模型 →</button></div>
        <div class="model-mini-list">
          ${state.models.length ? state.models.map((m) => {
            const good = m.enabled && m.hasApiKey;
            const cls = !m.enabled ? 'off' : (m.hasApiKey ? 'ok' : 'warn');
            return `<div class="model-mini">
              <span class="model-mini-icon">${m.kind === 'local' ? ICON.local : ICON.cloud}</span>
              <div class="model-mini-copy">
                <div class="model-mini-name">${esc(m.name)} <span class="badge ${m.kind === 'local' ? 'local' : 'third'}">${m.kind === 'local' ? '本机' : '第三方'}</span>${m.isDefault ? '<span class="badge default">默认</span>' : ''}</div>
                <div class="model-mini-model">${esc(m.model)}</div>
              </div>
              <div class="model-mini-side"><b><span class="dot-status ${cls}"></span> ${!m.enabled ? '未开放' : (good ? '就绪' : '待配置密钥')}</b>${fmtCompact(m.contextWindow)} 上下文</div>
            </div>`;
          }).join('') : '<div class="empty-state">还没有配置模型。</div>'}
        </div>
      </section>
      <section class="card">
        <div class="panel-head"><h3>最近动态<span class="sub">来自手机与电脑端</span></h3><button class="panel-link" type="button" data-view="logs">全部日志 →</button></div>
        <div class="activity-list">
          ${recent.length ? recent.map((e) => `<div class="activity-row"><span class="activity-indicator ${e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : ''}"></span><div class="activity-main"><div class="activity-text">${esc(e.message)}</div><div class="activity-meta">${e.deviceName ? `<span class="device-name">${esc(e.deviceName)}</span><span>·</span>` : ''}<span>${fmtAgo(e.ts)}</span><span>·</span><span>${fmtClock(e.ts)}</span></div></div></div>`).join('') : '<div class="empty-state">还没有活动记录。<br>绑定手机并完成第一段对话后，这里会出现动态。</div>'}
        </div>
      </section>
    </div>

    ${ov.counts.devices === 0 ? `<section class="guide-card">
      <div class="guide-icon">${ICON.spark}</div>
      <div><h3 class="guide-title">第一次使用？按这三步把账户接进来</h3><p class="guide-text"><b>①</b> 在「模型」里配置你的本地或第三方模型地址并填好 API Key。&nbsp; <b>②</b> 在「设置与连接」开启 Tailscale Funnel，手机网页会得到一个免 VPN 的公网 HTTPS 地址。&nbsp; <b>③</b> 到「账户与设备」生成本机邀请码，发给对方在手机网页用用户名 + 密码 + 邀请码注册；或先用初始管理员账户登录并尽快修改账户与密码。</p></div>
    </section>` : ''}
    <div class="onboarding-entry"><button class="btn ghost small" type="button" data-action="open-onboarding">${ICON.spark}重新打开配置向导</button><span>修改管理员密码 · 连接并测试模型 · 配置手机入口二维码</span></div>
  </div>`;
}

// ============================ 视图：账户与设备 ============================
function adminInviteStatus(inv) {
  return inv.status === 'active' ? '可使用' : inv.status === 'used' ? '已使用' : inv.status === 'revoked' ? '已撤销' : '已过期';
}
function devicesHtml() {
  const now = Date.now();
  const ts = state.overview.tailscale || {};
  const remoteReady = !!(state.overview.server.publicUrl || (ts.url && ts.online && ts.funnelActive));
  const devices = state.devices;
  const accounts = state.accounts;
  const invitations = state.invitations;
  const activeDevices = devices.filter((d) => d.revokedAt === null).length;
  const activeInvites = invitations.filter((i) => i.active).length;
  const activeAdmins = accounts.filter((a) => a.role === 'admin' && a.disabledAt === null).length;
  return `<div class="page-fade">
    <div class="accounts-layout">
      <div class="account-stack">
        <section class="card invite-admin-card">
          <div class="panel-head"><div><p class="pair-kicker">INVITE · BOUND TO THIS PC</p><h3>本机邀请码 <span class="count-badge">${activeInvites} 个可用</span></h3></div><span class="sub">仅电脑端与本机管理员账户可生成</span></div>
          <p class="admin-lead">注册必须填写邀请码。邀请码<b>只对这台电脑有效</b>，复制到其他电脑实例不能使用；每个码仅可成功注册一次。发给对方后，在手机浏览器打开芙芙，使用「用邀请码注册」填写用户名、密码和邀请码。</p>
          <div class="admin-invite-create">
            <select id="adminInviteTtl" aria-label="邀请码有效期"><option value="60">1 小时内有效</option><option value="1440" selected>24 小时内有效</option><option value="10080">7 天内有效</option></select>
            <button class="btn primary" type="button" data-action="new-invite">${ICON.plus}生成新邀请码</button>
          </div>
          ${!remoteReady ? `<div class="banner warn spaced">${ICON.warn}<span>当前未检测到公网访问地址，生成的邀请码仍只在这台电脑有效；手机需要能访问电脑网页（本机或 Funnel）才能注册。请先到「设置与连接」开启 Funnel。</span></div>` : ''}
          <div class="admin-invite-list">
            ${invitations.length ? invitations.slice(0, 12).map((inv) => `<div class="admin-invite-row ${inv.status}">
              <div class="admin-invite-code"><strong>${esc(inv.displayCode)}</strong><span class="status-chip ${inv.active ? 'online' : 'revoked'}">${adminInviteStatus(inv)}</span></div>
              <div class="admin-invite-meta">${esc(inv.createdByName || (inv.createdByType === 'desktop' ? '电脑端' : '管理员'))} 生成 · ${inv.usedAt ? `由「${esc(inv.usedByUsername || '新账户')}」使用` : `到期 ${fmtDateTime(inv.expiresAt)}`}</div>
              <div class="admin-invite-actions">${inv.active ? `<button class="btn ghost small" type="button" data-action="copy-invite" data-code="${esc(inv.displayCode)}">${ICON.copy}复制</button><button class="btn danger-ghost small" type="button" data-action="revoke-invite" data-code="${esc(inv.code)}">撤销</button>` : ''}</div>
            </div>`).join('') : '<div class="empty-state compact">还没有邀请码。点击上方按钮生成第一个本机邀请码。</div>'}
          </div>
        </section>

        <section class="card accounts-card">
          <div class="panel-head"><h3>账户<span class="count-badge">${accounts.length}</span></h3><span class="sub">电脑端可设置角色、重置密码或永久删除账户</span></div>
          <div class="account-list">
            ${accounts.map((a) => {
              const lastAdmin = a.role === 'admin' && a.disabledAt === null && activeAdmins <= 1;
              return `<div class="account-row">
              <span class="account-avatar">${esc([...(a.username || '近')][0].toUpperCase())}</span>
              <div class="account-main">
                <div class="account-name-line"><strong>${esc(a.username)}</strong><span class="badge ${a.role === 'admin' ? 'default' : ''}">${a.role === 'admin' ? '管理员' : '普通账户'}</span></div>
                <div class="account-meta">创建于 ${fmtDateTime(a.createdAt)} · 最近登录 ${fmtAgo(a.lastLoginAt)} · ${fmtNum(a.activeDeviceCount)} 台在线设备 · ${fmtNum(a.conversationCount)} 段对话</div>
              </div>
              <div class="account-actions">
                <button class="btn ghost small" type="button" data-action="edit-account" data-id="${esc(a.id)}">${ICON.edit}编辑</button>
                <button class="btn danger-ghost small" type="button" data-action="delete-account" data-id="${esc(a.id)}" ${lastAdmin ? 'disabled title="至少保留一名可用管理员"' : 'title="永久删除账户及其数据"'}>${ICON.trash}删除</button>
              </div>
            </div>`;
            }).join('')}
          </div>
          <div class="note-box spaced-sm">管理员可以在手机端生成邀请码，但手机端管理员只能删除普通账户，不能删除任何管理员；<b>只有电脑端可以删除管理员账户</b>，且系统始终至少保留一名可用管理员。删除账户不可撤销，请先确认重要对话已导出。</div>
        </section>
      </div>

      <section class="card panel-card devices-card">
        <div class="panel-head"><h3>已绑定设备<span class="count-badge">${activeDevices}</span></h3><span class="sub">${devices.length ? `共 ${devices.length} 条会话设备记录` : ''}</span></div>
        <div class="device-list">
          ${devices.length ? devices.map((d) => {
            const revoked = d.revokedAt !== null;
            const online = !revoked && d.lastSeenAt && (now - d.lastSeenAt < 75_000);
            const status = revoked ? '<span class="status-chip revoked">已撤销</span>' : (online ? '<span class="status-chip online">在线</span>' : '<span class="status-chip offline">离线</span>');
            return `<div class="device-row ${revoked ? 'revoked' : ''}">
              <div class="device-avatar">${ICON.phone}</div>
              <div class="device-main">
                <div class="device-name-line"><span class="device-name">${esc(d.name)}</span>${status}</div>
                <div class="device-sub">账户 <b class="device-account">${esc(d.accountUsername || '未归属')}</b>${d.accountRole === 'admin' ? ' · 管理员' : ''}<br>登录于 ${fmtDateTime(d.createdAt)} · 最近活跃 <b>${fmtAgo(d.lastSeenAt)}</b> · <span class="mono">${esc(d.id)}</span></div>
              </div>
              <div class="device-stats">
                <div class="device-stat"><span>账户对话</span><strong>${fmtNum(d.conversationCount)}</strong></div>
                <div class="device-stat"><span>累计 tokens</span><strong>${fmtCompact(d.totalTokens)}</strong></div>
              </div>
              <div class="device-actions">
                ${revoked ? '' : `<button class="btn danger-ghost small" type="button" data-action="revoke-device" data-id="${esc(d.id)}">撤销</button>`}
                <button class="btn danger-ghost small purge" type="button" data-action="purge-device" data-id="${esc(d.id)}" title="删除设备登录记录；账户的聊天历史不会删除">删除</button>
              </div>
            </div>`;
          }).join('') : `<div class="empty-state">${ICON.phone}<strong>还没有设备登录</strong>在手机网页用账户登录后，会自动把当前设备绑定到该账户。<br>删除设备只撤销该设备的访问，不会删除账户的聊天记录。</div>`}
        </div>
      </section>
    </div>
  </div>`;
}

// ============================ 视图：模型 ============================
async function scanLocalModels() {
  if (state.modelScanning) return;
  state.modelScanning = true; state.modelScanError = ''; state.modelScan = null;
  if (state.view === 'models') renderView();
  try {
    const data = await api('/api/admin/onboarding/discover-local-models');
    state.modelScan = Array.isArray(data.candidates) ? data.candidates : [];
  } catch (err) { state.modelScanError = err?.message || '扫描本机模型失败'; }
  finally { state.modelScanning = false; if (state.view === 'models') renderView(); }
}
function modelScanHtml() {
  if (state.modelScanning) return `<section class="card model-scan-panel" aria-live="polite"><div class="loading-state compact"><span class="loading-ring"></span><p>正在扫描本机常见模型服务与已保存的本机地址…</p></div></section>`;
  if (state.modelScanError) return `<section class="card model-scan-panel" role="alert"><strong>扫描失败：${esc(state.modelScanError)}</strong><p>可重试扫描，或使用右上角“添加模型”手动填写。</p></section>`;
  if (!Array.isArray(state.modelScan)) return '';
  const found = state.modelScan.filter((c) => c.reachable && c.models.length);
  const unreachable = state.modelScan.filter((c) => !c.reachable);
  return `<section class="card model-scan-panel" aria-live="polite">
    <div class="model-scan-head"><div><strong>本机扫描结果</strong><p>只探测本机常见端口与你已保存的本机模型地址；不会扫描硬盘、下载或启动模型。发现 ${found.length} 个可用服务。</p></div><button class="btn ghost small" type="button" data-action="scan-local-models">${ICON.refresh}重新扫描</button></div>
    ${found.length ? found.map((c) => `<div class="model-scan-service"><div class="model-scan-service-title"><strong>${esc(c.name)}</strong><code>${esc(c.baseUrl)}</code><span class="badge local">${c.authenticated ? '已使用主机端保存的密钥' : '公开探测'}</span></div><div class="model-scan-models">${c.models.map((id) => { const existing = state.models.find((m) => m.kind === 'local' && String(m.baseUrl || '').replace(/\/+$/, '') === String(c.baseUrl).replace(/\/+$/, '') && m.model === id); const configId = c.configuredModelId || ''; return `<button class="btn soft small model-scan-choice" type="button" data-action="use-local-model" data-url="${esc(c.baseUrl)}" data-name="${esc(c.name)}" data-model="${esc(id)}" data-config-id="${esc(configId)}">${existing ? '已配置 · 编辑' : (configId ? '使用此模型 · 更新配置' : '使用此模型 · 填入表单')} <strong>${esc(id)}</strong></button>`; }).join('')}</div></div>`).join('') : `<div class="model-scan-empty"><strong>没有发现可用的本机模型服务</strong><p>请先在本机启动 Ollama、LM Studio、llama.cpp 或 PolyStrata；若使用非默认端口或需要 API Key，请用“添加模型”手动配置。</p></div>`}
    ${unreachable.length ? `<details class="model-scan-missed"><summary>查看已探测但未发现的 ${unreachable.length} 个候选</summary>${unreachable.map((c) => `<div><code>${esc(c.baseUrl)}</code> · ${c.reason === 'auth' ? '认证失败：检查已保存的 API Key' : c.reason === 'http' ? '服务返回错误状态' : c.reason === 'invalid' ? '响应不是有效模型列表' : c.reason === 'empty' ? '模型列表为空，请先拉取或加载模型' : '未运行或端口不可达'}</div>`).join('')}</details>` : ''}
  </section>`;
}
function imageSettingsHtml() {
  const data = state.imageConfig || { image: { enabled: false, url: 'http://127.0.0.1:8188', workflow: null, mapping: {}, timeoutMs: 300000 }, health: null };
  const c = data.image || {}, m = c.mapping || {}, health = data.health || {};
  const pair = (p) => Array.isArray(p) ? p.join(',') : '';
  const workflowText = c.workflow ? JSON.stringify(c.workflow, null, 2) : '';
  return `<section class="card model-scan-panel image-config-panel"><details ${data.configured ? '' : 'open'}><summary><strong>图像生成 · 通用 ComfyUI 后端</strong> <span class="badge ${data.configured ? 'local' : ''}">${data.configured ? '自动生图已启用' : '未启用 · 普通聊天不受影响'}</span> <small>${health.ok ? 'ComfyUI 在线' : esc(health.error || '尚未检测')}</small></summary>
    <p class="view-lead">不捆绑任何模型。管理员连接自己安装的 ComfyUI，并导入自己的 API 格式工作流；只把白名单字段交给当前对话模型规划。启用后，只有明确要求创建新图片才触发；不支持结构化输出的模型不会自动生图。</p>
    <form id="imageConfigForm" class="form-grid">
      <div class="field"><label for="img-enabled"><input id="img-enabled" name="enabled" type="checkbox" ${c.enabled ? 'checked' : ''}> 启用自动本地生图</label></div>
      <div class="field"><label for="img-url">ComfyUI 地址 <em>仅你本机或可信内网</em></label><input id="img-url" name="url" type="url" required value="${esc(c.url || 'http://127.0.0.1:8188')}"></div>
      <div class="field full"><label for="img-workflow">API 格式工作流 JSON <em>管理员自己提供，不随芙芙分发任何 checkpoint/LoRA/节点</em></label><textarea id="img-workflow" name="workflow" rows="7" spellcheck="false" placeholder="粘贴 ComfyUI 导出的 API 格式工作流对象">${esc(workflowText)}</textarea></div>
      <div class="field"><label for="img-map-positive">正向提示词映射</label><input id="img-map-positive" name="positive" value="${esc(pair(m.positive))}" placeholder="节点ID,输入名 例：6,text" required></div>
      <div class="field"><label for="img-map-negative">负向提示词映射 <em>可选</em></label><input id="img-map-negative" name="negative" value="${esc(pair(m.negative))}" placeholder="23,text"></div>
      <div class="field"><label for="img-map-width">宽度映射</label><input id="img-map-width" name="width" value="${esc(pair(m.width))}" placeholder="10,width" required></div>
      <div class="field"><label for="img-map-height">高度映射</label><input id="img-map-height" name="height" value="${esc(pair(m.height))}" placeholder="10,height" required></div>
      <div class="field"><label for="img-map-seed">Seed 映射</label><input id="img-map-seed" name="seed" value="${esc(pair(m.seed))}" placeholder="11,seed" required></div>
      <div class="field"><label for="img-timeout">超时秒数</label><input id="img-timeout" name="timeout" type="number" min="10" max="1800" value="${Number(c.timeoutMs || 300000) / 1000}"></div>
      <div class="field full"><p class="confirm-error" id="imageConfigError" role="alert" hidden></p><div class="backup-buttons"><button class="btn primary small" type="submit">保存图像配置</button><button class="btn ghost small" type="button" data-action="image-health">${ICON.refresh}检查连接</button></div><small>第一版仅文生图，默认每次最多1张。模型只生成提示词/画幅/seed；节点类型、底模、LoRA与路径均固定在你导入的工作流中。</small></div>
    </form></details></section>`;
}
function modelsHtml() {
  return `<div class="page-fade">
    <div class="view-toolbar">
      <p class="view-lead">在这里决定<strong>哪些模型可以给手机使用</strong>。本机模型与第三方 OpenAI 兼容 API 用同一套配置；API Key 只保存在这台电脑上，永远不会下发到手机。</p>
      <div class="model-toolbar-actions"><button class="btn soft" type="button" data-action="scan-local-models" ${state.modelScanning ? 'disabled' : ''}>${ICON.search || ICON.refresh}扫描本机模型</button><button class="btn primary" type="button" data-action="add-model">${ICON.plus}添加模型</button></div>
    </div>
    ${imageSettingsHtml()}
    ${modelScanHtml()}
    ${state.models.length ? `<div class="models-grid">${state.models.map((m) => {
      const res = state.testResults[m.id];
      const testing = state.testing === m.id;
      const isLocal = m.kind === 'local';
      const keyLabel = m.hasApiKey ? (m.apiKeySource === 'env' ? '来自环境变量' : '已保存到本机') : '未配置';
      return `<article class="card model-card ${m.enabled ? '' : 'disabled'}">
        <div class="model-card-head">
          <div class="model-kind-icon ${isLocal ? '' : 'third'}">${isLocal ? ICON.local : ICON.cloud}</div>
          <div class="model-card-title">
            <h3>${esc(m.name)} <span class="badge ${isLocal ? 'local' : 'third'}">${isLocal ? '本机模型' : '第三方 API'}</span>${m.isDefault ? '<span class="badge default">默认</span>' : ''}${m.enabled ? '' : '<span class="badge dim">已关闭</span>'}</h3>
            <p class="model-upstream">${esc(m.model)}</p>
          </div>
          <button class="switch ${m.enabled ? 'on' : ''}" type="button" role="switch" aria-checked="${m.enabled}" aria-label="开放给手机使用" data-action="toggle-model" data-id="${esc(m.id)}"></button>
        </div>
        <div class="model-detail-grid">
          <div class="detail-item"><span>API 地址</span><strong class="mono">${esc(m.baseUrl)}</strong></div>
          <div class="detail-item"><span>上下文窗口 / 最大输出</span><strong>${fmtNum(m.contextWindow)} / ${fmtNum(m.maxTokens)} tokens</strong></div>
          <div class="detail-item"><span>采样参数</span><strong>temperature ${m.temperature} · top_p ${m.topP}</strong><small>深度思考控制：${esc(m.thinkingControl || '未声明')}</small></div>
          <div class="detail-item"><span>API Key</span><strong class="${m.hasApiKey ? 'key-ok' : 'key-none'}">${keyLabel}</strong></div>
          <div class="detail-item"><span>上下文自动压缩</span><strong class="${m.autoCompress !== false ? 'key-ok' : 'key-none'}">${m.autoCompress !== false ? `开启 · ${Math.round((Number(m.compressThreshold) || 0.65) * 100)}% 触发` : '关闭'}</strong></div>
          <div class="detail-item"><span>保留最近原文 / 摘要上限</span><strong>${fmtCompact(m.compressRecentTokens || 12288)} / ${fmtNum(m.summaryMaxTokens || 2048)} tokens</strong></div>
        </div>
        ${testing ? `<div class="test-result ok">${ICON.refresh}<span>正在连接模型服务，检查认证与模型列表…</span></div>` : ''}
        ${!testing && res ? `<div class="test-result ${res.ok ? 'ok' : 'fail'}">${res.ok ? ICON.check : ICON.warn}<span>${esc(res.message)}${res.latencyMs !== undefined ? `（${res.latencyMs} ms）` : ''}${res.availableModels?.length ? `<br><span class="mono test-found">发现 ${res.availableModels.length} 个模型：${esc(res.availableModels.slice(0, 4).join('、'))}${res.availableModels.length > 4 ? '…' : ''}</span>` : ''}</span></div>` : ''}
        <div class="model-card-foot">
          <button class="btn soft small" type="button" data-action="test-model" data-id="${esc(m.id)}" ${testing ? 'disabled' : ''}>${ICON.refresh}${testing ? '测试中…' : '测试连接'}</button>
          <button class="btn ghost small" type="button" data-action="edit-model" data-id="${esc(m.id)}">${ICON.edit}编辑</button>
          ${!m.isDefault && m.enabled ? `<button class="btn ghost small" type="button" data-action="default-model" data-id="${esc(m.id)}">设为默认</button>` : ''}
          <span class="spacer"></span>
          <button class="btn danger-ghost small" type="button" data-action="delete-model" data-id="${esc(m.id)}">${ICON.trash}移除</button>
        </div>
      </article>`;
    }).join('')}</div>` : `<div class="card empty-state">${ICON.spark}<strong>还没有配置模型</strong>点击右上角「添加模型」，接入本地 Qwen 或任何 OpenAI 兼容的第三方 API。</div>`}
  </div>`;
}

function openModelModal(id = null, prefill = null) {
  const m = id ? state.models.find((x) => x.id === id) : null;
  state.modal = { type: 'model', id: m?.id || null };
  const isLocal = m ? m.kind === 'local' : false;
  const v = m ? { ...m, ...(prefill || {}) } : { name: '', kind: 'thirdparty', baseUrl: '', model: '', contextWindow: 32768, maxTokens: 16384, temperature: 0.7, topP: 0.8, enabled: true, isDefault: false, reasoning: true, autoCompress: true, compressThreshold: 0.65, compressRecentTokens: 12288, summaryMaxTokens: 2048, thinkingControl: '', ...(prefill || {}) };
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modelModalTitle">
      <div class="modal-head">
        <div><p class="modal-kicker">${m ? 'EDIT MODEL' : 'ADD A MODEL'}</p><h2 id="modelModalTitle">${m ? '编辑模型' : '添加模型'}</h2></div>
        <button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="关闭">${ICON.x}</button>
      </div>
      <form id="modelForm" autocomplete="off">
        <div class="modal-body">
          <div class="form-grid">
            <div class="field"><label for="mf-name">显示名称</label><input id="mf-name" name="name" type="text" required maxlength="60" value="${esc(v.name)}" placeholder="例如：本地模型 / 第三方模型"></div>
            <div class="field"><label for="mf-kind">模型来源</label><select id="mf-kind" name="kind"><option value="local" ${v.kind === 'local' ? 'selected' : ''}>本机模型</option><option value="thirdparty" ${v.kind === 'thirdparty' ? 'selected' : ''}>第三方 API</option></select></div>
            <div class="field full"><label for="mf-baseUrl">API 地址 <em>通常以 /v1 结尾</em></label><input id="mf-baseUrl" name="baseUrl" type="url" required value="${esc(v.baseUrl)}" placeholder="http://127.0.0.1:8080/v1 或 https://api.example.com/v1"></div>
            <div class="field full"><label for="mf-model">上游模型 ID <em>发送给模型服务的 model 字段</em></label><input id="mf-model" name="model" type="text" required value="${esc(v.model)}" placeholder="你的模型服务提供的模型 ID"></div>
            <div class="field full"><label for="mf-apiKey">API Key <em>${m ? '留空表示保持现有密钥不变' : '本地服务需要时填写'}</em></label><input id="mf-apiKey" name="apiKey" type="password" autocomplete="new-password" placeholder="${m ? (v.hasApiKey ? '已保存，留空不修改' : '尚未配置，输入新的 API Key') : '输入 API Key（仅保存在这台电脑）'}"></div>
            <div class="field"><label for="mf-context">上下文窗口 <em>tokens</em></label><input id="mf-context" name="contextWindow" type="number" min="512" max="10000000" step="1" required value="${v.contextWindow}"></div>
            <div class="field"><label for="mf-max">单次最大输出 <em>tokens</em></label><input id="mf-max" name="maxTokens" type="number" min="1" max="1000000" step="1" required value="${v.maxTokens}"></div>
            <div class="field"><label for="mf-temp">Temperature</label><input id="mf-temp" name="temperature" type="number" min="0" max="2" step="0.05" value="${v.temperature}"></div>
            <div class="field"><label for="mf-topP">Top P</label><input id="mf-topP" name="topP" type="number" min="0" max="1" step="0.05" value="${v.topP}"></div>
            <div class="field"><label for="mf-threshold">自动压缩触发阈值 <em>0.30 – 0.90</em></label><input id="mf-threshold" name="compressThreshold" type="number" min="0.3" max="0.9" step="0.01" value="${Number(v.compressThreshold ?? 0.65)}"></div>
            <div class="field"><label for="mf-recent">保留最近原文 <em>tokens</em></label><input id="mf-recent" name="compressRecentTokens" type="number" min="256" max="1000000" step="1" value="${Number(v.compressRecentTokens ?? 12288)}"></div>
            <div class="field"><label for="mf-summary-max">记忆摘要上限 <em>tokens</em></label><input id="mf-summary-max" name="summaryMaxTokens" type="number" min="256" max="8192" step="1" value="${Number(v.summaryMaxTokens ?? 2048)}"></div>
            <div class="field"><label for="mf-thinkingControl">深度思考控制协议 <em>仅真实支持时选择</em></label><select id="mf-thinkingControl" name="thinkingControl">
              <option value="" ${!v.thinkingControl ? 'selected' : ''}>未声明 · 手机端不显示开关，不发送额外参数</option>
              <option value="reasoning_effort" ${v.thinkingControl === 'reasoning_effort' ? 'selected' : ''}>reasoning_effort · 开启 high / 关闭 none（Strata／部分兼容网关）</option>
              <option value="enable_thinking" ${v.thinkingControl === 'enable_thinking' ? 'selected' : ''}>chat_template_kwargs.enable_thinking · true/false（Qwen模板兼容网关）</option>
            </select><small>只转换本轮显式开关；开启通常更慢、更耗 tokens。未声明或协议错误可能被上游忽略或报400。</small></div>
            <div class="check-row">
              <label class="check"><input id="mf-enabled" name="enabled" type="checkbox" ${v.enabled ? 'checked' : ''}>开放给手机使用</label>
              <label class="check"><input id="mf-default" name="isDefault" type="checkbox" ${v.isDefault ? 'checked' : ''}>设为默认模型</label>
              <label class="check"><input id="mf-reasoning" name="reasoning" type="checkbox" ${v.reasoning !== false ? 'checked' : ''}>展示思考过程</label>
              <label class="check"><input id="mf-autoCompress" name="autoCompress" type="checkbox" ${v.autoCompress !== false ? 'checked' : ''}>自动压缩较早的上下文</label>
            </div>
            <div class="key-note"><b>自动压缩：</b>上下文用到阈值后，电脑端先用同一模型把较早对话整理成记忆摘要，最近几轮仍保留原文；摘要会随新归档内容滚动合并。原始消息永不删除。<br><b>密钥只保存在这台电脑上。</b>电脑端用它在内部请求模型；手机端与你添加时填写的明文都不会再被显示。测试连接会访问 <span class="mono">/models</span>，不消耗生成 tokens。</div>
            <div class="form-error" data-modal-error hidden></div>
          </div>
        </div>
        <div class="modal-foot"><span class="foot-note">上下文窗口用于手机端的上下文占用条；请按模型的真实上限填写。</span><div class="foot-actions"><button class="btn ghost" type="button" data-action="close-modal">取消</button><button class="btn primary" type="submit">${m ? '保存修改' : '添加模型'}</button></div></div>
      </form>
    </div>
  </div>`;
  setTimeout(() => $('mf-name')?.focus(), 30);
}

function closeModal() {
  state.modal = null;
  els.modalRoot.innerHTML = '';
}

// ============================ 视图：对话记录 ============================
function convListHtml() {
  if (!state.conversations.length) {
    return `<div class="empty-state compact">${state.convQuery ? '<strong>没有找到匹配的对话</strong>换个关键词，或清空搜索框。' : '<strong>还没有对话记录</strong>手机端开始聊天后，完整对话会出现在这里。'}</div>`;
  }
  return state.conversations.map((c) => `<button class="conv-list-item ${c.id === state.selectedConvId ? 'active' : ''}" type="button" data-action="open-conv" data-id="${esc(c.id)}">
    <div class="conv-list-title">${esc(c.title)}</div>
    <div class="conv-list-preview">${esc(String(c.lastPreview || '暂无消息').replace(/\s+/g, ' '))}</div>
    <div class="conv-list-meta"><span class="conv-device-tag">${esc(c.deviceName)}</span><span>${fmtAgo(c.updatedAt)}</span><span>·</span><span>${c.messageCount ?? 0} 条</span><span>·</span><span>${fmtCompact(c.totalTokens || 0)} tok</span></div>
  </button>`).join('');
}

function usageChips(m) {
  const u = m.usage;
  if (!u && (m.elapsedMs === null || m.elapsedMs === undefined)) return '';
  const parts = [];
  const prefix = u?.estimated ? '≈ ' : '';
  if (u) {
    if (u.promptTokens !== null && u.promptTokens !== undefined) parts.push(`<span class="t-chip">输入 <b>${prefix}${fmtNum(u.promptTokens)}</b></span>`);
    if (u.completionTokens !== null && u.completionTokens !== undefined) parts.push(`<span class="t-chip">输出 <b>${prefix}${fmtNum(u.completionTokens)}</b></span>`);
    if (u.totalTokens !== null && u.totalTokens !== undefined) parts.push(`<span class="t-chip">合计 <b>${prefix}${fmtNum(u.totalTokens)}</b></span>`);
    if (u.cachedTokens !== null && u.cachedTokens !== undefined) {
      const pct = u.promptTokens ? ` · ${((u.cachedTokens / u.promptTokens) * 100).toFixed(1)}%` : '';
      parts.push(`<span class="t-chip">缓存命中 <b>${fmtNum(u.cachedTokens)}${pct}</b></span>`);
    }
    if (u.reasoningTokens !== null && u.reasoningTokens !== undefined) parts.push(`<span class="t-chip">推理 <b>${fmtNum(u.reasoningTokens)}</b></span>`);
    if (u.estimated) parts.push('<span class="t-chip estimated">用量为估算</span>');
  }
  if (m.ttftMs !== null && m.ttftMs !== undefined) parts.push(`<span class="t-chip">首字 <b>${fmtNum(m.ttftMs)} ms</b></span>`);
  if (m.elapsedMs !== null && m.elapsedMs !== undefined) parts.push(`<span class="t-chip">耗时 <b>${(m.elapsedMs / 1000).toFixed(2)} s</b></span>`);
  if (m.usage?.completionTokens && m.elapsedMs > 0) {
    const gen = Math.max(50, m.elapsedMs - (m.ttftMs || 0));
    const speed = m.usage.completionTokens / (gen / 1000);
    parts.push(`<span class="t-chip">速度 <b>${m.usage.estimated ? '≈' : ''}${speed.toFixed(1)} tok/s</b></span>`);
  }
  return parts.length ? `<div class="t-usage">${parts.join('')}</div>` : '';
}

function transcriptHtml(m) {
  if (m.role === 'user') {
    return `<div class="t-msg user"><div class="t-bubble-user">${esc(m.content)}</div></div>`;
  }
  const parts = [];
  if (m.reasoning) parts.push(`<details class="t-reasoning"><summary>已深度思考 · ${[...m.reasoning].length} 字${m.usage?.reasoningTokens ? ` · ${fmtNum(m.usage.reasoningTokens)} reasoning tokens` : ''}</summary><div class="t-reasoning-body">${esc(m.reasoning)}</div></details>`);
  if (m.content) parts.push(`<div class="md">${renderMarkdown(m.content)}</div>`);
  if (m.errorMessage) parts.push(`<div class="t-error-box">${ICON.warn}<span><b>${esc(m.errorCode || 'error')}</b> · ${esc(m.errorMessage)}</span></div>`);
  if (m.aborted) parts.push('<div class="t-aborted">■ 用户在手机端停止了这次生成</div>');
  if (!m.content && !m.reasoning && !m.errorMessage) parts.push('<div class="t-error-box">模型返回了空内容</div>');
  parts.push(usageChips(m));
  return `<div class="t-msg assistant"><div class="t-avatar">${ICON.mountain}</div><div class="t-card ${m.errorMessage ? 't-error' : ''}">${parts.filter(Boolean).join('')}<div class="t-time">${fmtDateTime(m.createdAt)}${m.finishReason ? ` · ${esc(m.finishReason)}` : ''}</div></div></div>`;
}

function convDetailInnerHtml() {
  const d = state.convDetail;
  if (!d) return `<div class="conv-empty">${ICON.chat}<strong>选择一段对话</strong><span>在左侧点选，即可在这里只读查看完整的提问、思考过程、回答和 token 用量。</span></div>`;
  const c = d.conversation;
  const msgs = d.messages || [];
  let total = 0, prompt = 0, completion = 0, cached = 0, replies = 0, estimated = false;
  for (const m of msgs) {
    if (m.role !== 'assistant' || !m.usage) continue;
    replies++;
    total += Number(m.usage.totalTokens) || 0; prompt += Number(m.usage.promptTokens) || 0; completion += Number(m.usage.completionTokens) || 0; cached += Number(m.usage.cachedTokens) || 0;
    if (m.usage.estimated) estimated = true;
  }
  const modelLabel = state.models.find((m) => m.id === c.modelId)?.name || c.modelId || '未知模型';
  const mem = c.memory;
  const comp = mem?.compression;
  const memoryHtml = mem && mem.summary ? `<details class="t-memory">
      <summary><span class="t-memory-title">上下文记忆摘要</span><span class="t-memory-meta">已归档 ${fmtNum(mem.compressedCount)} 条较早原文 · 摘要约 ${fmtNum(mem.tokens)} tokens${comp?.calls ? ` · 整理消耗 ${fmtNum(comp.totalTokens)} tokens（${comp.calls} 次）` : ''}</span></summary>
      <div class="t-memory-body">${esc(mem.summary)}</div>
    </details>` : '';
  return `<div class="conv-detail-head">
      <div><h2>${esc(c.title)}</h2><div class="conv-detail-meta"><span>手机 <b>${esc(c.deviceName || '未知设备')}</b></span><span>模型 <b>${esc(modelLabel)}</b></span><span>创建 <b>${fmtDateTime(c.createdAt)}</b></span><span>更新 <b>${fmtAgo(c.updatedAt)}</b></span></div></div>
      <button class="btn danger-ghost small" type="button" data-action="delete-conv" data-id="${esc(c.id)}">${ICON.trash}清理</button>
    </div>
    <div class="conv-detail-body" id="convDetailBody">
      <div class="conv-summary-strips"><span>消息<b>${msgs.length}</b></span><span>回答<b>${replies}</b></span><span>累计 tokens<b>${estimated ? '≈' : ''}${fmtNum(total)}</b></span><span>输入<b>${fmtNum(prompt)}</b></span><span>输出<b>${fmtNum(completion)}</b></span><span>缓存命中<b>${fmtNum(cached)}</b></span></div>
      ${memoryHtml}
      ${msgs.length ? msgs.map(transcriptHtml).join('') : '<div class="empty-state">这段对话里还没有消息。</div>'}
    </div>`;
}

function conversationsHtml() {
  return `<div class="page-fade">
    <div class="view-toolbar"><p class="view-lead">这里是所有手机对话的<strong>电脑端权威存档</strong>。即使手机端清除了缓存或移除了列表，电脑端仍保留完整提问、回答、思考过程与每轮用量。</p><div class="toolbar-actions"><button class="btn ghost small" type="button" data-action="export-all">${ICON.download}导出全部记录</button><button class="btn danger-ghost small" type="button" data-action="clear-conversations" ${state.conversations.length ? '' : 'disabled'}>${ICON.trash}清空全部对话</button></div></div>
    <div class="conv-layout">
      <div class="card conv-list-card">
        <div class="search-box">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>
          <input id="convSearch" type="search" placeholder="搜索标题、手机或对话内容…" value="${esc(state.convQuery)}" autocomplete="off">
        </div>
        <div class="conv-list" id="convList">${convListHtml()}</div>
      </div>
      <div class="card conv-detail-card" id="convDetail">${convDetailInnerHtml()}</div>
    </div>
  </div>`;
}

async function openConversation(id) {
  if (!state.conversations.some((c) => c.id === id)) return;
  state.selectedConvId = id;
  state.convDetail = null;
  renderView();
  await loadConvDetail(id);
  if (state.view === 'conversations') renderView();
}

async function refreshConversationsOnly() {
  try {
    const q = state.convQuery;
    const data = await api('/api/admin/conversations' + (q ? `?q=${encodeURIComponent(q)}` : ''));
    state.conversations = data.conversations || [];
    if (state.selectedConvId && !state.conversations.some((c) => c.id === state.selectedConvId)) {
      state.selectedConvId = state.conversations.length ? state.conversations[0].id : null;
      state.convDetail = null;
      if (state.selectedConvId) await loadConvDetail(state.selectedConvId);
    }
    const listEl = $('convList');
    if (listEl) listEl.innerHTML = convListHtml();
    const detailEl = $('convDetail');
    if (detailEl) detailEl.innerHTML = convDetailInnerHtml();
  } catch (err) { toast(err?.message || '搜索失败'); }
}

// ============================ 视图：使用日志 ============================
function eventCategory(e) {
  if (String(e.type).startsWith('chat.') || String(e.type).startsWith('context.')) return 'chat';
  return 'system';
}
function logsHtml() {
  const all = state.events;
  const counts = {
    all: all.length,
    chat: all.filter((e) => eventCategory(e) === 'chat').length,
    issue: all.filter((e) => e.level === 'warn' || e.level === 'error').length,
    system: all.filter((e) => eventCategory(e) === 'system').length
  };
  const list = all.filter((e) => {
    if (state.logFilter === 'all') return true;
    if (state.logFilter === 'chat') return eventCategory(e) === 'chat';
    if (state.logFilter === 'issue') return e.level === 'warn' || e.level === 'error';
    if (state.logFilter === 'system') return eventCategory(e) === 'system';
    return true;
  });
  const filters = [['all', '全部'], ['chat', '对话'], ['issue', '异常与提醒'], ['system', '系统事件']];
  return `<div class="page-fade">
    <div class="view-toolbar"><p class="view-lead">记录电脑端与每台手机的<strong>操作和用量日志</strong>：绑定、撤销、模型测试、提问完成 / 中止 / 失败、token 与耗时都会留痕，最新记录在最上方。可删除单条日志，或清空全部日志。</p><div class="toolbar-actions"><button class="btn ghost small" type="button" data-action="export-all">${ICON.download}导出全部数据</button><button class="btn danger-ghost small" type="button" data-action="clear-logs" ${all.length ? '' : 'disabled'}>${ICON.trash}清空全部日志</button></div></div>
    <section class="card logs-card">
      <div class="logs-toolbar">
        <div class="filter-pills">${filters.map(([k, label]) => `<button class="filter-pill ${state.logFilter === k ? 'active' : ''}" type="button" data-action="filter-logs" data-filter="${k}">${label} · ${counts[k]}</button>`).join('')}</div>
        <span class="logs-hint"><span class="dot-status ok"></span> 显示最近 ${all.length} 条 · 实时追加</span>
      </div>
      <div class="logs-table-wrap"><table class="logs-table">
        <thead><tr><th>时间</th><th>级别</th><th>事件类型</th><th>来源</th><th>内容</th><th>用量</th><th class="log-action-head">操作</th></tr></thead>
        <tbody>
          ${list.length ? list.map((e) => {
            const lvl = e.level === 'error' ? 'error' : e.level === 'warn' ? 'warn' : 'info';
            const lvlText = lvl === 'error' ? '错误' : lvl === 'warn' ? '提醒' : '信息';
            const u = e.data?.usage;
            const tokens = u ? `${u.totalTokens ?? '—'} tok<small>输入 ${u.promptTokens ?? '—'} · 输出 ${u.completionTokens ?? '—'}${u.cachedTokens !== null && u.cachedTokens !== undefined ? ` · 缓存 ${u.cachedTokens}` : ''}${u.estimated ? ' · 估算' : ''}</small>` : '';
            return `<tr>
              <td class="log-time">${fmtDay(e.ts)}<small>${fmtClock(e.ts)} · ${fmtAgo(e.ts)}</small></td>
              <td class="log-level-cell"><span class="level-dot ${lvl === 'info' ? '' : lvl}"></span><span class="level-text ${lvl === 'info' ? '' : lvl}">${lvlText}</span></td>
              <td><span class="log-type">${esc(e.type)}</span></td>
              <td class="log-device">${e.deviceName ? esc(e.deviceName) : '电脑端'}${e.deviceId ? `<small>${esc(e.deviceId)}</small>` : ''}</td>
              <td class="log-msg">${esc(e.message)}${e.data?.errorCode ? `<small>错误码：${esc(e.data.errorCode)}</small>` : ''}${e.data?.elapsedMs !== undefined && e.type.startsWith('chat.') ? `<small>耗时 ${(e.data.elapsedMs / 1000).toFixed(2)} s${e.data.ttftMs !== null && e.data.ttftMs !== undefined ? ` · 首字 ${e.data.ttftMs} ms` : ''}${e.data.finishReason ? ` · ${esc(e.data.finishReason)}` : ''}</small>` : ''}</td>
              <td class="log-usage">${tokens || '<span class="dash">—</span>'}</td>
              <td class="log-action"><button class="icon-btn log-delete" type="button" data-action="delete-event" data-id="${e.id}" title="删除这条日志" aria-label="删除这条日志">${ICON.trash}</button></td>
            </tr>`;
          }).join('') : `<tr><td colspan="7"><div class="empty-state">${all.length ? '当前筛选下还没有日志。' : '日志已清空，新的操作会重新记录在这里。'}</div></td></tr>`}
        </tbody>
      </table></div>
      <div class="logs-foot"><span>日志保存在本机 data/jinshan.db · 不上传云端</span><span>级别：信息 / 提醒 / 错误</span></div>
    </section>
  </div>`;
}

// ============================ 视图：设置 ============================
function settingsHtml() {
  const ov = state.overview;
  const ts = ov.tailscale || {};
  const defaultPwdPending = !!ov.onboarding?.defaultAdminPending;
  // v0.7.1 便捷模式：TOTP 为可选增强，不再强制管理员绑定。
  const publicUrl = ov.server.publicUrl || '';
  const funnelCmd = `tailscale funnel --bg http://127.0.0.1:${location.port || '8787'}`;
  return `<div class="page-fade">
    <div class="settings-layout">
      <div class="settings-stack">
        <section class="card settings-card admin-trust-card">
          <div class="settings-card-head"><h3>管理员可信手机（v0.8 预览）</h3><p>仅保护唯一管理员：手机在 Android 系统密钥库生成不可导出的私钥，电脑只登记公钥；手机对一次性随机挑战签名才能登录管理员。普通成员继续用密码，不需要绑定。</p></div>
          <div class="kv-list">
            <div class="kv"><span>管理员账户</span><strong>${esc(state.adminDevicePolicy?.adminUsername || '—')} · 唯一管理员</strong></div>
            <div class="kv"><span>强制可信设备策略</span><strong class="${state.adminDevicePolicy?.adminTrustedOnly ? 'good' : ''}">${state.adminDevicePolicy?.adminTrustedOnly ? '严格模式已启用（管理员密码公网登录停用）' : '预览阶段：尚未启用强制；当前管理员仍可按 v0.7 方式使用'}</strong></div>
            <div class="kv"><span>可信手机凭证</span><strong>${state.adminDevices.filter((d) => d.active).length} 台可用 · ${state.adminDevices.filter((d) => !d.active).length} 台已撤销</strong></div>
          </div>
          ${state.adminPairing ? `<div class="note-box spaced backup-pass-row admin-pairing-box"><strong>一次性配对码（仅显示本次，${fmtDateTime(state.adminPairing.expiresAt)} 过期）</strong><div class="admin-pairing-row"><img alt="管理员手机配对二维码" src="${esc(state.adminPairing.qr)}" width="188" height="188" class="admin-pairing-qr"><div class="admin-pairing-copy"><small>服务器：<code>${esc(state.adminPairing.payload.server || '未检测到公网地址；请保持手机 App 配置同一服务器')}</code></small><small>用新版芙芙安卓 App 扫描二维码，或复制下方内容交给 App。配对码只可使用一次，不要发给他人。</small><div class="backup-buttons admin-pairing-actions"><button class="btn ghost small" type="button" data-action="copy-text" data-text="${esc(state.adminPairing.uri)}">${ICON.copy}复制配对内容</button><button class="btn ghost small" type="button" data-action="dismiss-pairing">${ICON.x}隐藏</button></div></div></div></div>` : `<div class="backup-buttons admin-pairing-actions"><button class="btn primary" type="button" data-action="generate-admin-pairing">${ICON.phone}生成管理员手机配对码</button></div>`}
          ${state.adminDevices.length ? `<div class="backup-list admin-device-list">${state.adminDevices.map((d) => `<div class="backup-row"><span class="backup-kind ${d.active ? 'manual' : 'pre-restore'}">${d.active ? '可用' : '已撤销'}</span><div><strong class="mono">${esc(d.name)}</strong><small>${esc(d.algorithm)} · 配对 ${fmtDateTime(d.createdAt)} · ${d.lastUsedAt ? '最近使用 ' + fmtDateTime(d.lastUsedAt) : '尚未登录'}${d.revokedAt ? ' · 撤销 ' + fmtDateTime(d.revokedAt) : ''}</small></div><div class="backup-buttons">${d.active ? `<button class="btn ghost small" type="button" data-action="revoke-admin-device" data-id="${esc(d.id)}" data-name="${esc(d.name)}">${ICON.x}撤销</button>` : ''}</div></div>`).join('')}</div>` : `<div class="note-box spaced-sm">还没有管理员可信手机。当前不会阻止管理员沿用旧登录方式；待 Android 原生密钥、扫码与自动续期完成并发布后，再由用户显式启用严格模式。</div>`}
          <div class="note-box spaced-sm"><b>恢复：</b>手机丢失/换机时在电脑本机撤销旧凭证，再生成新配对码。电脑本机控制台使用独立管理密钥，不依赖手机。数据库只存公钥、设备名与时间；私钥永远不离开手机系统密钥库。<b>当前为开发预览：</b>Android 原生绑定尚未交付，此界面不会自行切换强制策略。</div>
        </section>
        <section class="card settings-card">
          <div class="settings-card-head"><h3>本机主机</h3><p>给这台电脑起个名字，并填写手机访问它时使用的公网 HTTPS 地址。地址通常由电脑上的 Tailscale Funnel 自动提供。</p></div>
          <form id="settingsForm" class="form-stack" autocomplete="off">
            <div class="field"><label for="set-name">主机名称 <em>显示在手机顶栏</em></label><input id="set-name" name="serverName" type="text" maxlength="40" required value="${esc(ov.server.name)}"></div>
            <div class="field"><label for="set-url">手机访问地址 <em>可留空自动检测 Tailscale</em></label><input id="set-url" name="publicUrl" type="url" value="${esc(publicUrl)}" placeholder="https://你的电脑.tailxxxx.ts.net"><small>若检测到 Tailscale 在线，会优先使用它的 HTTPS 地址；填写后固定优先使用这里保存的地址。手机用浏览器打开该地址注册或登录账户。</small></div>
            <div class="form-actions"><button class="btn primary" type="submit">${ICON.check}保存主机设置</button></div>
          </form>
        </section>
        <section class="card settings-card">
          <div class="settings-card-head"><h3>Tailscale Funnel · 手机免 VPN 公网入口</h3><p>只在电脑上运行 Tailscale Funnel，把本机网关发布成一个公网 HTTPS 地址。手机无论用 5G 还是任意 Wi‑Fi，浏览器打开地址即可访问；<b>不需要在手机安装 Tailscale、也无需开启 VPN</b>，但仍需用账户登录后才能使用。我们自己的业务网关仍然只监听本机回环地址。</p></div>
          <div class="kv-list">
            <div class="kv"><span>检测状态</span><strong class="${ts.online ? 'good' : ''}">${ts.available ? (ts.online ? '已安装并在线' : `已安装，当前状态：${esc(ts.backendState || '未运行')}`) : '未在本机检测到 Tailscale'}</strong></div>
            <div class="kv"><span>本机 Tailscale 地址</span><strong>${ts.url ? esc(ts.url) : '—'}</strong></div>
            <div class="kv"><span>Funnel 公网入口</span><strong class="${ts.funnelActive ? 'good' : ''}">${ts.funnelActive ? `已开启 → ${esc(ts.funnelTarget || 'http://127.0.0.1:8787')}` : (ts.available && ts.online ? '未开启，请执行下方命令' : '—')}</strong></div>
            <div class="kv"><span>当前使用的手机访问地址</span><strong>${publicUrl ? esc(publicUrl) : (ts.url && ts.online && ts.funnelActive ? `${esc(ts.url)}（自动检测）` : '仅本机地址（Funnel 未开启）')}</strong></div>
            <div class="kv"><span>管理密钥</span><strong>data/admin-token.txt（仅本机）</strong></div>
          </div>
          ${!ts.available ? `<div class="banner warn spaced">${ICON.warn}<span>尚未在电脑上检测到 Tailscale。Funnel 只需要在电脑安装并登录 Tailscale，手机端不用装。安装并登录后重启本软件或刷新本页；可用 <code>winget install --id Tailscale.Tailscale -e</code> 安装到电脑。</span></div>` : ''}
          ${ts.available && !ts.online ? `<div class="banner warn spaced">${ICON.warn}<span>Tailscale 已安装，但当前没有登录或服务未运行。请打开 Tailscale 完成登录，待状态变为在线后再执行下方命令。</span></div>` : ''}
          ${ts.available && ts.online && ts.funnelActive ? `<div class="banner ok spaced">${ICON.shield}<span>Funnel 已开启并指向本机网关。手机无需任何 VPN，直接用 5G / 任意 Wi‑Fi 浏览 <code>${esc(ts.url)}</code> 即可打开芙芙网页；在「账户与设备」生成本机邀请码，让对方注册账户或由已有账户登录。</span></div>` : ''}
          ${ts.available && ts.online && !ts.funnelActive ? `<div class="banner warn spaced">${ICON.warn}<span>Tailscale 在线，但 Funnel 还没有开启。请在电脑执行下方命令；首次启用按提示在浏览器同意 Tailscale Funnel，完成后点右上角「刷新」。</span></div>` : ''}
          <div class="funnel-controls">
            ${ts.funnelActive
              ? `<button class="btn danger-ghost" type="button" data-action="funnel-toggle" data-enable="0" ${state.funnelBusy ? 'disabled' : ''}>${ICON.x}${state.funnelBusy ? '正在关闭…' : '一键关闭公网入口'}</button>`
              : `<button class="btn primary" type="button" data-action="funnel-toggle" data-enable="1" ${(!ts.available || !ts.online || state.funnelBusy || defaultPwdPending) ? 'disabled' : ''}>${ICON.spark}${state.funnelBusy ? '正在开启…' : '一键开启 Funnel（高风险）'}</button>`}
            <button class="btn ghost" type="button" data-action="refresh-data" ${state.funnelBusy ? 'disabled' : ''}>${ICON.refresh}刷新状态</button>
            <span class="funnel-control-note">${state.funnelBusy ? '正在执行 Tailscale 命令，请稍候…' : ts.funnelActive ? '关闭后公网立即不可访问；本机控制台独立管理密钥不受影响。当前为便捷模式：TOTP 是可选增强，未强制管理员绑定；请确保管理员密码足够强且不与其他服务复用。' : (ts.available && ts.online ? '由电脑端执行 Tailscale 开启公网 HTTPS 入口；便捷模式不要求验证器，但请先确认已修改公开初始密码并了解公网风险。可随时在手机设置中自行启用可选的 TOTP。' : '需要电脑上的 Tailscale 在线后才能一键开启。')}</span>
          </div>
          <ol class="setup-steps">
            <li><span class="step-no">1</span><span><b>只在电脑上</b>安装并登录 Tailscale（手机端不需要安装）。保持电脑上的 Tailscale 运行。</span></li>
            <li><span class="step-no">2</span><span>点击上方「一键开启 Funnel」，或手动在电脑终端执行下面的命令（首次使用可能需按 Tailscale 提示在管理后台同意启用 Funnel）：<div class="code-line"><code>${esc(funnelCmd)}</code><button class="icon-btn" type="button" data-action="copy-text" data-text="${esc(funnelCmd)}" title="复制命令">${ICON.copy}</button></div></span></li>
            <li><span class="step-no">3</span><span>命令成功后会显示一个 <code>https://…ts.net</code> 地址（就是本机 Tailscale 地址）。确认上方「当前使用的手机访问地址」是它；否则手动填入左侧并保存。</span></li>
            <li><span class="step-no">4</span><span>保持电脑开机并关闭自动睡眠；电脑离线时手机端会提示你启动电脑端及其 AI 配置。</span></li>
          </ol>
          <div class="note-box spaced"><b>Funnel 会把这个网页入口发布到公网互联网。</b>未登录访客只能看到登录/注册页与静态外壳；聊天、历史同步、模型调用和账户数据都要求先登录账户。注册必须提供仅本机有效的一次性邀请码。电脑控制台还要求本机 Host 与管理密钥。不要把邀请码或 <span class="mono">data/admin-token.txt</span> 发给不信任的人；设备丢失时在「账户与设备」立即撤销或删除对应设备，必要时在电脑端重置账户密码。</div>
        </section>
      </div>
      <div class="settings-stack">
        <section class="card settings-card">
          <div class="settings-card-head"><h3>本机数据与备份</h3><p>聊天正文、日志、手机令牌哈希和模型配置全部保存在这台电脑的版本数据目录中。</p></div>
          <div class="kv-list">
            <div class="kv"><span>主机标识</span><strong>${esc(ov.app.id)} · v${esc(ov.app.version)}</strong></div>
            <div class="kv"><span>已运行</span><strong>${fmtUptime(ov.server.uptimeMs)}</strong></div>
            <div class="kv"><span>数据目录</span><strong class="mono">${esc(ov.server.dataDir)}</strong></div>
            <div class="kv"><span>模型配置与密钥</span><strong>config.json · API Key 使用 Windows DPAPI 加密</strong></div>
            <div class="kv"><span>对话与日志数据库</span><strong>jinshan.db（SQLite）</strong></div>
            <div class="kv"><span>手机访问令牌</span><strong>只保存 SHA‑256 哈希</strong></div>
            <div class="kv"><span>控制台管理密钥</span><strong>data/admin-token.txt · DPAPI 加密存储</strong></div>
          </div>
          <div class="backup-pass-row"><label for="backupPassphrase"><strong>备份口令（可选）</strong><small>留空使用本机 DPAPI 密钥自动加密，只能在本机恢复；填写至少 8 个字符可导出到新电脑恢复，口令不会上传或保存。</small></label><input id="backupPassphrase" type="password" maxlength="256" autocomplete="new-password" placeholder="跨电脑备份口令（建议 12 位以上）"></div><div class="danger-zone"><button class="btn primary" type="button" data-action="create-backup">${ICON.download}立即创建加密备份</button><button class="btn soft" type="button" data-action="export-all">${ICON.download}仅导出 JSON</button><button class="btn ghost" type="button" data-action="refresh-data">${ICON.refresh}刷新状态</button></div>
          <div class="backup-panel">
            <div class="backup-head"><strong>本地备份 · 可恢复完整聊天</strong><span>新建版本首次启动前自动快照</span></div>
            ${state.lastRestore ? `<div class="note-box spaced-sm backup-report ${state.lastRestore.ok ? 'ok' : 'failed'}"><b>${state.lastRestore.ok ? '上次图形化恢复成功' : '上次图形化恢复失败'}</b>：${esc(state.lastRestore.backup || '')} · ${esc(state.lastRestore.at || '')}${state.lastRestore.ok ? ` · 已恢复 ${esc((state.lastRestore.restored || []).join(', '))} · 恢复前加密快照 ${esc(state.lastRestore.safetyBackup || '无旧数据')}${state.lastRestore.compatibility?.totpAccountsNeedingReset?.length ? ` · ⚠ 账户 ${esc(state.lastRestore.compatibility.totpAccountsNeedingReset.join('、'))} 的 TOTP 密钥来自旧电脑 DPAPI，无法在此环境解密；请在本机控制台重置这些账户的密码（会清除旧 TOTP 与会话），登录后重新绑定。` : ''}` : ` · ${esc(state.lastRestore.error || state.lastRestore.message || '未知错误')}（原数据已保留或回滚）`}</div>` : ''}
            ${state.backups.length ? `<div class="backup-list">${state.backups.slice(0, 12).map((b) => { const modeLabel = b.encryptionMode === 'machine' ? '本机 DPAPI 密钥加密' : b.encryptionMode === 'passphrase' ? '口令加密' : '旧版明文（兼容）'; return `<div class="backup-row"><span class="backup-kind ${esc(b.kind)}">${b.kind === 'pre-migration' ? '升级前自动' : b.kind === 'pre-restore' ? '恢复前自动' : '手动'}</span><div><strong class="mono">${esc(b.name)}</strong><small>${fmtDateTime(b.modifiedAt)} · ${(b.size / 1024).toFixed(1)} KB · ${modeLabel}</small></div><div class="backup-buttons"><button class="btn ghost small backup-restore-btn" type="button" data-action="restore-backup" data-name="${esc(b.name)}" data-mode="${esc(b.encryptionMode || '')}" ${(!state.guiRestoreAvailable || state.restoreBusy) ? 'disabled' : ''} title="${state.guiRestoreAvailable ? '校验后由桌面启动器自动关闭并恢复网关' : '图形化恢复仅支持桌面启动器托管的网关'}>${ICON.retry || ICON.refresh}恢复</button><button class="btn ghost small" type="button" data-action="download-backup" data-name="${esc(b.name)}">${ICON.download}下载</button></div></div>`; }).join('')}</div>` : `<div class="note-box spaced-sm">还没有本地备份。点击上方按钮可创建包含一致 SQLite 快照、配置与模型自动启动配置的单个加密认证备份文件。</div>`}
            <div class="note-box spaced-sm"><b>加密与认证：</b>新备份使用 AES-256-GCM 加密并认证完整归档，列表标明加密模式。<b>图形化恢复</b>仅在芙芙桌面启动器托管的网关可用：点击备份行“恢复”→确认替换范围→服务端先完整验签/认证→网关停止接单并关闭数据库→自动创建加密的“恢复前自动”快照→原子替换并在失败时回滚→网关自动重启并刷新控制台。口令加密备份会单独询问口令，不保存。损坏、篡改、错口令或确认缺失会在改动数据前拒绝；外部脚本实例不提供在线恢复，须退出后离线执行 <code>node scripts/fufu-restore.mjs --data-dir="&lt;数据目录&gt;" --backup="&lt;备份&gt;" --yes</code>。<br><b>隐私与范围：</b>恢复只替换 SQLite、模型配置与本机模型服务配置；当前控制台管理密钥文件保留，旧版中以该管理密钥加密的模型 API Key 仍须同机同 Windows 用户才能解密，跨电脑需重填模型 Key。备份加密口令不会上传或保存，请与备份分开保管。</div>
            <div class="backup-actions"><button class="btn ghost small" type="button" data-action="copy-text" data-text="${esc(`node scripts/fufu-restore.mjs --data-dir="${ov.server.dataDir}" --backup="<备份文件路径>" --yes`)}">${ICON.copy}复制恢复命令</button><span>数据目录：${esc(ov.server.dataDir)}</span></div>
          </div>
        </section>
        <section class="card settings-card">
          <div class="settings-card-head"><h3>安全边界</h3><p>项目以「电脑端账户体系 + 设备归属」为核心信任边界，Funnel 只负责把请求送到这台电脑。</p></div>
          <div class="kv-list">
            <div class="kv"><span>电脑控制台</span><strong class="good">仅本机 Host + 独立管理密钥</strong></div>
            <div class="kv"><span>模型 API Key</span><strong class="good">Windows DPAPI 加密落盘 · 接口永不回传</strong></div>
            <div class="kv"><span>手机账户与设备</span><strong>用户名 + 密码 · 本机邀请码注册 · 设备归属账户 · 可单独撤销/删除</strong></div>
            <div class="kv"><span>云端业务网关</span><strong>不需要，Funnel 仅做公网流量转发</strong></div>
          </div>
          <div class="note-box spaced">模型 API Key、本机备份工作密钥与当前控制台管理密钥使用 <b>Windows DPAPI（CurrentUser）</b> 加密后写入磁盘，明文只在服务进程内存中使用，只能由同一台电脑的同一 Windows 用户解密。换 Windows 账户或复制数据到其他电脑后需要重新填写模型密钥并重新获取控制台管理密钥。请为 Windows 账户设置登录密码，不要随意把 <span class="mono">data/config.json</span>、<span class="mono">data/admin-token.txt</span> 发给他人，也不要在路由器直接映射 8787 端口。</div>
          <div class="note-box spaced-sm"><b>本版本的已知边界：</b>本机模型与第三方 API 共用 OpenAI 兼容适配层；不同供应商的缓存统计字段可能不同。修改模型参数后新配置用于下一轮对话。对话原文仍保存在本机 SQLite，尚未做字段级加密；备份已默认加密并认证。公网模式仅建议在强管理员密码下临时使用。</div>
        </section>
      </div>
    </div>
  </div>`;
}

// ============================ 视图：关于 ============================
function aboutHtml() {
  const ov = state.overview;
  return `<div class="page-fade">
    <div class="about-page">
      <section class="card about-hero-card">
        <div class="about-emblem" aria-hidden="true">${ICON.mountain}</div>
        <div class="about-hero-main">
          <p class="eyebrow">ABOUT FUFU · LOCAL-FIRST AI</p>
          <h2>芙芙 <span class="about-ver">v${esc(ov.app.version)}</span></h2>
          <p class="about-tagline">把你的电脑变成只属于你的 AI 主机。手机浏览器只是窗口，账户、设备归属、推理、模型密钥和完整对话都留在电脑上。</p>
        </div>
        <div class="about-stamp"><span>PRIVATE</span><span>LOCAL</span><span>YOURS</span></div>
      </section>

      <div class="about-grid">
        <section class="card settings-card">
          <div class="about-card-icon">${ICON.spark}</div>
          <div class="settings-card-head"><h3>它是什么</h3><p>芙芙是一套「电脑端单机网关 + 手机端聊天 PWA」：电脑端提供 DSH 风格的本机控制台，手机端提供类似 DeepSeek 的流式聊天体验。手机通过电脑上的 Tailscale Funnel 公网 HTTPS 入口访问，不需要安装 VPN，也不需要自建云端业务网关。</p></div>
        </section>
        <section class="card settings-card">
          <div class="about-card-icon moss">${ICON.shield}</div>
          <div class="settings-card-head"><h3>隐私与信任边界</h3><p>手机端支持网页直接访问，但必须先使用用户名和密码登录；新账户注册需要本机管理员或电脑端提供的一次性邀请码，登录后设备自动归属该账户并同步账户历史。模型 API Key 只保存在电脑上，不会下发到手机，并用 Windows DPAPI 加密落盘；电脑控制台管理密钥同样使用 DPAPI 加密。Funnel 只转发请求，对话原文和日志保存在这台电脑的 SQLite 中。</p></div>
        </section>
        <section class="card settings-card">
          <div class="about-card-icon gold">${ICON.tokens}</div>
          <div class="settings-card-head"><h3>上下文自动压缩</h3><p>当上下文用到设定阈值时，芙芙会把较早的对话整理成一份结构化记忆摘要，最近几轮保留原文继续发送。再次触发时旧摘要与新归档内容滚动合并；摘要失败会自动回退为只保留最近原文，保证还能继续聊。原始消息永不删除，仍可在手机与电脑端回看。</p></div>
        </section>
        <section class="card settings-card">
          <div class="about-card-icon">${ICON.chat}</div>
          <div class="settings-card-head"><h3>开源与致谢</h3><p>项目仍随附 <b>qrcode-generator 2.0.4</b>（MIT License，© 2009 Kazuhiko Arase，历史打包代码与许可证保留）。Tailscale 是独立第三方服务。芙芙是独立项目，不代表或隶属于任何模型或聊天软件品牌。</p></div>
        </section>
      </div>

      <div class="about-foot-line">
        <span>芙芙 · 本地 AI 随身版 v${esc(ov.app.version)}</span>
        <span>你的问题，由你自己的电脑回答。</span>
      </div>
    </div>
  </div>`;
}

// ============================ 渲染调度 ============================
function openPhoneConnectModal() {
  const ov = state.overview || {}; const ts = ov.tailscale || {};
  const raw = String(ov.server?.publicUrl || (ts.online && ts.funnelActive ? ts.url : '') || '').trim().replace(/\/+$/, '');
  const url = /^https:\/\//i.test(raw) ? raw : '';
  if (!url) {
    els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true" aria-labelledby="connectPhoneTitle"><div class="modal-head"><div><p class="modal-kicker">CONNECT PHONE</p><h2 id="connectPhoneTitle">连接手机</h2></div><button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="关闭">${ICON.x}</button></div><div class="modal-body"><div class="note-box spaced"><strong>手机 HTTPS 入口尚未就绪</strong><p>通用安卓 App 的“扫码绑定电脑”只接受这台电脑生成的 HTTPS 地址。请先在电脑安装并登录 Tailscale，再打开首次配置向导完成 Funnel 授权；成功后回到这里即可复制入口和绑定二维码。</p><p>当前 Tailscale：${esc(ts.available ? (ts.online ? '已在线，Funnel 未生效' : '已安装，未登录或离线') : '本机未检测到')}。</p></div></div></div></div>`;
    return;
  }
  const uri = `fufu://connect?server=${encodeURIComponent(url)}`;
  const qr = qrcode(0, 'M'); qr.addData(uri); qr.make(); const qrSrc = qr.createDataURL(6, 4);
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop><div class="modal" role="dialog" aria-modal="true" aria-labelledby="connectPhoneTitle"><div class="modal-head"><div><p class="modal-kicker">CONNECT PHONE · 通用绑定入口</p><h2 id="connectPhoneTitle">连接手机</h2></div><button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="关闭">${ICON.x}</button></div><div class="modal-body"><div class="phone-connect-grid"><div><strong>通用安卓 App 绑定二维码</strong><img id="phoneConnectQr" class="phone-connect-qr" src="${esc(qrSrc)}" alt="芙芙通用App扫码绑定这台电脑二维码" width="220" height="220"><small>安装新版通用 Fufu APK → 打开后点“扫码绑定电脑” → 扫描此码。只保存这台电脑的 HTTPS 地址，不包含账户、密码、邀请码或登录令牌。</small></div><div class="phone-connect-copy"><div class="note-box"><strong>这台电脑的 HTTPS 入口</strong><code id="phoneConnectUrl">${esc(url)}</code></div><p>手机浏览器可直接打开上面的地址；普通成员仍需自行输入用户名、密码登录，新成员需另行使用一次性邀请码注册。</p><p>App 绑定内容：<code id="phoneConnectUri">${esc(uri)}</code></p><div class="backup-buttons"><button class="btn primary small" type="button" data-copy-connect="url">${ICON.copy}复制电脑入口</button><button class="btn soft small" type="button" data-copy-connect="uri">${ICON.copy}复制 App 绑定链接</button><a class="btn ghost small" href="/api/mobile/apk" download>下载通用安卓 App</a></div><small>服务器地址随 Tailscale Funnel 地址变化而变化；手机已有其他保存地址时，扫码或打开绑定链接会明确改绑。</small></div></div></div></div></div>`;
}
function renderView() {
  if (state.loading) return;
  updateChrome();
  const body = state.view === 'overview' ? overviewHtml()
    : state.view === 'devices' ? devicesHtml()
    : state.view === 'models' ? modelsHtml()
    : state.view === 'conversations' ? conversationsHtml()
    : state.view === 'logs' ? logsHtml()
    : state.view === 'settings' ? settingsHtml()
    : aboutHtml();
  const oldBody = els.viewRoot.querySelector('#convDetailBody');
  const oldScroll = oldBody ? oldBody.scrollTop : null;
  els.viewRoot.innerHTML = body;
  if (state.view === 'logs') state.renderedLogsSig = state.events.map((e) => e.id).join(',');
  if (oldScroll !== null) {
    const newBody = els.viewRoot.querySelector('#convDetailBody');
    if (newBody) newBody.scrollTop = oldScroll;
  }
}

// ============================ 操作 ============================
async function createAdminInvitation() {
  try {
    const ttlMinutes = Number($('adminInviteTtl')?.value || 1440);
    const data = await api('/api/admin/invitations', { method: 'POST', body: { ttlMinutes } });
    state.invitations = [data.invitation, ...state.invitations.filter((i) => i.code !== data.invitation.code)];
    renderView();
    toast(`已生成仅本机有效的邀请码 ${data.invitation.displayCode}`);
  } catch (err) { toast(err?.message || '生成邀请码失败'); }
}

async function revokeAdminInvitation(code) {
  try {
    await api(`/api/admin/invitations/${encodeURIComponent(code)}`, { method: 'DELETE' });
    toast('邀请码已撤销');
    await refreshData();
  } catch (err) { toast(err?.message || '撤销邀请码失败'); }
}

function openAccountModal(id) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) return;
  state.modal = { type: 'account', id: a.id };
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="accountModalTitle">
      <div class="modal-head">
        <div><p class="modal-kicker">ACCOUNT SETTINGS</p><h2 id="accountModalTitle">编辑账户</h2></div>
        <button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="关闭">${ICON.x}</button>
      </div>
      <form id="accountForm" autocomplete="off">
        <div class="modal-body"><div class="form-grid">
          <div class="field"><label for="af-username">用户名 <em>登录时使用</em></label><input id="af-username" name="username" type="text" required minlength="2" maxlength="24" value="${esc(a.username)}"></div>
          <div class="field"><label for="af-role">账户角色</label><select id="af-role" name="role"><option value="admin" ${a.role === 'admin' ? 'selected' : ''}>管理员（可在手机端生成邀请码）</option><option value="user" ${a.role === 'admin' ? '' : 'selected'}>普通账户</option></select></div>
          <div class="field full"><label for="af-password">重置登录密码 <em>留空表示不修改；填写后该账户所有手机需用新密码重新登录</em></label><input id="af-password" name="password" type="password" minlength="8" maxlength="72" autocomplete="new-password" placeholder="输入新密码（至少 8 位）；留空不修改"></div>
          <div class="key-note"><b>电脑端可以直接设置和修改管理员账户。</b>用户名用于手机端登录；把角色设为管理员后，该账户登录手机端也能生成本机邀请码。系统始终至少保留一个可用管理员。</div>
          <div class="form-error" data-modal-error hidden></div>
        </div></div>
        <div class="modal-foot"><span class="foot-note">修改管理员用户名后，手机端需用新用户名登录；已登录会话仍有效。</span><div class="foot-actions"><button class="btn ghost" type="button" data-action="close-modal">取消</button><button class="btn primary" type="submit">保存账户设置</button></div></div>
      </form>
    </div>
  </div>`;
  setTimeout(() => $('af-username')?.focus(), 30);
}

function openDeleteAccountModal(id) {
  const a = state.accounts.find((x) => x.id === id);
  if (!a) return;
  const activeAdmins = state.accounts.filter((x) => x.role === 'admin' && x.disabledAt === null).length;
  if (a.role === 'admin' && a.disabledAt === null && activeAdmins <= 1) {
    toast('不能删除最后一个可用的管理员账户');
    return;
  }
  state.modal = { type: 'delete-account', id: a.id };
  const roleLabel = a.role === 'admin' ? '管理员' : '普通账户';
  els.modalRoot.innerHTML = `<div class="modal-backdrop" data-modal-backdrop>
    <div class="modal delete-account-modal" role="dialog" aria-modal="true" aria-labelledby="deleteAccountTitle">
      <div class="modal-head">
        <div><p class="modal-kicker danger-kicker">IRREVERSIBLE · DELETE ACCOUNT</p><h2 id="deleteAccountTitle">永久删除账户？</h2></div>
        <button class="icon-btn modal-close" type="button" data-action="close-modal" aria-label="关闭">${ICON.x}</button>
      </div>
      <form id="deleteAccountConfirmForm" autocomplete="off">
        <div class="modal-body">
          <div class="delete-account-target">
            <span class="account-avatar danger-avatar">${esc([...(a.username || '近')][0].toUpperCase())}</span>
            <div><strong>${esc(a.username)}</strong><span><span class="badge ${a.role === 'admin' ? 'default' : ''}">${roleLabel}</span> · ${fmtNum(a.activeDeviceCount)} 台在线设备 · ${fmtNum(a.conversationCount)} 段对话</span></div>
          </div>
          <div class="delete-warning-box">
            <strong>${ICON.warn}此操作不可撤销，将立即永久删除该账户及以下数据：</strong>
            <ul class="delete-impact-list">
              <li><b>${fmtNum(a.deviceCount)}</b> 条设备会话记录（含 ${fmtNum(a.activeDeviceCount)} 台在线）——全部手机立即退出，旧令牌和密码无法再登录</li>
              <li><b>${fmtNum(a.conversationCount)}</b> 段对话与其中的全部原始消息、思考过程、部分回答、摘要、标题与用量</li>
              <li><b>${fmtNum(a.totalTokens)}</b> tokens 用量统计及该账户的设备/对话私有日志</li>
              <li>该账户生成但尚未使用的邀请码；已被使用的邀请历史会保留，但不再显示或关联该账户</li>
            </ul>
            <p>其他账户的对话、设备与模型配置不受影响。${a.role === 'admin' ? '<b>管理员账户只能由电脑端执行删除。</b>' : ''}</p>
          </div>
          <div class="field"><label for="deleteAccountConfirmInput">请输入用户名 <strong class="danger-username">${esc(a.username)}</strong> 以确认永久删除</label><input id="deleteAccountConfirmInput" name="confirmUsername" type="text" maxlength="24" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入上方完整用户名"></div>
          <div class="form-error" data-modal-error hidden></div>
        </div>
        <div class="modal-foot"><span class="foot-note">建议先在「对话记录」导出 JSON 备份；删除后无法从芙芙恢复。</span><div class="foot-actions"><button class="btn ghost" type="button" data-action="close-modal">取消</button><button class="btn danger" type="submit">${ICON.trash}永久删除账户</button></div></div>
      </form>
    </div>
  </div>`;
  setTimeout(() => $('deleteAccountConfirmInput')?.focus(), 30);
}

async function revokeDevice(id, btn) {
  try {
    await api(`/api/admin/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('已撤销这台设备的访问权限');
    await refreshData();
  } catch (err) { toast(err?.message || '撤销失败'); }
}

async function toggleModel(id, btn) {
  const m = state.models.find((x) => x.id === id);
  if (!m) return;
  try {
    await api(`/api/admin/models/${encodeURIComponent(id)}`, { method: 'PUT', body: { enabled: !m.enabled } });
    toast(!m.enabled ? `已把「${m.name}」开放给手机` : `已关闭「${m.name}」，手机不再显示它`);
    await refreshData();
  } catch (err) { toast(err?.message || '更新失败'); }
}

async function testModel(id) {
  if (state.testing) return;
  state.testing = id;
  state.testResults[id] = null;
  renderView();
  try {
    const data = await api(`/api/admin/models/${encodeURIComponent(id)}/test`, { method: 'POST' });
    state.testResults[id] = data.result;
    toast(data.result.ok ? '模型连接测试通过' : '测试有结果，请查看提示');
  } catch (err) { state.testResults[id] = { ok: false, message: err?.message || '测试请求失败' }; toast(err?.message || '测试失败'); }
  finally { state.testing = null; renderView(); }
}

async function deleteModel(id) {
  try {
    await api(`/api/admin/models/${encodeURIComponent(id)}`, { method: 'DELETE' });
    delete state.testResults[id];
    toast('已移除模型配置');
    await refreshData();
  } catch (err) { toast(err?.message || '移除失败'); }
}

async function defaultModel(id) {
  try {
    await api(`/api/admin/models/${encodeURIComponent(id)}`, { method: 'PUT', body: { isDefault: true } });
    toast('已设为默认模型，新对话会默认使用它');
    await refreshData();
  } catch (err) { toast(err?.message || '设置失败'); }
}

async function deleteConversation(id) {
  try {
    await api(`/api/admin/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('已从电脑端清理这段对话');
    state.selectedConvId = null;
    state.convDetail = null;
    await refreshData({ withDetail: true });
  } catch (err) { toast(err?.message || '清理失败'); }
}

async function purgeDevice(id) {
  try {
    state.dataEpoch++;
    const res = await api(`/api/admin/devices/${encodeURIComponent(id)}/permanent`, { method: 'DELETE' });
    toast(res.preservedConversations ? `已删除设备「${res.deviceName}」；账户的 ${res.preservedConversations} 段关联对话历史保留` : `已删除设备「${res.deviceName}」`);
    await refreshData();
  } catch (err) { toast(err?.message || '删除设备失败'); }
}

async function clearAllConversations() {
  try {
    state.dataEpoch++;
    const res = await api('/api/admin/conversations', { method: 'DELETE' });
    state.selectedConvId = null;
    state.convDetail = null;
    toast(`已清空全部对话（${res.deletedConversations} 段）`);
    await refreshData({ withDetail: false });
  } catch (err) { toast(err?.message || '清空对话失败'); }
}

async function clearAllLogs() {
  try {
    state.dataEpoch++;
    const res = await api('/api/admin/events', { method: 'DELETE' });
    state.events = [];
    state.logFilter = 'all';
    state.renderedLogsSig = '';
    toast(`已清空全部日志（${res.deleted} 条）`);
    await refreshData();
  } catch (err) { toast(err?.message || '清空日志失败'); }
}

async function deleteSingleEvent(id) {
  try {
    state.dataEpoch++;
    await api(`/api/admin/events/${encodeURIComponent(id)}`, { method: 'DELETE' });
    state.events = state.events.filter((e) => Number(e.id) !== Number(id));
    toast('已删除 1 条日志');
    if (state.view === 'logs') {
      state.renderedLogsSig = state.events.map((e) => e.id).join(',');
      renderView();
    } else {
      await refreshData({ silent: true });
    }
  } catch (err) {
    toast(err?.message || '删除日志失败');
    if (err?.status === 404) refreshData({ silent: true });
  }
}

async function toggleFunnel(enable) {
  if (state.funnelBusy) return;
  if (enable && !window.confirm('高风险提示：Tailscale Funnel 会把芙芙登录入口开放给整个互联网，安全性依赖强密码、限速等防护。更私密的选择是 Tailscale 私有 Serve。\n\n确认仍要开启公网 Funnel 吗？')) return;
  state.funnelBusy = true;
  renderView();
  try {
    const res = await api('/api/admin/funnel', { method: 'POST', body: { action: enable ? 'enable' : 'disable', acknowledgePublicRisk: enable ? true : undefined } });
    toast(res.message || (enable ? 'Funnel 已开启' : 'Funnel 已关闭'));
  } catch (err) {
    if (err?.code === 'admin_auth_required' || err?.status === 401) {
      adminToken = '';
      try { sessionStorage.removeItem(ADMIN_TOKEN_KEY); } catch { /* ignore */ }
      state.overview = null;
      state.funnelBusy = false;
      renderAdminLock(err.message || '需要电脑端管理密钥。');
      return;
    }
    toast(err?.message || 'Funnel 操作失败');
  } finally {
    state.funnelBusy = false;
    await refreshData();
  }
}

async function downloadExport() {
  try {
    const res = await fetch('/api/admin/export', { headers: adminToken ? { 'X-Admin-Token': adminToken } : {} });
    if (!res.ok) {
      let data = null;
      try { data = await res.json(); } catch { /* ignore */ }
      const err = new Error(data?.error?.message || `导出失败（HTTP ${res.status}）`);
      err.code = data?.error?.type; err.status = res.status;
      throw err;
    }
    const blob = await res.blob();
    const disposition = res.headers.get('content-disposition') || '';
    const match = /filename="([^"]+)"/.exec(disposition);
    const filename = match ? match[1] : `fufu-export-${Date.now()}.json`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('已导出全部记录（JSON）');
  } catch (err) {
    if (err?.code === 'admin_auth_required' || err?.status === 401) {
      adminToken = '';
      try { sessionStorage.removeItem(ADMIN_TOKEN_KEY); } catch { /* ignore */ }
      state.overview = null;
      renderAdminLock(err.message || '需要电脑端管理密钥。');
      return;
    }
    toast(err?.message || '导出失败');
  }
}

async function createLocalBackup(btn) {
  if (btn) btn.disabled = true;
  try {
    const passInput = document.getElementById('backupPassphrase'); const passphrase = passInput ? passInput.value : '';
    if (passphrase && passphrase.length < 8) { toast('备份口令至少需要 8 个字符；留空则使用本机自动加密'); if (btn) btn.disabled = false; return; }
    const res = await api('/api/admin/backups', { method: 'POST', body: { label: '', passphrase: passphrase || undefined } }); if (passInput) passInput.value = '';
    toast(`加密备份已创建：${res.backup.manifest.encryption.mode === 'passphrase' ? '口令加密，可跨电脑恢复' : '本机 DPAPI 密钥加密'}（${Math.round(res.backup.size / 1024)} KB）`);
    await refreshData();
  } catch (err) { toast(err?.message || '创建备份失败'); if (btn) btn.disabled = false; }
}

async function downloadBackup(name) {
  try {
    const res = await fetch(`/api/admin/backups/${encodeURIComponent(name)}/download`, { headers: adminToken ? { 'X-Admin-Token': adminToken } : {} });
    if (!res.ok) { let msg = `下载失败（HTTP ${res.status}）`; try { msg = (await res.json())?.error?.message || msg; } catch { /* ignore */ } throw new Error(msg); }
    const blob = await res.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1500);
    toast('备份下载已开始；归档已加密认证，请把口令与备份分开保管');
  } catch (err) { toast(err?.message || '下载备份失败'); }
}

async function restoreLocalBackup(name, mode, btn) {
  if (state.restoreBusy) return;
  let passphrase;
  if (mode === 'passphrase') {
    passphrase = window.prompt('这是口令加密备份。请输入导出时设置的备份口令（不会保存）：', '');
    if (passphrase === null) return;
    if (!passphrase) { toast('口令备份需要输入备份口令'); return; }
  }
  if (!window.confirm(`确定要从备份「${name}」恢复吗？\n\n网关将停止接单并关闭数据库，然后替换聊天数据库与模型配置；当前数据会先自动保存为加密的“恢复前自动”快照。恢复失败会回滚。完成后中控台自动重新加载，期间手机/网关会短暂离线。`)) return;
  state.restoreBusy = true; if (btn) { btn.disabled = true; btn.textContent = '校验并恢复中…'; }
  try {
    const res = await api(`/api/admin/backups/${encodeURIComponent(name)}/restore`, { method: 'POST', body: { confirm: true, passphrase: passphrase || undefined } });
    if (!res.ok || !res.restarting) throw new Error(res?.error?.message || '网关没有接受恢复请求');
    toast('备份已通过认证，网关正在安全恢复并重启…');
    setTimeout(() => { try { location.reload(); } catch { /* ignore */ } }, 6500);
  } catch (err) {
    state.restoreBusy = false; if (btn) { btn.disabled = false; btn.textContent = '恢复'; }
    toast(err?.message || '发起恢复失败，当前数据未改动', { duration: 6500 });
  }
}

async function generateAdminPairing(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await api('/api/admin/admin-devices/pairing-codes', { method: 'POST', body: { nameHint: '管理员手机', ttlMinutes: 5 } });
    const payload = { v: 1, type: 'fufu-admin-pair', serverUrl: res.serverUrl || '', username: res.adminUsername, code: res.code, expiresAt: res.expiresAt };
    const query = new URLSearchParams({ v: '1', server: payload.serverUrl, username: payload.username, code: payload.code, expiresAt: String(payload.expiresAt) }).toString();
    const uri = `fufu://admin-pair?${query}`;
    const qr = qrcode(0, 'M'); qr.addData(uri); qr.make();
    state.adminPairing = { payload, uri, qr: qr.createDataURL(6, 4), expiresAt: res.expiresAt };
    await refreshData();
    toast('一次性配对码已生成；5 分钟内用新版管理员手机扫描，仅可使用一次');
  } catch (err) { toast(err?.message || '生成配对码失败'); if (btn) btn.disabled = false; }
}

async function revokeAdminDevice(id, name, btn) {
  if (!id) return;
  return showConfirm({ title: `确认撤销管理员可信手机「${name}」？`, detail: '该手机的所有管理员登录会话会立即失效，之后必须在本机重新配对；其他普通账户与本机控制台不受影响。', confirmLabel: '确认撤销', onConfirm: async () => { const res = await api(`/api/admin/admin-devices/${encodeURIComponent(id)}`, { method: 'DELETE' }); await refreshData(); toast(`已撤销管理员可信设备及 ${res.revokedSessions || 0} 个登录会话`); } });
}
async function revokeAdminDeviceLegacy(id, name, btn) {
  if (!id) return;
  if (!window.confirm(`确定撤销管理员可信设备「${name}」吗？\n\n该手机的所有管理员登录会话会立即失效，之后必须在本机重新配对。其他普通账户不受影响，本机管理控制台仍可使用。`)) return;
  if (btn) btn.disabled = true;
  try { const res = await api(`/api/admin/admin-devices/${encodeURIComponent(id)}`, { method: 'DELETE' }); await refreshData(); toast(`已撤销管理员可信设备及 ${res.revokedSessions || 0} 个登录会话`); }
  catch (err) { toast(err?.message || '撤销设备失败'); if (btn) btn.disabled = false; }
}

async function handleViewClick(e) {
  const actionEl = e.target.closest('[data-action]');
  if (actionEl) {
    const action = actionEl.dataset.action;
    const id = actionEl.dataset.id;
    if (action === 'new-invite') return createAdminInvitation();
    if (action === 'copy-invite') { toast(await copyText(actionEl.dataset.code || '') ? '邀请码已复制，发给对方即可注册' : '复制失败'); return; }
    if (action === 'revoke-invite') { const code = actionEl.dataset.code; const inv = state.invitations.find((x) => x.code === code); return showConfirm({ title: `确认撤销邀请码「${inv?.displayCode || code}」？`, detail: '撤销后，该一次性邀请码不能再用于注册新成员；已经注册的账户不受影响。', confirmLabel: '确认撤销', onConfirm: () => revokeAdminInvitation(code) }); }
    if (action === 'edit-account') return openAccountModal(id);
    if (action === 'delete-account') { const a = state.accounts.find((x) => x.id === id); if (!a) return; const activeAdmins = state.accounts.filter((x) => x.role === 'admin' && !x.disabledAt).length; if (a.role === 'admin' && !a.disabledAt && activeAdmins <= 1) { toast('不能删除最后一个可用的管理员账户'); return; } return showConfirm({ title: `确认永久删除账户「${a.username}」？`, detail: `此操作不可恢复：将删除 ${fmtNum(a.deviceCount)} 条设备记录、${fmtNum(a.conversationCount)} 段对话及其消息，并立即撤销该账户的登录。`, onConfirm: async () => { const res = await api('/api/admin/accounts/' + encodeURIComponent(a.id), { method: 'DELETE' }); const c = res.counts || {}; toast('已永久删除账户「' + a.username + '」及其 ' + fmtNum(c.devices ?? a.deviceCount) + ' 条设备记录、' + fmtNum(c.conversations ?? a.conversationCount) + ' 段对话、' + fmtNum(c.messages || 0) + ' 条消息'); await refreshData(); } }); }
    if (action === 'copy-text') {
      toast(await copyText(actionEl.dataset.text || '') ? '已复制到剪贴板' : '复制失败');
      return;
    }
    if (action === 'revoke-device') { const d = state.devices.find((x) => x.id === id); return showConfirm({ title: `确认撤销设备「${d?.name || '此设备'}」？`, detail: '撤销后该设备需要重新登录；账户和聊天记录不会因此删除。', confirmLabel: '确认撤销', onConfirm: () => revokeDevice(id, actionEl) }); }
    if (action === 'purge-device') { const d = state.devices.find((x) => x.id === id); return showConfirm({ title: `确认删除设备「${d?.name || '此设备'}」？`, detail: '将删除这条设备登录记录并使其访问失效；账户的聊天历史会保留。', onConfirm: () => purgeDevice(id) }); }
    if (action === 'toggle-model') return toggleModel(id, actionEl);
    if (action === 'test-model') return testModel(id);
    if (action === 'scan-local-models') return scanLocalModels();
    if (action === 'image-health') { try { const res = await api('/api/admin/image-config/health'); state.imageConfig = { ...(state.imageConfig || {}), ...res }; renderView(); toast(res.health?.ok ? '已连接本机 ComfyUI' : ('连接失败：' + (res.health?.error || '不可达'))); } catch (err) { toast(err?.message || '检查连接失败'); } return; }
    if (action === 'use-local-model') {
      const configId = actionEl.dataset.configId || '';
      const existing = configId ? state.models.find((m) => m.id === configId) : null;
      if (existing) return openModelModal(existing.id, { model: actionEl.dataset.model || existing.model });
      const url = String(actionEl.dataset.url || ''); const name = String(actionEl.dataset.name || '本机模型');
      return openModelModal(null, { name: `${name} · ${actionEl.dataset.model || ''}`.slice(0, 60), kind: 'local', baseUrl: url.endsWith('/') ? url : url + '/', model: actionEl.dataset.model || '' });
    }
    if (action === 'edit-model') return openModelModal(id);
    if (action === 'add-model') return openModelModal(null);
    if (action === 'delete-model') { const m = state.models.find((x) => x.id === id); return showConfirm({ title: `确认删除模型「${m?.name || '此模型'}」？`, detail: '删除后手机将不能再调用此模型，模型配置与保存的 API Key 会移除；历史聊天不会被删除。', onConfirm: () => deleteModel(id) }); }
    if (action === 'default-model') return defaultModel(id);
    if (action === 'open-conv') return openConversation(id);
    if (action === 'delete-conv') { const cv = state.conversations.find((x) => x.id === id); return showConfirm({ title: `确认删除对话「${cv?.title || '未命名对话'}」？`, detail: '将永久删除这段对话及其中的消息与图片记录，不能从电脑端恢复；请确认已不再需要。', onConfirm: () => deleteConversation(id) }); }
    if (action === 'filter-logs') { state.logFilter = actionEl.dataset.filter; renderView(); return; }
    if (action === 'delete-event') return deleteSingleEvent(id);
    if (action === 'clear-logs') return showConfirm({ title: '确认清空全部使用日志？', detail: `将永久删除当前安全保留的 ${state.events.length} 条日志记录，不影响聊天记录与账户。`, confirmLabel: '确认清空', onConfirm: () => clearAllLogs() });
    if (action === 'clear-conversations') return showConfirm({ title: '确认清空全部对话？', detail: '将永久删除这台主机上所有账户的对话、消息与图片记录。账户、模型和设备记录保留，但聊天内容无法恢复。', confirmLabel: '确认清空', onConfirm: () => clearAllConversations() });
    if (action === 'funnel-toggle') return toggleFunnel(actionEl.dataset.enable === '1');
    if (action === 'export-all') return downloadExport();
    if (action === 'create-backup') return createLocalBackup(actionEl);
    if (action === 'download-backup') return downloadBackup(actionEl.dataset.name || '');
    if (action === 'restore-backup') return restoreLocalBackup(actionEl.dataset.name || '', actionEl.dataset.mode || '', actionEl);
    if (action === 'generate-admin-pairing') return generateAdminPairing(actionEl);
    if (action === 'revoke-admin-device') return revokeAdminDevice(actionEl.dataset.id || '', actionEl.dataset.name || '', actionEl);
    if (action === 'dismiss-pairing') { state.adminPairing = null; return refreshData(); }
    if (action === 'refresh-data') return refreshData().then(() => toast('数据已刷新'));
    if (action === 'open-onboarding') { onboarding.open(); return; }
    return;
  }
  const nav = e.target.closest('[data-view]');
  if (nav) return setView(nav.dataset.view);
}

function showModalError(message) {
  const el = els.modalRoot.querySelector('[data-modal-error]');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

async function handleModalSubmit(e) {
  if (e.target.id === 'deleteAccountConfirmForm') {
    e.preventDefault();
    const a = state.accounts.find((x) => x.id === state.modal?.id);
    if (!a) { closeModal(); return; }
    const typed = String(new FormData(e.target).get('confirmUsername') || '').trim();
    if (typed !== a.username) { showModalError('输入的用户名不匹配，请完整输入目标账户的用户名后再确认。'); return; }
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const res = await api(`/api/admin/accounts/${encodeURIComponent(a.id)}`, { method: 'DELETE' });
      closeModal();
      const c = res.counts || {};
      toast(`已永久删除账户「${a.username}」及 ${fmtNum(c.devices ?? a.deviceCount)} 条设备记录、${fmtNum(c.conversations ?? a.conversationCount)} 段对话、${fmtNum(c.messages || 0)} 条消息`);
      await refreshData();
    } catch (err) {
      showModalError(err?.message || '删除账户失败，未改动任何账户数据。');
      if (btn) btn.disabled = false;
    }
    return;
  }
  if (e.target.id === 'accountForm') {
    e.preventDefault();
    const f = new FormData(e.target);
    const payload = { username: String(f.get('username') || '').trim(), role: String(f.get('role') || 'user') };
    const password = String(f.get('password') || '');
    if (password) payload.password = password;
    if (payload.username.length < 2) { showModalError('用户名至少需要 2 个字符。'); return; }
    if (password && password.length < 8) { showModalError('新密码至少需要 8 个字符。'); return; }
    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const res = await api(`/api/admin/accounts/${encodeURIComponent(state.modal.id)}`, { method: 'PUT', body: payload });
      closeModal();
      toast(res.passwordReset ? '账户设置已保存；密码已重置，旧手机登录已失效' : '账户设置已保存');
      await refreshData();
    } catch (err) {
      showModalError(err?.message || '保存账户设置失败');
      if (btn) btn.disabled = false;
    }
    return;
  }
  if (e.target.id !== 'modelForm') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const editingId = state.modal?.id || null;
  const payload = {
    name: String(f.get('name') || '').trim(),
    kind: String(f.get('kind') || 'thirdparty'),
    baseUrl: String(f.get('baseUrl') || '').trim(),
    model: String(f.get('model') || '').trim(),
    contextWindow: Number(f.get('contextWindow')),
    maxTokens: Number(f.get('maxTokens')),
    temperature: Number(f.get('temperature')),
    topP: Number(f.get('topP')),
    enabled: f.get('enabled') === 'on',
    isDefault: f.get('isDefault') === 'on',
    reasoning: f.get('reasoning') === 'on',
    thinkingControl: String(f.get('thinkingControl') || ''),
    autoCompress: f.get('autoCompress') === 'on',
    compressThreshold: Number(f.get('compressThreshold')),
    compressRecentTokens: Number(f.get('compressRecentTokens')),
    summaryMaxTokens: Number(f.get('summaryMaxTokens'))
  };
  const key = String(f.get('apiKey') || '').trim();
  if (key) payload.apiKey = key;
  if (!payload.name || !payload.baseUrl || !payload.model) { showModalError('请填写显示名称、API 地址与上游模型 ID。'); return; }
  if (!Number.isFinite(payload.contextWindow) || payload.contextWindow < 512) { showModalError('上下文窗口至少为 512 tokens。'); return; }
  if (!Number.isFinite(payload.maxTokens) || payload.maxTokens < 1) { showModalError('单次最大输出必须大于 0。'); return; }
  if (!Number.isFinite(payload.compressThreshold) || payload.compressThreshold < 0.3 || payload.compressThreshold > 0.9) { showModalError('自动压缩触发阈值应在 0.30 到 0.90 之间。'); return; }
  if (!Number.isFinite(payload.compressRecentTokens) || payload.compressRecentTokens < 256) { showModalError('保留最近原文至少 256 tokens。'); return; }
  if (!Number.isFinite(payload.summaryMaxTokens) || payload.summaryMaxTokens < 256 || payload.summaryMaxTokens > 8192) { showModalError('记忆摘要上限应在 256 到 8192 tokens 之间。'); return; }
  const submitBtn = e.target.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  try {
    if (editingId) await api(`/api/admin/models/${encodeURIComponent(editingId)}`, { method: 'PUT', body: payload });
    else await api('/api/admin/models', { method: 'POST', body: payload });
    closeModal();
    toast(editingId ? '模型配置已保存' : '已添加模型，按需打开开关并测试连接');
    await refreshData();
  } catch (err) {
    showModalError(err?.message || '保存失败');
    if (submitBtn) submitBtn.disabled = false;
  }
}

async function handleSettingsSubmit(e) {
  if (e.target.id !== 'settingsForm') return;
  e.preventDefault();
  const f = new FormData(e.target);
  const payload = { serverName: String(f.get('serverName') || '').trim(), publicUrl: String(f.get('publicUrl') || '').trim() };
  if (!payload.serverName) { toast('主机名称不能为空'); return; }
  const btn = e.target.querySelector('button[type="submit"]');
  if (btn) btn.disabled = true;
  try {
    await api('/api/admin/settings', { method: 'POST', body: payload });
    toast('主机设置已保存');
    await refreshData();
  } catch (err) {
    toast(err?.message || '保存主机设置失败');
    if (btn) btn.disabled = false;
  }
}

// ============================ 全局事件 ============================
let searchTimer = null;
function bindEvents() {
  document.querySelector('.side-nav').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (btn) setView(btn.dataset.view);
  });
  $('phoneConnectBtn')?.addEventListener('click', openPhoneConnectModal);
  els.refreshBtn.addEventListener('click', async () => {
    els.refreshBtn.disabled = true;
    await refreshData({ withDetail: state.view === 'conversations' });
    if (state.view === 'conversations') renderView();
    els.refreshBtn.disabled = false;
    toast('数据已刷新');
  });
  els.viewRoot.addEventListener('click', handleViewClick);
  els.viewRoot.addEventListener('submit', async (e) => {
    if (e.target.id === 'unlockForm') {
      e.preventDefault();
      const value = String(new FormData(e.target).get('token') || '').trim();
      const errorEl = els.viewRoot.querySelector('[data-lock-error]');
      if (!value) { if (errorEl) { errorEl.hidden = false; errorEl.textContent = '请输入管理密钥。'; } return; }
      adminToken = value;
      try { sessionStorage.setItem(ADMIN_TOKEN_KEY, adminToken); } catch { /* ignore */ }
      els.viewRoot.innerHTML = '<div class="loading-state"><span class="loading-ring"></span><p>正在验证管理密钥…</p></div>';
      state.loading = true;
      await refreshData();
      onboarding.auto();
      return;
    }
    if (e.target.id === 'settingsForm') handleSettingsSubmit(e);
    if (e.target.id === 'imageConfigForm') {
      e.preventDefault(); const f = new FormData(e.target); const errEl = $('imageConfigError'); const pair = (name) => { const t = String(f.get(name) || '').trim(); if (!t) return null; const parts = t.split(','); if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) throw new Error(name + ' 映射格式必须为 节点ID,输入名'); return [parts[0].trim(), parts[1].trim()]; };
      try { const wt = String(f.get('workflow') || '').trim(); let workflow = null; if (wt) { try { workflow = JSON.parse(wt); } catch { throw new Error('工作流不是有效 JSON'); } } const mapping = { positive: pair('positive'), negative: pair('negative'), width: pair('width'), height: pair('height'), seed: pair('seed') }; const btn = e.target.querySelector('button[type="submit"]'); if (btn) btn.disabled = true; try { const res = await api('/api/admin/image-config', { method: 'PUT', body: { enabled: f.get('enabled') === 'on', url: String(f.get('url') || ''), workflow, mapping, timeoutMs: Number(f.get('timeout') || 300) * 1000 } }); state.imageConfig = res; renderView(); toast(res.configured ? '自动生图配置已保存并启用' : '图像配置已保存（未启用）'); } finally { if (btn) btn.disabled = false; } } catch (err) { if (errEl) { errEl.hidden = false; errEl.textContent = err?.message || '保存图像配置失败'; } toast(err?.message || '保存图像配置失败'); }
    }
  });
  els.viewRoot.addEventListener('input', (e) => {
    if (e.target.id === 'convSearch') {
      state.convQuery = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { refreshConversationsOnly(); }, 240);
    }
  });
  els.modalRoot.addEventListener('click', (e) => {
    if (e.target.matches?.('[data-modal-backdrop]')) { closeModal(); return; }
    if (e.target.closest?.('[data-action="close-modal"]')) closeModal();
    if (e.target.closest?.('[data-action="confirm-cancel"]')) { closeModal(); return; }
    const confirmBtn = e.target.closest?.('[data-action="confirm-accept"]'); if (confirmBtn) { acceptConfirm(confirmBtn); return; }
    const copyConnect = e.target.closest?.('[data-copy-connect]');
    if (copyConnect) {
      const value = copyConnect.dataset.copyConnect === 'url' ? ($('phoneConnectUrl')?.textContent || '') : ($('phoneConnectUri')?.textContent || '');
      if (value) copyText(value).then((ok) => toast(ok ? (copyConnect.dataset.copyConnect === 'url' ? '已复制这台电脑的手机入口' : '已复制通用 App 的绑定链接') : '复制失败，请长按文本手动复制'));
    }
  });
  els.modalRoot.addEventListener('submit', handleModalSubmit);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.modal) closeModal();
  });
  window.addEventListener('beforeunload', () => { clearTimeout(searchTimer); });
}

async function init() {
  const notice = mountFirstRunNotice();
  bindEvents();
  await refreshData();
  if (notice) {
    const waitNotice = setInterval(() => {
      if (document.getElementById('firstRunNotice')) return;
      clearInterval(waitNotice);
      onboarding.auto();
    }, 250);
  } else {
    onboarding.auto();
  }
  setInterval(() => {
    if (document.hidden || state.modal || state.refreshing) return;
    refreshData({ silent: true });
  }, 5000);
}

init();
