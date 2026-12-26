import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import os from 'node:os';
import { ModelSupervisor, loadModelServices, modelServicesPath } from '../src/model-launcher.mjs';

const TMP = path.join(os.tmpdir(), `fufu-model-launcher-test-${Date.now()}-${process.pid}`);
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
function dataDir(name) { const dir = path.join(TMP, name); fs.mkdirSync(dir, { recursive: true }); return dir; }
function writeConfig(dir, services) { fs.writeFileSync(modelServicesPath(dir), JSON.stringify({ version: 1, services }, null, 2), 'utf8'); }
function mockServerCode(port, delay = 0) {
  return `const http=require('node:http');setTimeout(()=>{const s=http.createServer((q,r)=>{if(q.url==='/health'){r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify({status:'ok',model:'mock-qwen',loaded:true,pid:process.pid}));}else{r.writeHead(404);r.end();}});s.listen(${port},'127.0.0.1');},${delay});`;
}
async function healthy(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(400) }); return r.ok; } catch { return false; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test('模型自动启动：配置校验、禁用项忽略、无效配置给出明确错误', () => {
  const dir = dataDir('config');
  assert.deepEqual(loadModelServices(dir), [], '没有配置文件时不自动启动任何东西');
  fs.writeFileSync(modelServicesPath(dir), '{broken json', 'utf8');
  assert.throws(() => loadModelServices(dir), /不是有效的 JSON/);
  writeConfig(dir, [
    { id: 'disabled-one', enabled: false, name: '不启用' },
    { id: 'mock', name: '模拟本地模型', command: process.execPath, args: ['-e', '0'], healthUrl: 'http://127.0.0.1:1/health', timeoutMs: 1234, startupPollMs: 25, healthJson: { status: 'ok' } }
  ]);
  const list = loadModelServices(dir);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, 'mock');
  assert.equal(list[0].timeoutMs, 1234);
  fs.writeFileSync(modelServicesPath(dir), JSON.stringify({ services: [{ id: 'bad', command: '', healthUrl: 'http://127.0.0.1:1/health' }] }), 'utf8');
  assert.throws(() => loadModelServices(dir), /未配置 command/);
});

test('模型自动启动：冷启动真实子进程并等待健康就绪，记录日志；已运行时复用不重复启动；退出只停止自己拉起的进程', async () => {
  const dir = dataDir('cold');
  const port = await freePort();
  writeConfig(dir, [{
    id: 'mock-qwen', name: '模拟本地模型', command: process.execPath, args: ['-e', mockServerCode(port, 220)],
    env: { FUFU_MODEL_TEST: '1' }, healthUrl: `http://127.0.0.1:${port}/health`, healthJson: { status: 'ok', model: 'mock-qwen', loaded: true },
    timeoutMs: 8000, startupPollMs: 60, healthTimeoutMs: 250, stopWithApp: true
  }]);
  const supervisor = new ModelSupervisor({ dataDir: dir, logger: { log() {}, warn() {}, error() {} } });
  const updates = [];
  const result = await supervisor.ensureAll((u) => updates.push({ ...u }));
  assert.equal(result.configured, 1);
  assert.equal(result.failures.length, 0);
  assert.equal(result.results[0].status, 'started');
  assert.equal(result.results[0].startedByApp, true);
  assert.ok(result.results[0].pid > 0);
  assert.ok(result.results[0].elapsedMs >= 150, '应等待子进程健康后才返回');
  assert.ok(updates.some((u) => u.status === 'starting' && u.id === 'mock-qwen'));
  assert.ok(updates.some((u) => u.status === 'started' && u.pid === result.results[0].pid));
  assert.equal(await healthy(port), true);
  assert.match(fs.readFileSync(path.join(dir, 'logs', 'model-mock-qwen.out.log'), 'utf8'), /Fufu auto-start/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'logs', 'model-mock-qwen.pid.json'), 'utf8')).pid, result.results[0].pid);

  // 第二个启动器看到的是已经健康的外部服务：复用，不拥有它，退出时不能关闭。
  const observer = new ModelSupervisor({ dataDir: dir, logger: { log() {}, warn() {}, error() {} } });
  const second = await observer.ensureAll();
  assert.equal(second.results[0].status, 'already-running');
  assert.equal(second.results[0].startedByApp, false);
  assert.equal(observer.started.size, 0);
  assert.deepEqual(await observer.stopAllStarted(), []);
  assert.equal(await healthy(port), true, '复用者不得关闭已在运行的服务');

  const stopped = await supervisor.stopAllStarted();
  assert.equal(stopped.length, 1);
  assert.equal(stopped[0].id, 'mock-qwen');
  assert.equal(await healthy(port), false, '桌面启动器退出后，自己拉起的模型应停止');
  assert.equal(alive(result.results[0].pid), false);
  assert.equal(fs.existsSync(path.join(dir, 'logs', 'model-mock-qwen.pid.json')), false);
  assert.deepEqual(await supervisor.stopAllStarted(), [], '重复停止应为幂等');
});

test('模型自动启动失败：进程提前退出/命令不存在/等待超时均返回原因与日志，且不留下失控子进程', async () => {
  const exitDir = dataDir('exit');
  writeConfig(exitDir, [{ id: 'bad-exit', name: '立即退出模型', command: process.execPath, args: ['-e', 'console.error("mock bootstrap failure");process.exit(7)'], healthUrl: 'http://127.0.0.1:9/health', timeoutMs: 3000, startupPollMs: 50, healthTimeoutMs: 150 }]);
  const supExit = new ModelSupervisor({ dataDir: exitDir, logger: { log() {}, warn() {}, error() {} } });
  const exitResult = await supExit.ensureAll();
  assert.equal(exitResult.failures.length, 1);
  assert.equal(exitResult.results[0].status, 'failed');
  assert.match(exitResult.results[0].error, /提前退出.*code=7/);
  assert.match(exitResult.results[0].logTail, /mock bootstrap failure/);
  assert.equal(supExit.started.size, 0);

  const missingDir = dataDir('missing');
  writeConfig(missingDir, [{ id: 'missing-exe', name: '找不到的程序', command: path.join(TMP, 'does-not-exist.exe'), args: [], healthUrl: 'http://127.0.0.1:9/health', timeoutMs: 1500, startupPollMs: 50, healthTimeoutMs: 150 }]);
  const missing = await new ModelSupervisor({ dataDir: missingDir, logger: { log() {}, warn() {}, error() {} } }).ensureAll();
  assert.equal(missing.failures.length, 1);
  assert.match(missing.failures[0].error, /无法启动进程|提前退出|超时/);

  const hangDir = dataDir('hang');
  writeConfig(hangDir, [{ id: 'never-ready', name: '永不就绪模型', command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], healthUrl: 'http://127.0.0.1:9/health', timeoutMs: 360, startupPollMs: 40, healthTimeoutMs: 100 }]);
  const hang = new ModelSupervisor({ dataDir: hangDir, logger: { log() {}, warn() {}, error() {} } });
  let leakedPid = 0;
  const hangResult = await hang.ensureAll((u) => { if (u.status === 'starting' && u.pid) leakedPid = u.pid; });
  assert.equal(hangResult.failures.length, 1);
  assert.match(hangResult.results[0].error, /超时/);
  assert.ok(leakedPid > 0);
  assert.equal(alive(leakedPid), false, '等待超时后必须清理自己拉起的子进程树');
  assert.equal(hang.started.size, 0);
});
