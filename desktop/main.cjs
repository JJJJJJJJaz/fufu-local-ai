'use strict';

/**
 * 芙芙启动器 · Electron 主进程
 * 负责：托盘、桌面控制台窗口、启动/停止本地网关、可选开机自启与阻止睡眠。
 * 不包含任何模型、账户或密钥；真实数据始终位于用户数据目录之外/独立 data 目录。
 */
const { app, BrowserWindow, Tray, Menu, dialog, shell, nativeImage, powerSaveBlocker } = require('electron');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const PRODUCT = '芙芙启动器';
const APP_UID = 'FufuLauncher';
const HOST = '127.0.0.1';
const PORT = Number(process.env.APP_PORT || 8787);
const SMOKE = process.argv.includes('--smoke-test');
const SMOKE_RESULT = process.env.FUFU_SMOKE_RESULT || '';
const APP_ROOT = __dirname;

app.setName(APP_UID);
let mainWindow = null;
let tray = null;
let gatewayProcess = null;
let gatewayStartedByUs = false;
let isQuitting = false;
let sleepBlockerId = null;
let lastError = '';
function dbg(message) {
  if (!SMOKE_RESULT) return;
  try { fs.appendFileSync(SMOKE_RESULT + '.log', `${new Date().toISOString()} ${message}\n`, 'utf8'); } catch { /* ignore */ }
}

function userDataDir() {
  return path.join(app.getPath('appData'), APP_UID);
}

function resolveDataDir() {
  const explicit = String(process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || '').trim();
  if (explicit) return path.resolve(explicit);
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(userDataDir(), 'launcher.json'), 'utf8'));
    if (cfg && typeof cfg.dataDir === 'string' && cfg.dataDir.trim()) return path.resolve(cfg.dataDir.trim());
  } catch { /* 首次运行没有个人配置：使用通用默认数据目录 */ }
  // 便携/本机部署：若可执行文件同级存在 data 目录，优先使用它，方便把数据和程序放在同一目录迁移。
  const siblingData = path.join(path.dirname(process.execPath), 'data');
  if (fs.existsSync(siblingData)) return siblingData;
  return path.join(userDataDir(), 'data');
}

function writeSmoke(extra = {}) {
  if (!SMOKE || !SMOKE_RESULT) return;
  try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: true, product: PRODUCT, version: app.getVersion(), dataDir: DATA_DIR, port: PORT, gatewayStartedByUs, ...extra }, null, 2), 'utf8'); } catch { /* ignore */ }
}

let DATA_DIR = '';

async function pingGateway(timeoutMs = 900) {
  try {
    const res = await fetch(`http://${HOST}:${PORT}/api/ping`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = await res.json();
    return data && ['fufu-local-ai', 'jinshan-local-ai'].includes(data.app) ? data : null;
  } catch { return null; }
}

async function readAdminToken() {
  const file = path.join(DATA_DIR, 'admin-token.txt');
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8').trim(); } catch { return ''; }
  if (!raw) return '';
  if (!raw.startsWith('dpapi:v1:')) return raw; // 旧版明文（仅兼容；启动网关后会自动迁移）
  try {
    const mod = await import(pathToFileURL(path.join(APP_ROOT, 'src', 'dpapi.mjs')).href);
    return mod.unprotectSecret(raw);
  } catch (err) { lastError = `无法解密管理密钥：${err?.message || err}`; return ''; }
}

async function ensureGateway() {
  DATA_DIR = resolveDataDir();
  dbg(`ensureGateway dataDir=${DATA_DIR}`);
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const existing = await pingGateway();
  if (existing) return { alreadyRunning: true };
  try {
    // Electron 自带 Node 版本可能不含 node:sqlite；网关由随安装包提供的现代 Node.js 独立进程运行。
    const resDir = process.resourcesPath || path.join(path.dirname(process.execPath), 'resources');
    const candidates = [process.env.FUFU_NODE_EXE, path.join(resDir, 'node', 'node.exe'), 'C:\\Program Files\\nodejs\\node.exe', 'node'].filter(Boolean);
    const nodeExe = candidates.find((p) => p === 'node' || fs.existsSync(p));
    if (!nodeExe) throw new Error('未找到 Node.js 运行时（需要含 node:sqlite 的 Node.js 22.5+）。');
    const logs = path.join(DATA_DIR, 'logs');
    fs.mkdirSync(logs, { recursive: true });
    const outFd = fs.openSync(path.join(logs, 'desktop-gateway.out.log'), 'a');
    const errFd = fs.openSync(path.join(logs, 'desktop-gateway.err.log'), 'a');
    dbg(`spawn ${nodeExe}`);
    gatewayProcess = spawn(nodeExe, [path.join(APP_ROOT, 'server.mjs')], {
      cwd: APP_ROOT, windowsHide: true, detached: false,
      env: { ...process.env, APP_HOST: HOST, APP_PORT: String(PORT), JINSHAN_DATA_DIR: DATA_DIR },
      stdio: ['ignore', outFd, errFd]
    });
    try { fs.closeSync(outFd); fs.closeSync(errFd); } catch { /* ignore */ }
    gatewayProcess.on('exit', (code, signal) => { dbg(`gateway exit code=${code} signal=${signal}`); gatewayProcess = null; });
    gatewayStartedByUs = true;
    let ready = null;
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (!gatewayProcess) throw new Error('网关进程提前退出，请检查 data/logs/desktop-gateway.err.log。');
      ready = await pingGateway(700);
      if (ready) break;
    }
    if (!ready) throw new Error('网关启动超时（25 秒内未就绪）。');
    dbg('gateway ready pid=' + gatewayProcess?.pid);
    return { alreadyRunning: false };
  } catch (err) {
    lastError = err?.message || String(err);
    dbg(`ensureGateway ERR ${err?.stack || lastError}`);
    if (gatewayProcess) { try { gatewayProcess.kill(); } catch { /* ignore */ } gatewayProcess = null; }
    gatewayStartedByUs = false;
    throw err;
  }
}

async function stopGatewayFromApp() {
  if (!gatewayProcess || !gatewayStartedByUs) return { stopped: false, reason: 'external' };
  const child = gatewayProcess;
  try { child.kill(); } catch { /* ignore */ }
  await new Promise((resolve) => { const timer = setTimeout(resolve, 2500); child.once('exit', () => { clearTimeout(timer); resolve(); }); if (child.exitCode !== null) { clearTimeout(timer); resolve(); } });
  gatewayProcess = null; gatewayStartedByUs = false;
  return { stopped: true };
}

function adminUrl(token) {
  return `http://${HOST}:${PORT}/admin${token ? '#token=' + encodeURIComponent(token) : ''}`;
}

async function openConsole() {
  dbg('openConsole start');
  try {
    await ensureGateway();
  } catch (err) {
    dbg('openConsole caught '+String(err?.stack || err));
    dialog.showErrorBox(PRODUCT, `无法启动芙芙网关：${err?.message || err}\n\n端口 ${PORT} 可能被占用，或数据目录不可写。`);
    return;
  }
  const token = await readAdminToken();
  dbg(`admin token length=${token.length}`);
  const target = adminUrl(token);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.webContents.getURL() !== target) await mainWindow.loadURL(target);
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show(); mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1440, height: 960, minWidth: 1040, minHeight: 700, show: false,
    title: `${PRODUCT} · 电脑端`, backgroundColor: '#15130f', autoHideMenuBar: true,
    icon: path.join(APP_ROOT, 'public', 'icons', 'icon-192.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
  });
  mainWindow.once('ready-to-show', () => { mainWindow.show(); if (SMOKE) setTimeout(() => app.quit(), 700); });
  mainWindow.webContents.on('did-finish-load', () => {
    if (!SMOKE) return;
    try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: true, product: PRODUCT, version: app.getVersion(), dataDir: DATA_DIR, port: PORT, gatewayStartedByUs, url: adminUrl('').replace('admin', 'admin'), title: mainWindow.getTitle() }, null, 2), 'utf8'); } catch { /* ignore */ }
    setTimeout(() => app.quit(), 500);
  });
  mainWindow.webContents.on('did-fail-load', (_e, code, desc) => { lastError = `页面加载失败 ${code}: ${desc}`; if (SMOKE) app.quit(); });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(`http://${HOST}:${PORT}/`) || url.startsWith(`http://localhost:${PORT}/`)) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
  });
  mainWindow.on('close', (event) => {
    if (isQuitting || SMOKE) return;
    event.preventDefault(); mainWindow.hide();
    if (tray && !tray._balloonShown) { tray._balloonShown = true; try { tray.displayBalloon({ title: PRODUCT, content: '芙芙仍在后台运行；点击托盘图标可重新打开控制台，右键可退出。' }); } catch { /* ignore */ } }
  });
  await mainWindow.loadURL(target);
}

function sleepBlocking() { return sleepBlockerId !== null && powerSaveBlocker.isStarted(sleepBlockerId); }

function setSleepBlocking(enabled) {
  if (enabled && !sleepBlocking()) sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  if (!enabled && sleepBlockerId !== null) { try { powerSaveBlocker.stop(sleepBlockerId); } catch { /* ignore */ } sleepBlockerId = null; }
}

function autoLaunchEnabled() { try { return !!app.getLoginItemSettings().openAtLogin; } catch { return false; } }
function setAutoLaunch(enabled) {
  try { app.setLoginItemSettings({ openAtLogin: !!enabled, path: process.execPath, args: [] }); } catch (err) { lastError = err?.message || String(err); }
}

function buildTrayMenu() {
  return Menu.buildFromTemplate([
    { label: `${PRODUCT} v${app.getVersion()}`, enabled: false },
    { label: `本地网关 127.0.0.1:${PORT}`, enabled: false },
    { type: 'separator' },
    { label: '打开电脑控制台', click: () => openConsole() },
    { label: '在浏览器打开手机网页', click: () => shell.openExternal(`http://${HOST}:${PORT}/`) },
    { label: '打开数据目录', click: () => { try { fs.mkdirSync(DATA_DIR || resolveDataDir(), { recursive: true }); shell.openPath(DATA_DIR || resolveDataDir()); } catch { /* ignore */ } } },
    { type: 'separator' },
    { label: '开机自动启动', type: 'checkbox', checked: autoLaunchEnabled(), click: (item) => { setAutoLaunch(item.checked); refreshTray(); } },
    { label: '阻止系统睡眠', type: 'checkbox', checked: sleepBlocking(), click: (item) => { setSleepBlocking(item.checked); refreshTray(); } },
    { type: 'separator' },
    { label: '重启本地网关', click: async () => { const st = await stopGatewayFromApp(); if (!st.stopped) { dialog.showMessageBox({ type: 'info', title: PRODUCT, message: '当前网关不是由桌面启动器启动的（可能是脚本实例）。请先在原启动窗口按 Ctrl+C 或结束该实例后再重启。' }); return; } try { await ensureGateway(); await openConsole(); } catch (err) { dialog.showErrorBox(PRODUCT, String(err?.message || err)); } refreshTray(); } },
    { label: '退出芙芙启动器', click: () => quitApp() },
  ]);
}

function refreshTray() {
  if (!tray) return;
  tray.setContextMenu(buildTrayMenu());
  tray.setToolTip(`${PRODUCT} · 芙芙住在你的电脑里`);
}

let quitting = false;
async function quitApp() {
  if (quitting) return;
  quitting = true; isQuitting = true;
  setSleepBlocking(false);
  try { await stopGatewayFromApp(); } catch { /* ignore */ }
  try { if (tray) tray.destroy(); } catch { /* ignore */ }
  app.quit();
}

const gotLock = SMOKE ? true : app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { openConsole(); });
  app.whenReady().then(async () => {
    dbg('whenReady');
    DATA_DIR = resolveDataDir();
    if (SMOKE) {
      try { await openConsole(); } catch (err) { try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: false, error: String(err?.message || err), dataDir: DATA_DIR }), 'utf8'); } catch { /* ignore */ } isQuitting = true; app.quit(); }
      return;
    }
    const iconPath = path.join(APP_ROOT, 'public', 'icons', 'icon-192.png');
    let icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.on('click', () => openConsole());
    refreshTray();
    await openConsole();
    refreshTray();
  }).catch((err) => {
    lastError = err?.message || String(err);
    dbg('ready catch '+String(err?.stack || err));
    if (SMOKE) { try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: false, error: lastError }), 'utf8'); } catch { /* ignore */ } app.quit(); }
    else { dialog.showErrorBox(PRODUCT, lastError); app.quit(); }
  });
  app.on('before-quit', () => {
    isQuitting = true;
    // 正常退出/系统关机时同步结束由本启动器拉起的网关子进程；外部脚本实例不受影响。
    if (gatewayProcess && gatewayStartedByUs) {
      try { gatewayProcess.kill(); } catch { /* ignore */ }
      gatewayProcess = null; gatewayStartedByUs = false;
    }
  });
  app.on('window-all-closed', (e) => { if (!isQuitting && !quitting) { /* 保持托盘运行 */ } });
  app.on('activate', () => openConsole());
}
