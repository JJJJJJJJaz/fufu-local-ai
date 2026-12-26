#!/usr/bin/env node
/** 命令行入口：供 start.ps1 / 自动化在启动芙芙前拉起已配置的本地模型并等待健康就绪。 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModelSupervisor, modelServicesPath } from '../src/model-launcher.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const command = args[0] || 'ensure';
const dataArg = args.find((a) => a.startsWith('--data-dir='))?.slice('--data-dir='.length)
  || (args.indexOf('--data-dir') >= 0 ? args[args.indexOf('--data-dir') + 1] : '');
const dataDir = path.resolve(dataArg || process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || path.join(ROOT, 'data'));
const force = args.includes('--force');

async function main() {
  if (!['ensure', 'status'].includes(command)) throw new Error('用法：model-launch-cli.mjs ensure|status [--data-dir <目录>] [--force]');
  const supervisor = new ModelSupervisor({ dataDir, logger: { log: console.log, warn: console.warn, error: console.error } });
  if (command === 'status') {
    const services = await import('../src/model-launcher.mjs').then((m) => m.loadModelServices(dataDir));
    if (!services.length) { console.log('没有配置本地模型自动启动。'); return 0; }
    let anyDown = false;
    for (const service of services) {
      const healthy = await supervisor.isHealthy(service);
      if (!healthy) anyDown = true;
      console.log(`${healthy ? '● 就绪' : '○ 未运行'}  ${service.name}  (${service.healthUrl})`);
    }
    return anyDown ? 1 : 0;
  }
  let lastWaitService = '';
  let lastWaitBucket = -1;
  const result = await supervisor.ensureAll((update) => {
    if (update.status === 'starting') {
      const sec = Math.max(0, Math.round((update.elapsedMs || 0) / 1000));
      const bucket = Math.floor(sec / 5);
      if (update.id !== lastWaitService || bucket !== lastWaitBucket) {
        lastWaitService = update.id; lastWaitBucket = bucket;
        console.log(`… 正在等待本地模型「${update.name}」就绪（已等待 ${sec} 秒）`);
      }
    } else if (update.status === 'already-running') console.log(`● 本地模型「${update.name}」已在运行，直接复用。`);
    else if (update.status === 'started') console.log(`● 本地模型「${update.name}」已自动启动并就绪（${(update.elapsedMs / 1000).toFixed(1)} 秒）。`);
  });
  if (!result.configured) console.log(`未配置本地模型自动启动：${modelServicesPath(dataDir)} 不存在或没有启用的服务。`);
  for (const failure of result.failures) {
    console.error(`✖ ${failure.name || failure.id} 启动失败：${failure.error || '未知错误'}`);
    if (failure.logPath) console.error(`  日志：${failure.logPath}`);
    if (failure.logTail) console.error(failure.logTail.split(/\r?\n/).slice(-5).map((l) => '  ' + l).join('\n'));
  }
  return result.failures.length ? 2 : 0;
}

const code = await main().catch((err) => { console.error('本地模型启动器错误：' + (err?.message || err)); return 2; });
process.exit(code);
