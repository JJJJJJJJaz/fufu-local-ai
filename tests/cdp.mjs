/** 极简 Chrome DevTools Protocol 驱动：仅用于本地界面验证与截图，不依赖第三方 npm 包。 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.events = [];
  }
  async open() {
    await new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.addEventListener('open', () => resolve());
      this.ws.addEventListener('error', (e) => reject(new Error('WebSocket error: ' + (e?.message || 'unknown'))));
      this.ws.addEventListener('message', (event) => {
        let msg;
        try { msg = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')); } catch { return; }
        if (msg.id) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message || JSON.stringify(msg.error)}`));
          else p.resolve(msg.result);
        } else if (msg.method) {
          this.events.push(msg);
          for (const h of this.handlers.get(msg.method) || []) {
            try { h(msg.params); } catch { /* ignore listener errors */ }
          }
        }
      });
    });
    return this;
  }
  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }
  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject, method });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws?.close(); } catch { /* ignore */ } }
}

export async function launchChrome({ userDataDir, width = 390, height = 844, mobile = true, dpr = 2, colorScheme = 'light' }) {
  fs.rmSync(userDataDir, { recursive: true, force: true });
  fs.mkdirSync(userDataDir, { recursive: true });
  const binary = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!binary) throw new Error('未找到 Chrome / Edge 可执行文件');
  const proc = spawn(binary, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-sync', '--hide-scrollbars', '--mute-audio',
    '--remote-debugging-port=0', `--user-data-dir=${userDataDir}`, `--window-size=${width},${height}`, 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });
  const portFile = path.join(userDataDir, 'DevToolsActivePort');
  let port = 0;
  for (let i = 0; i < 150; i++) {
    if (fs.existsSync(portFile)) {
      const txt = fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0];
      if (/^\d+$/.test(txt)) { port = Number(txt); break; }
    }
    await sleep(80);
  }
  if (!port) { try { proc.kill(); } catch { /* ignore */ } throw new Error('Chrome 调试端口没有就绪'); }
  let page = null;
  for (let i = 0; i < 60; i++) {
    try {
      const pages = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json());
      page = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl);
      if (page) break;
    } catch { /* retry */ }
    await sleep(80);
  }
  if (!page) throw new Error('Chrome 没有可调试的页面');
  const session = new CdpSession(page.webSocketDebuggerUrl);
  await session.open();
  await session.send('Page.enable');
  await session.send('Runtime.enable');
  await session.send('Log.enable');
  await session.send('Network.enable');
  await session.send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: mobile ? dpr : 1, mobile, screenWidth: width, screenHeight: height
  });
  await session.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: colorScheme }] });
  const errors = [];
  session.on('Runtime.exceptionThrown', (p) => errors.push({ kind: 'exception', text: p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'unknown exception' }));
  session.on('Runtime.consoleAPICalled', (p) => { if (p.type === 'error') errors.push({ kind: 'console.error', text: (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 600) }); });
  session.on('Log.entryAdded', (p) => {
    const e = p.entry || {};
    if (e.level === 'error') errors.push({ kind: `log.${e.source || 'unknown'}`, text: String(e.text || '').slice(0, 600), url: e.url || '' });
  });

  return {
    proc, port, session, errors, binary,
    async close() {
      session.close();
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        else proc.kill('SIGKILL');
      } catch { /* ignore */ }
      await sleep(120);
    }
  };
}

export function makeHelpers(session) {
  async function evaluate(expression, { awaitPromise = true } = {}) {
    const res = await session.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise, userGesture: true });
    if (res.exceptionDetails) throw new Error('evaluate failed: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
    return res.result?.value;
  }
  async function waitFor(expression, { timeout = 12_000, interval = 80, label = '' } = {}) {
    const started = Date.now();
    let lastErr = null;
    while (Date.now() - started < timeout) {
      try { if (await evaluate(`Boolean(${expression})`)) return true; } catch (err) { lastErr = err; }
      await sleep(interval);
    }
    throw new Error(`waitFor timeout ${label || expression}${lastErr ? ' (' + lastErr.message + ')' : ''}`);
  }
  async function navigate(url, { wait = true } = {}) {
    await session.send('Page.navigate', { url });
    if (wait) await waitFor(`document.readyState === 'complete'`, { label: 'page load ' + url });
  }
  async function reload({ ignoreCache = false } = {}) {
    await session.send('Page.reload', { ignoreCache });
  }
  async function screenshot(file, { fullPage = false } = {}) {
    let params = { format: 'png', fromSurface: true };
    if (fullPage) {
      const m = await session.send('Page.getLayoutMetrics');
      const w = Math.ceil(m.cssContentSize.width), h = Math.ceil(m.cssContentSize.height);
      params.clip = { x: 0, y: 0, width: w, height: h, scale: 1 };
      params.captureBeyondViewport = true;
    }
    const res = await session.send('Page.captureScreenshot', params);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
    return file;
  }
  return { evaluate, waitFor, navigate, reload, screenshot };
}
