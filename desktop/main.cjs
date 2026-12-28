'use strict';

/**
 * 芙芙启动器 · Electron 主进程
 * 负责：托盘、桌面控制台窗口、启动/停止本地网关、自动检查/拉起本地模型、可选开机自启与阻止睡眠。
 * 不包含任何模型、账户或密钥；真实数据始终位于用户数据目录之外/独立 data 目录。
 */
const { app, BrowserWindow, Tray, Menu, dialog, shell, nativeImage, powerSaveBlocker } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');
const updateLib = require('./update-lib.cjs');

const PRODUCT = '芙芙启动器';
const APP_UID = 'FufuLauncher';
const LOOPBACK = '127.0.0.1';
// 默认只监听回环；只有显式设置 FUFU_LAN_ADDRESS=<选定的私有 IPv4> 才绑定该单地址。明文 HTTP 仅用于可信私有局域网。
const LAN_ADDRESS = String(process.env.FUFU_LAN_ADDRESS || '').trim();
const LAN_ACCESS = !!LAN_ADDRESS;
const HOST = LAN_ACCESS ? LAN_ADDRESS : LOOPBACK;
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
let modelSupervisor = null;
let updatePromptShowing = false;
let updateInstalling = false;
let modelSplash = null;
let modelState = { phase: 'idle', summary: '本地模型：尚未检查', results: [] };
let quitCleanupInProgress = false;
let allowQuit = false;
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

function closeModelSplash() {
  if (modelSplash && !modelSplash.isDestroyed()) { try { modelSplash.close(); } catch { /* ignore */ } }
  modelSplash = null;
}

async function showModelSplash(title, detail) {
  if (SMOKE) return;
  try {
    if (!modelSplash || modelSplash.isDestroyed()) {
      modelSplash = new BrowserWindow({
        width: 448, height: 556, resizable: false, maximizable: false, fullscreenable: false,
        frame: false, show: false, center: true, alwaysOnTop: true, skipTaskbar: true,
        title: `${PRODUCT} · 正在启动本地模型`, backgroundColor: '#08111f',
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false }
      });
      modelSplash.once('ready-to-show', () => { if (modelSplash && !modelSplash.isDestroyed()) modelSplash.show(); });
      modelSplash.on('closed', () => { modelSplash = null; });
      await modelSplash.loadFile(path.join(APP_ROOT, 'splash.html'));
    }
    await updateModelSplash(title, detail, 'working');
  } catch (err) { dbg('splash error ' + (err?.message || err)); }
}

async function updateModelSplash(text, detail, state = 'working') {
  if (SMOKE || !modelSplash || modelSplash.isDestroyed()) return;
  try {
    await modelSplash.webContents.executeJavaScript(`window.setFufuStatus && window.setFufuStatus(${JSON.stringify(text)}, ${JSON.stringify(detail || '')}, ${JSON.stringify(state)})`);
  } catch { /* ignore */ }
}

/**
 * 启动时自动检查并拉起 <dataDir>/model-services.json 中配置的本地模型。
 * 未配置时立即返回；失败时保留网关启动并显示明确错误与日志路径，绝不静默让手机一直等待。
 */
async function startModelServices() {
  let mod;
  try { mod = await import(pathToFileURL(path.join(APP_ROOT, 'src', 'model-launcher.mjs')).href); }
  catch (err) {
    const message = `本地模型自动启动模块加载失败：${err?.message || err}`;
    modelState = { phase: 'error', summary: '本地模型：模块加载失败', detail: message, results: [] };
    refreshTray();
    return { configured: 0, results: [], failures: [{ id: 'module', name: '本地模型自动启动', status: 'failed', error: message }] };
  }
  try {
    const configured = mod.loadModelServices(DATA_DIR);
    if (!configured.length) {
      modelState = { phase: 'not-configured', summary: '本地模型：未配置自动启动', results: [] };
      dbg('model auto-start not configured');
      refreshTray();
      return { configured: 0, results: [], failures: [] };
    }
    if (!modelSupervisor) modelSupervisor = new mod.ModelSupervisor({ dataDir: DATA_DIR });
    const names = configured.map((s) => s.name).join('、');
    modelState = { phase: 'starting', summary: `本地模型：正在检查 ${names}…`, results: [] };
    refreshTray();
    await showModelSplash('正在唤醒本地模型…', `${names} · 检查服务是否已运行`);
    let lastSplashAt = 0;
    let lastTrayAt = 0;
    const result = await modelSupervisor.ensureAll((update) => {
      if (update.status === 'starting') {
        const sec = Math.max(0, Math.round((update.elapsedMs || 0) / 1000));
        modelState = { phase: 'starting', summary: `本地模型：正在加载 ${update.name}${sec >= 2 ? `（已等待 ${sec} 秒）` : ''}`, results: [] };
        const now = Date.now();
        if (now - lastSplashAt > 750) {
          lastSplashAt = now;
          updateModelSplash('正在唤醒本地模型…', `${update.name}${sec >= 2 ? ` · 已等待 ${sec} 秒` : ' · 首次加载可能需要几十秒'}`, 'working');
        }
        if (now - lastTrayAt > 1600) { lastTrayAt = now; refreshTray(); }
      } else if (update.status === 'already-running') {
        dbg(`model reused: ${update.id}`);
        updateModelSplash('本地模型已在线，直接复用…', `${update.name} · 不重复启动，不额外占用显存`, 'done');
      } else if (update.status === 'started') {
        dbg(`model started: ${update.id} pid=${update.pid} elapsed=${update.elapsedMs}`);
        updateModelSplash('本地模型已就绪', `${update.name} · 用时 ${(update.elapsedMs / 1000).toFixed(1)} 秒，正在打开控制台`, 'done');
      } else if (update.status === 'failed') {
        dbg(`model failed: ${update.id} ${update.error || ''}`);
      }
    });
    if (result.configured === 0) {
      modelState = { phase: 'not-configured', summary: '本地模型：未配置自动启动', results: [] };
      closeModelSplash(); refreshTray();
      return result;
    }
    if (result.failures.length) {
      modelState = { phase: 'error', summary: '本地模型：启动失败（托盘可重试）', detail: result.failures.map((f) => `${f.name}：${f.error || '未知错误'}`).join('\n'), results: result.results };
      await updateModelSplash('本地模型启动失败', result.failures[0].error || '请查看模型日志', 'error');
      await new Promise((r) => setTimeout(r, 550));
      closeModelSplash(); refreshTray();
      if (!SMOKE) {
        const detail = result.failures.map((f) => `● ${f.name}：${f.error || '未知错误'}${f.logPath ? '\n  日志：' + f.logPath : ''}${f.logTail ? '\n  ' + f.logTail.split(/\r?\n/).slice(-4).join('\n  ') : ''}`).join('\n\n');
        try { await dialog.showMessageBox({ type: 'error', title: PRODUCT, message: '本地模型未能自动启动', detail: `${detail}\n\n芙芙网关仍会继续启动。请检查模型文件、显卡驱动/显存或 model-services.json；修复后可在系统托盘右键选择「重试自动启动本地模型」。`, buttons: ['知道了'], noLink: true }); } catch { /* ignore */ }
      }
      return result;
    }
    const startedN = result.results.filter((r) => r.status === 'started').length;
    const reusedN = result.results.filter((r) => r.status === 'already-running').length;
    modelState = {
      phase: 'ready',
      summary: `本地模型：已就绪（${startedN ? `本次自动启动 ${startedN} 个` : `复用已运行 ${reusedN} 个`}）`,
      results: result.results
    };
    dbg('model ready ' + JSON.stringify(result.results));
    await updateModelSplash('本地模型已就绪', `${result.results.map((r) => r.name).join('、')} · 正在打开电脑控制台`, 'done');
    await new Promise((r) => setTimeout(r, 650));
    closeModelSplash(); refreshTray();
    return result;
  } catch (err) {
    const message = String(err?.message || err);
    modelState = { phase: 'error', summary: '本地模型：启动失败（托盘可重试）', detail: message, results: [] };
    dbg('model start exception ' + String(err?.stack || err));
    closeModelSplash(); refreshTray();
    if (!SMOKE) { try { await dialog.showMessageBox({ type: 'error', title: PRODUCT, message: '本地模型自动启动失败', detail: message, buttons: ['知道了'], noLink: true }); } catch { /* ignore */ } }
    return { configured: 0, results: [], failures: [{ id: 'config', name: '本地模型自动启动配置', status: 'failed', error: message }] };
  }
}

async function retryModelServices() {
  if (modelState.phase === 'starting') return;
  const result = await startModelServices();
  if (result && result.configured > 0 && !result.failures.length && tray) {
    try { tray.displayBalloon({ title: PRODUCT, content: `本地模型已就绪：${result.results.map((r) => r.name).join('、')}` }); } catch { /* ignore */ }
  }
}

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
      // FUFU_MANAGED_RESTORE 仅给启动器直接拉起的网关：允许图形化恢复后以退出码42请求主进程重新拉起。
      env: { ...process.env, APP_HOST: HOST, APP_PORT: String(PORT), JINSHAN_DATA_DIR: DATA_DIR, FUFU_LAN_ADDRESS: LAN_ADDRESS, FUFU_MANAGED_RESTORE: '1' },
      stdio: ['ignore', outFd, errFd]
    });
    try { fs.closeSync(outFd); fs.closeSync(errFd); } catch { /* ignore */ }
    gatewayProcess.on('exit', (code, signal) => {
      dbg(`gateway exit code=${code} signal=${signal}`); gatewayProcess = null;
      // 仅启动器自己拉起且明确请求“恢复后重启”的退出码才自动恢复；普通崩溃/用户停止不静默重启。
      if (code === 42 && gatewayStartedByUs) { gatewayStartedByUs = false; setTimeout(() => { recoverGatewayAfterRestore(); }, 450); }
    });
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

let gatewayRecovering = false;
async function recoverGatewayAfterRestore() {
  if (gatewayRecovering) return;
  gatewayRecovering = true;
  try {
    await ensureGateway();
    const token = await readAdminToken();
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(adminUrl(token));
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
    }
    dbg('gateway restarted after GUI restore');
  } catch (err) {
    lastError = `恢复后重启网关失败：${err?.message || err}`;
    dbg(`recoverGatewayAfterRestore ERR ${err?.stack || lastError}`);
    try { dialog.showErrorBox(PRODUCT, lastError); } catch { /* ignore */ }
  } finally { gatewayRecovering = false; refreshTray(); }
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
    try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: modelState.phase !== 'error', product: PRODUCT, version: app.getVersion(), dataDir: DATA_DIR, port: PORT, gatewayStartedByUs, url: adminUrl(''), title: mainWindow.getTitle(), model: modelState }, null, 2), 'utf8'); } catch { /* ignore */ }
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
  const items = [
    { label: `${PRODUCT} v${app.getVersion()}`, enabled: false },
    { label: `本地网关 127.0.0.1:${PORT}`, enabled: false },
    { label: modelState.summary || '本地模型：尚未检查', enabled: false },
  ];
  if (modelState.phase === 'error') {
    items.push({ label: '重试自动启动本地模型', click: () => retryModelServices() });
    items.push({ label: '打开模型日志目录', click: () => { try { shell.openPath(path.join(DATA_DIR, 'logs')); } catch { /* ignore */ } } });
  } else if (modelState.phase === 'ready') {
    items.push({ label: '重新检查本地模型', click: () => retryModelServices() });
  }
  items.push(
    { type: 'separator' },
    { label: '打开电脑控制台', click: () => openConsole() },
    { label: '在浏览器打开手机网页', click: () => shell.openExternal(`http://${HOST}:${PORT}/`) },
    { label: '打开数据目录', click: () => { try { fs.mkdirSync(DATA_DIR || resolveDataDir(), { recursive: true }); shell.openPath(DATA_DIR || resolveDataDir()); } catch { /* ignore */ } } },
    { type: 'separator' },
    { label: '开机自动启动', type: 'checkbox', checked: autoLaunchEnabled(), click: (item) => { setAutoLaunch(item.checked); refreshTray(); } },
    { label: '阻止系统睡眠', type: 'checkbox', checked: sleepBlocking(), click: (item) => { setSleepBlocking(item.checked); refreshTray(); } },
    { type: 'separator' },
    { label: '检查桌面软件更新', click: () => checkForDesktopUpdate({ interactive: true }) },
    { label: '重启本地网关', click: async () => { const st = await stopGatewayFromApp(); if (!st.stopped) { dialog.showMessageBox({ type: 'info', title: PRODUCT, message: '当前网关不是由桌面启动器启动的（可能是脚本实例）。请先在原启动窗口按 Ctrl+C 或结束该实例后再重启。' }); return; } try { await ensureGateway(); await openConsole(); } catch (err) { dialog.showErrorBox(PRODUCT, String(err?.message || err)); } refreshTray(); } },
    { label: '退出芙芙启动器', click: () => quitApp() },
  );
  return Menu.buildFromTemplate(items);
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
  try { if (modelSupervisor) await modelSupervisor.stopAllStarted(); } catch { /* ignore */ }
  try { if (tray) tray.destroy(); } catch { /* ignore */ }
  app.quit();
}

async function showUpdateResultIfAny() {
  try {
    const file = path.join(DATA_DIR, 'update-result.json');
    if (!fs.existsSync(file)) return;
    const result = JSON.parse(fs.readFileSync(file, 'utf8'));
    fs.rmSync(file, { force: true });
    if (result.status === 'success') await dialog.showMessageBox({ type: 'info', title: PRODUCT, message: `已成功更新到 v${result.version}`, detail: '聊天记录、模型配置和个人数据已保留。', buttons: ['好的'] });
    else await dialog.showMessageBox({ type: 'error', title: PRODUCT, message: '桌面更新未完成', detail: result.message || '请查看更新日志或重新安装。', buttons: ['知道了'] });
  } catch { /* 结果提示失败不影响主程序 */ }
}

async function installVerifiedUpdate(manifest) {
  if (updateInstalling) return;
  updateInstalling = true;
  try {
    const current = await pingGateway(1200);
    if (current && current.busy) {
      await dialog.showMessageBox({ type: 'info', title: PRODUCT, message: '当前有任务正在进行，暂时不能更新', detail: '请等待回答／后台整理完成，或先到手机或控制台停止任务，然后从托盘再次检查更新。更新不会强行中断正在生成的内容。', buttons: ['知道了'] });
      return;
    }
    if (tray) tray.setToolTip(`${PRODUCT} · 正在下载更新 v${manifest.version}`);
    const downloaded = await updateLib.downloadVerifiedInstaller(manifest, { dir: path.join(os.tmpdir(), 'fufu-updater-download') });
    const work = path.join(os.tmpdir(), 'fufu-updater-run', Date.now().toString(36));
    fs.mkdirSync(work, { recursive: true });
    const runner = path.join(work, 'update-runner.cjs');
    const configPath = path.join(work, 'config.json');
    fs.copyFileSync(path.join(APP_ROOT, 'update-runner.cjs'), runner);
    const stamp = Date.now();
    const config = { parentPid: process.pid, installDir: path.dirname(process.execPath), dataDir: DATA_DIR, exePath: process.execPath, installerFile: downloaded.file, version: manifest.version, oldVersion: app.getVersion(), pingUrl: `http://${HOST}:${PORT}/api/ping`, backupRoot: path.join(process.env.LOCALAPPDATA || os.homedir(), 'FufuUpdater', `backup-${stamp}`), backupProgram: path.join(process.env.LOCALAPPDATA || os.homedir(), 'FufuUpdater', `backup-${stamp}`, 'program'), backupData: path.join(process.env.LOCALAPPDATA || os.homedir(), 'FufuUpdater', `backup-${stamp}`, 'data'), logFile: path.join(DATA_DIR, 'logs', 'updater.log') };
    fs.mkdirSync(path.dirname(config.logFile), { recursive: true });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
    const resDir = process.resourcesPath || path.join(path.dirname(process.execPath), 'resources');
    const nodeExe = [process.env.FUFU_NODE_EXE, path.join(resDir, 'node', 'node.exe'), 'C:\\Program Files\\nodejs\\node.exe', 'node'].filter(Boolean).find((p) => p === 'node' || fs.existsSync(p));
    if (!nodeExe) throw new Error('找不到运行更新器所需的 Node.js');
    const updater = spawn(nodeExe, [runner, configPath], { cwd: work, detached: true, stdio: 'ignore', windowsHide: true });
    updater.unref();
    fs.appendFileSync(config.logFile, `${new Date().toISOString()} prepared verified ${manifest.version} sha256=${downloaded.sha256}; handing off to updater pid=${updater.pid}\n`);
    if (tray) tray.setToolTip(`${PRODUCT} · 正在安装更新并重启`);
    await quitApp();
  } catch (err) {
    try { fs.appendFileSync(path.join(DATA_DIR, 'logs', 'updater.log'), `${new Date().toISOString()} update preparation failed: ${String(err?.message || err)}\n`); } catch { /* ignore */ }
    if (tray) tray.setToolTip(`${PRODUCT} · 芙芙住在你的电脑里`);
    await dialog.showMessageBox({ type: 'error', title: PRODUCT, message: '无法安装本次更新', detail: String(err?.message || err), buttons: ['知道了'] });
  } finally { updateInstalling = false; }
}

async function checkForDesktopUpdate({ interactive = false } = {}) {
  if (SMOKE || process.env.FUFU_DISABLE_DESKTOP_AUTO_UPDATE === '1' || updatePromptShowing || updateInstalling) return;
  updatePromptShowing = true;
  try {
    const manifest = await updateLib.checkForUpdate(app.getVersion());
    if (!manifest) { if (interactive) await dialog.showMessageBox({ type: 'info', title: PRODUCT, message: `当前已是最新正式版 v${app.getVersion()}`, buttons: ['好的'] }); return; }
    const notes = String(manifest.notes || '').trim().slice(0, 1200);
    const choice = await dialog.showMessageBox({ type: 'info', title: PRODUCT, message: `发现新版本 v${manifest.version}`, detail: `当前版本 v${app.getVersion()}\n\n${notes}\n\n点击“立即更新”后会自动下载、校验签名、安全重启并安装，不需要手动寻找安装包。更新期间手机会短暂断开；账户、聊天、模型配置会保留。`, buttons: ['稍后提醒', '立即更新'], defaultId: 0, cancelId: 0, noLink: true });
    if (choice.response === 1) await installVerifiedUpdate(manifest);
  } catch (err) {
    try { fs.mkdirSync(path.join(DATA_DIR, 'logs'), { recursive: true }); fs.appendFileSync(path.join(DATA_DIR, 'logs', 'updater.log'), `${new Date().toISOString()} update check failed: ${String(err?.message || err)}\n`); } catch { /* ignore */ }
    if (interactive) await dialog.showMessageBox({ type: 'warning', title: PRODUCT, message: '暂时无法检查更新', detail: '请检查网络连接后重试；这不影响聊天和本地模型使用。', buttons: ['知道了'] });
  } finally { updatePromptShowing = false; }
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
      try { await startModelServices(); await openConsole(); } catch (err) { try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: false, error: String(err?.message || err), dataDir: DATA_DIR, model: modelState }), 'utf8'); } catch { /* ignore */ } isQuitting = true; app.quit(); }
      return;
    }
    const iconPath = path.join(APP_ROOT, 'public', 'icons', 'icon-192.png');
    let icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) icon = icon.resize({ width: 16, height: 16 });
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.on('click', () => openConsole());
    refreshTray();
    await startModelServices();
    await openConsole();
    refreshTray();
    await showUpdateResultIfAny();
    if (!SMOKE && process.env.FUFU_DISABLE_DESKTOP_AUTO_UPDATE !== '1') setTimeout(() => { checkForDesktopUpdate(); }, Math.max(1000, Number(process.env.FUFU_UPDATE_CHECK_DELAY_MS) || 7000));
  }).catch((err) => {
    lastError = err?.message || String(err);
    dbg('ready catch '+String(err?.stack || err));
    if (SMOKE) { try { fs.writeFileSync(SMOKE_RESULT, JSON.stringify({ ok: false, error: lastError }), 'utf8'); } catch { /* ignore */ } app.quit(); }
    else { dialog.showErrorBox(PRODUCT, lastError); app.quit(); }
  });
  app.on('before-quit', (event) => {
    isQuitting = true;
    // 正常退出/系统关机时同步结束由本启动器拉起的网关子进程；外部脚本实例不受影响。
    if (gatewayProcess && gatewayStartedByUs) {
      try { gatewayProcess.kill(); } catch { /* ignore */ }
      gatewayProcess = null; gatewayStartedByUs = false;
    }
    // 模型子进程用 taskkill /T 清理整棵进程树；外部手动启动/复用的模型不会出现在 started 中，绝不被关闭。
    const stoppable = modelSupervisor && modelSupervisor.started ? [...modelSupervisor.started.values()].filter((r) => r.service.stopWithApp) : [];
    if (!allowQuit && stoppable.length) {
      event.preventDefault();
      if (quitCleanupInProgress) return;
      quitCleanupInProgress = true;
      modelSupervisor.stopAllStarted().catch((err) => dbg('stop model error ' + (err?.message || err))).finally(() => { quitCleanupInProgress = false; allowQuit = true; app.quit(); });
    }
  });
  app.on('window-all-closed', (e) => { if (!isQuitting && !quitting) { /* 保持托盘运行 */ } });
  app.on('activate', () => openConsole());
}
