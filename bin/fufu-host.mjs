#!/usr/bin/env node
/** 芙芙无头主机管理 CLI（Linux/Docker 主机版）。不启动桌面窗口。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configureSecretStore, unprotectSecret, secretProvider, isProtectedSecret } from '../src/dpapi.mjs';
import { VERSION } from '../src/config.mjs';
import { createBackup, listBackups, inspectBackup, restoreBackup } from '../src/backup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2); const cmd = argv[0] || 'help';
function arg(name, fallback = '') { const i = argv.indexOf('--' + name); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback; }
const dataDir = path.resolve(arg('data-dir', process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || path.join(ROOT, 'data')));
const env = process.env;
const pass = env.FUFU_BACKUP_PASSPHRASE || '';
function archivePath(value) { if (!value) throw new Error('请指定备份文件名或位置。'); return fs.existsSync(path.resolve(value)) ? path.resolve(value) : path.join(dataDir, 'backups', path.basename(value)); }
function usage() { console.log(`芙芙主机管理 v${VERSION}
用法：
  node bin/fufu-host.mjs admin-url [--base http://127.0.0.1:8787]
  node bin/fufu-host.mjs bootstrap-url [--base http://127.0.0.1:8787]
  node bin/fufu-host.mjs doctor [--data-dir /data]
  node bin/fufu-host.mjs backup-create [--label 说明]
  node bin/fufu-host.mjs backup-list
  node bin/fufu-host.mjs backup-inspect <备份文件>
  node bin/fufu-host.mjs restore <备份文件> --yes

数据目录：FUFU_DATA_DIR / JINSHAN_DATA_DIR，--data-dir 优先。
跨机备份口令：仅从环境变量 FUFU_BACKUP_PASSPHRASE 读取，不放命令行参数。
服务：node server.mjs（APP_HOST/PORT，Docker Compose 默认主机内8787）。`); }
try {
  if (cmd === 'version') { console.log(`fufu ${VERSION} · node ${process.version} · ${process.platform}/${process.arch}`); }
  else if (cmd === 'help' || cmd === '--help' || cmd === '-h') usage();
  else if (cmd === 'admin-url') {
    const vault = configureSecretStore(dataDir, env); let token = String(env.ADMIN_TOKEN || '').trim(); const file = path.join(dataDir, 'admin-token.txt');
    if (!token && fs.existsSync(file)) { const raw = fs.readFileSync(file, 'utf8').trim(); token = raw && isProtectedSecret(raw) ? unprotectSecret(raw) : raw; }
    if (!token) throw new Error('尚未生成管理密钥：请先启动网关一次（docker compose up -d），再执行本命令。');
    const base = arg('base', env.FUFU_ADMIN_URL || 'http://127.0.0.1:8787').replace(/\/+$/, ''); if (!/^https?:\/\//.test(base)) throw new Error('--base 必须是 http(s) 地址');
    console.log(`${base}/admin#token=${encodeURIComponent(token)}`); console.error(`管理地址包含一次性显示的管理密钥，请勿粘贴到聊天/日志。密钥保护：${vault.provider === 'file' ? 'AES-256-GCM主密钥' : 'Windows DPAPI'}。`);
  } else if (cmd === 'bootstrap-url') {
    configureSecretStore(dataDir, env); const file = path.join(dataDir, 'bootstrap-token.txt');
    if (!fs.existsSync(file)) throw new Error('主机已完成初始化或从未启动；这里只用于全新实例首次创建管理员。');
    const raw = fs.readFileSync(file, 'utf8').trim(); if (!raw) throw new Error('初始化令牌为空'); const token = isProtectedSecret(raw) ? unprotectSecret(raw) : raw;
    const base = arg('base', env.FUFU_ADMIN_URL || 'http://127.0.0.1:8787').replace(/\/+$/, ''); if (!/^https?:\/\//.test(base)) throw new Error('--base 必须是 http(s) 地址');
    console.log(`${base}/#bootstrap=${encodeURIComponent(token)}`); console.error('该链接只可创建首位主机管理员，不能登录现有账户；创建成功后服务端立即删除初始化令牌。请勿粘贴到聊天/日志。');
  } else if (cmd === 'doctor') {
    const vault = configureSecretStore(dataDir, env); const db = path.join(dataDir, 'jinshan.db'); let models = [];
    try { const cfg = JSON.parse(fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8')); models = (cfg.models || []).filter((m) => m.enabled !== false).map((m) => ({ name: m.name, baseUrl: m.baseUrl, model: m.model, keyProtected: typeof m.apiKeyEnc === 'string' && m.apiKeyEnc.length > 0 })); } catch { /* may be fresh */ }
    console.log(JSON.stringify({ version: VERSION, platform: `${process.platform}/${process.arch}`, node: process.version, dataDir, dataDirWritable: fs.existsSync(dataDir) ? (() => { try { fs.accessSync(dataDir, fs.constants.W_OK); return true; } catch { return false; } })() : false, databaseExists: fs.existsSync(db), secretProvider: vault.provider, masterKeyFile: vault.keyFile, models, notes: ['容器内 127.0.0.1 指容器自身；宿主机模型请使用 host.docker.internal、Docker网络服务名或局域网地址。', '主密钥文件必须随数据卷备份；丢失后加密的API Key/TOTP/管理密钥无法恢复。', 'Linux/Docker 不启动 Windows 本地模型进程，使用外部或宿主机 OpenAI 兼容模型。'] }, null, 2));
  } else if (cmd === 'backup-create') {
    configureSecretStore(dataDir, env); const out = createBackup(dataDir, { kind: 'manual', label: arg('label', ''), passphrase: pass || null });
    console.log(JSON.stringify({ file: path.join(dataDir, 'backups', out.name), size: out.size, sha256: out.sha256, encrypted: out.manifest.encrypted, mode: out.manifest.encryption?.mode || out.manifest.encryptionMode || (pass ? 'passphrase' : 'machine') }));
  } else if (cmd === 'backup-list') {
    console.log(JSON.stringify(listBackups(dataDir), null, 2));
  } else if (cmd === 'backup-inspect') {
    configureSecretStore(dataDir, env); const info = inspectBackup(archivePath(argv[1] || ''), { passphrase: pass || null, dataDir }); console.log(JSON.stringify({ manifest: info.manifest, encrypted: info.encrypted, encryptionMode: info.encryptionMode }, null, 2));
  } else if (cmd === 'restore') {
    if (!argv.includes('--yes')) throw new Error('恢复会替换当前数据库；请先停止网关，再明确加 --yes。未修改任何文件。');
    configureSecretStore(dataDir, env); const result = restoreBackup(dataDir, archivePath(argv[1] || ''), { confirm: true, passphrase: pass || null }); console.log(JSON.stringify(result, null, 2));
  } else { usage(); process.exitCode = 2; }
} catch (err) { console.error(`错误：${err?.message || err}`); process.exitCode = 1; }
