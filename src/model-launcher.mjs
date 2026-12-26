/**
 * 芙芙本地模型自动启动监督器（仅本机桌面启动器/脚本使用）。
 *
 * 配置文件：<dataDir>/model-services.json
 * 规则：
 * - 只启动 enabled !== false 且显式配置了 command + args + healthUrl 的服务；不通过 shell 拼接命令。
 * - 先做 HTTP 健康检查；已运行且健康则复用，不重复启动、不抢占已有服务。
 * - 需要启动时直接 spawn 可执行文件（不使用 shell:true），日志追加到 data/logs/model-<id>.out.log。
 * - 轮询健康端点，可要求 JSON 字段匹配；进程提前退出/超时返回清晰失败原因。
 * - stopAllStarted() 只终止由本监督器拉起的进程树；外部手动启动的模型不会被关闭。
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clamp = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export function modelServicesPath(dataDir) {
  return path.join(dataDir, 'model-services.json');
}

function normalizeService(raw, index) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`model-services.json 第 ${index + 1} 项不是对象。`);
  const id = String(raw.id || raw.modelId || `service-${index + 1}`).trim();
  if (!/^[A-Za-z0-9_.-]{1,80}$/.test(id)) throw new Error(`model-services.json 第 ${index + 1} 项 id 无效（只允许字母数字 _ . -）。`);
  const enabled = raw.enabled !== false;
  const name = String(raw.name || raw.modelId || id).trim().slice(0, 100);
  if (!enabled) return { id, name, enabled: false };
  const command = typeof raw.command === 'string' ? raw.command.trim() : '';
  if (!command) throw new Error(`模型服务「${name}」已启用但未配置 command。`);
  const args = raw.args === undefined ? [] : raw.args;
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) throw new Error(`模型服务「${name}」的 args 必须是字符串数组。`);
  const cwd = raw.cwd ? path.resolve(String(raw.cwd)) : undefined;
  if (cwd && !fs.existsSync(cwd)) throw new Error(`模型服务「${name}」的 cwd 不存在：${cwd}`);
  if (cwd && fs.statSync(cwd).isDirectory() === false) throw new Error(`模型服务「${name}」的 cwd 不是目录：${cwd}`);
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(command) && (command.includes('/') || command.includes('\\')) && !path.isAbsolute(command)) {
    // 相对可执行路径按 cwd 解析；裸命令名交给系统 PATH 查找。
    const resolved = path.resolve(cwd || process.cwd(), command);
    if (fs.existsSync(resolved)) return normalizeService({ ...raw, command: resolved }, index);
  }
  let healthUrl;
  try {
    const u = new URL(String(raw.healthUrl || ''));
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('protocol');
    healthUrl = u.toString();
  } catch { throw new Error(`模型服务「${name}」需要有效的 http(s) healthUrl。`); }
  const env = {};
  if (raw.env && typeof raw.env === 'object' && !Array.isArray(raw.env)) {
    for (const [k, v] of Object.entries(raw.env)) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) env[k] = String(v);
  }
  const healthHeaders = {};
  if (raw.healthHeaders && typeof raw.healthHeaders === 'object' && !Array.isArray(raw.healthHeaders)) {
    for (const [k, v] of Object.entries(raw.healthHeaders)) healthHeaders[k] = String(v);
  }
  const healthJson = raw.healthJson && typeof raw.healthJson === 'object' && !Array.isArray(raw.healthJson) ? raw.healthJson : null;
  return {
    id, name, enabled, command, args, cwd, env, healthUrl, healthHeaders, healthJson,
    healthContains: typeof raw.healthContains === 'string' ? raw.healthContains : '',
    healthTimeoutMs: clamp(raw.healthTimeoutMs, 100, 15000, 1500),
    timeoutMs: clamp(raw.timeoutMs, 100, 1_800_000, 180_000),
    startupPollMs: clamp(raw.startupPollMs, 25, 5000, 750),
    stopWithApp: raw.stopWithApp !== false
  };
}

/** 读取并校验配置；没有文件时返回空数组（不自动启动任何东西）。 */
export function loadModelServices(dataDir) {
  const file = modelServicesPath(dataDir);
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (err) {
    if (err && err.code === 'ENOENT') return [];
    throw new Error(`无法读取 ${file}：${err?.message || err}`);
  }
  let parsed;
  try { parsed = JSON.parse(raw); } catch (err) { throw new Error(`${file} 不是有效的 JSON：${err.message}`); }
  const list = Array.isArray(parsed) ? parsed : parsed?.services;
  if (!Array.isArray(list)) throw new Error(`${file} 需要 { "version": 1, "services": [...] }。`);
  return list.map(normalizeService).filter((s) => s.enabled);
}

function tailFile(file, max = 700) {
  try { const s = fs.readFileSync(file, 'utf8'); return s.length > max ? s.slice(-max).trim() : s.trim(); } catch { return ''; }
}

export class ModelSupervisor {
  constructor({ dataDir, env = process.env, spawnImpl = spawn, fetchImpl = fetch, sleepImpl = sleep, now = () => Date.now(), logger = console } = {}) {
    if (!dataDir) throw new Error('ModelSupervisor 需要 dataDir。');
    this.dataDir = path.resolve(dataDir);
    this.env = env;
    this.spawnImpl = spawnImpl;
    this.fetchImpl = fetchImpl;
    this.sleep = sleepImpl;
    this.now = now;
    this.logger = logger;
    this.started = new Map();
    this.services = [];
  }

  async isHealthy(service) {
    let response;
    try {
      response = await this.fetchImpl(service.healthUrl, {
        method: 'GET', redirect: 'error', cache: 'no-store',
        headers: { Accept: 'application/json, text/plain, */*', ...service.healthHeaders },
        signal: AbortSignal.timeout(service.healthTimeoutMs)
      });
      if (!response.ok) return false;
      const text = await response.text();
      if (service.healthContains && !text.includes(service.healthContains)) return false;
      if (service.healthJson) {
        let body;
        try { body = JSON.parse(text); } catch { return false; }
        for (const [key, expected] of Object.entries(service.healthJson)) if (body?.[key] !== expected) return false;
      }
      return true;
    } catch { return false; }
  }

  async ensureService(service, onUpdate = () => {}) {
    const startedAt = this.now();
    if (await this.isHealthy(service)) {
      const result = { id: service.id, name: service.name, status: 'already-running', reused: true, startedByApp: false, elapsedMs: this.now() - startedAt };
      onUpdate(result);
      return result;
    }
    const logsDir = path.join(this.dataDir, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const logPath = path.join(logsDir, `model-${service.id}.out.log`);
    fs.appendFileSync(logPath, `\n[${new Date().toISOString()}] Fufu auto-start: ${service.name} (${service.id})\n`, 'utf8');
    onUpdate({ id: service.id, name: service.name, status: 'starting', logPath, elapsedMs: 0 });
    let fd;
    let child;
    try {
      fd = fs.openSync(logPath, 'a');
      child = this.spawnImpl(service.command, service.args, {
        cwd: service.cwd, env: { ...this.env, ...service.env }, windowsHide: true, detached: false,
        stdio: ['ignore', fd, fd]
      });
    } catch (err) {
      return { id: service.id, name: service.name, status: 'failed', error: `无法启动进程：${err?.message || err}`, logPath, elapsedMs: this.now() - startedAt };
    } finally { if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } } }
    const extraError = [];
    child.on('error', (err) => { extraError.push(err?.message || String(err)); });
    if (!child.pid) {
      await this.sleep(80);
      return { id: service.id, name: service.name, status: 'failed', error: `无法启动进程：${extraError.join('; ') || '未返回 PID'}`, logPath, elapsedMs: this.now() - startedAt };
    }
    const record = { service, child, pid: child.pid, startedAt, logPath, exit: null, stopped: false };
    record.exited = new Promise((resolve) => { child.once('exit', (code, signal) => { record.exit = { code, signal }; resolve(record.exit); }); });
    this.started.set(service.id, record);
    try { fs.writeFileSync(path.join(logsDir, `model-${service.id}.pid.json`), JSON.stringify({ id: service.id, pid: child.pid, command: service.command, startedAt: new Date(startedAt).toISOString() }, null, 2), 'utf8'); } catch { /* non-critical */ }
    while (this.now() - startedAt < service.timeoutMs) {
      await this.sleep(Math.min(service.startupPollMs, 100));
      if (extraError.length) {
        await this.#stopRecord(record);
        return { id: service.id, name: service.name, status: 'failed', error: `无法启动进程：${extraError.join('; ')}`, logPath, elapsedMs: this.now() - startedAt };
      }
      if (record.exit) {
        await this.#stopRecord(record);
        return { id: service.id, name: service.name, status: 'failed', error: `进程提前退出（code=${record.exit.code}, signal=${record.exit.signal || 'none'}）。`, logPath, elapsedMs: this.now() - startedAt, logTail: tailFile(logPath) };
      }
      if (await this.isHealthy(service)) {
        record.ready = true;
        const result = { id: service.id, name: service.name, status: 'started', reused: false, startedByApp: true, pid: child.pid, logPath, elapsedMs: this.now() - startedAt };
        onUpdate(result);
        return result;
      }
      onUpdate({ id: service.id, name: service.name, status: 'starting', pid: child.pid, logPath, elapsedMs: this.now() - startedAt });
      await this.sleep(service.startupPollMs);
    }
    await this.#stopRecord(record);
    return { id: service.id, name: service.name, status: 'failed', error: `等待模型就绪超时（${Math.round(service.timeoutMs / 1000)} 秒）。`, logPath, elapsedMs: this.now() - startedAt, logTail: tailFile(logPath) };
  }

  async #stopRecord(record) {
    if (!record || record.stopped) return;
    record.stopped = true;
    const pid = record.pid;
    if (process.platform === 'win32') {
      await new Promise((resolve) => {
        const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        const timer = setTimeout(resolve, 5000);
        killer.once('exit', () => { clearTimeout(timer); resolve(); });
        killer.once('error', () => { clearTimeout(timer); resolve(); });
      });
    } else {
      try { record.child.kill('SIGTERM'); } catch { /* ignore */ }
      await Promise.race([record.exited, this.sleep(2500)]);
      try { if (!record.exit) record.child.kill('SIGKILL'); } catch { /* ignore */ }
    }
    await Promise.race([record.exited, this.sleep(1500)]);
    this.started.delete(record.service.id);
    try { fs.unlinkSync(path.join(this.dataDir, 'logs', `model-${record.service.id}.pid.json`)); } catch { /* ignore */ }
  }

  async ensureAll(onUpdate = () => {}) {
    let services;
    try { services = loadModelServices(this.dataDir); }
    catch (err) {
      const failure = { id: 'config', name: '模型自动启动配置', status: 'failed', error: err?.message || String(err) };
      onUpdate(failure);
      return { results: [failure], failures: [failure], configured: 0 };
    }
    this.services = services;
    if (!services.length) return { results: [], failures: [], configured: 0 };
    const results = [];
    const failures = [];
    for (const service of services) {
      let result;
      try { result = await this.ensureService(service, onUpdate); }
      catch (err) { result = { id: service.id, name: service.name, status: 'failed', error: err?.message || String(err) }; }
      results.push(result);
      if (result.status === 'failed') failures.push(result);
      else this.logger?.log?.(`[Fufu model] ${service.name}: ${result.status}${result.pid ? ` pid=${result.pid}` : ''} in ${result.elapsedMs}ms`);
    }
    return { results, failures, configured: services.length };
  }

  /** 仅停止由本实例拉起且 stopWithApp !== false 的服务，按启动逆序终止进程树。 */
  async stopAllStarted() {
    const records = [...this.started.values()].reverse().filter((r) => r.service.stopWithApp);
    const stopped = [];
    for (const record of records) {
      await this.#stopRecord(record);
      stopped.push({ id: record.service.id, name: record.service.name, pid: record.pid });
    }
    return stopped;
  }
}
