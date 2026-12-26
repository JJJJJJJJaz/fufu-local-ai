import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { configureSecretStore, protectSecret, unprotectSecret, secretProvider, FILE_VAULT_PREFIX } from '../src/dpapi.mjs';
import { ConfigStore } from '../src/config.mjs';
import { createGateway } from '../server.mjs';
import { createBackup, inspectBackup, restoreBackup } from '../src/backup.mjs';
const TMP = path.join(os.tmpdir(), `fufu-linux-host-${Date.now()}-${process.pid}`); fs.mkdirSync(TMP, { recursive: true });
const quiet = { log() {}, warn() {}, error() {} }; test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

test('Linux/Docker 文件主密钥保险库：AES-256-GCM加密API Key/管理密钥/机器备份密钥；错密文/错主密钥拒绝，无明文回退', async () => {
  const dir = path.join(TMP, 'host-data'); fs.mkdirSync(dir, { recursive: true });
  const env = { FUFU_SECRET_PROVIDER: 'file' };
  const vault = configureSecretStore(dir, env); assert.equal(vault.provider, 'file'); assert.equal(secretProvider(), 'file');
  const keyFile = path.join(dir, 'secrets', 'master.key'); assert.ok(fs.existsSync(keyFile)); assert.equal(fs.readFileSync(keyFile, 'utf8').trim().length, 44, '32字节Base64');
  const cipher = protectSecret('sk-linux-secret-测试'); assert.ok(cipher.startsWith(FILE_VAULT_PREFIX)); assert.ok(!cipher.includes('sk-linux-secret')); assert.equal(unprotectSecret(cipher), 'sk-linux-secret-测试');
  assert.notEqual(protectSecret('same'), protectSecret('same'), '随机IV每次密文不同');
  const bytes = Buffer.from(cipher.slice(FILE_VAULT_PREFIX.length), 'base64'); bytes[bytes.length - 1] ^= 1; assert.throws(() => unprotectSecret(FILE_VAULT_PREFIX + bytes.toString('base64')), /主密钥解密失败/);
  // 新进程/重启重新加载同一主密钥可解密；配置磁盘不出现明文API Key。
  configureSecretStore(dir, env); const cfg = new ConfigStore(dir, env); cfg.updateModel('local_default', { apiKey: 'sk-linux-live-key' }); const disk = fs.readFileSync(path.join(dir, 'config.json'), 'utf8'); assert.ok(!disk.includes('sk-linux-live-key')); assert.ok(JSON.parse(disk).models[0].apiKeyEnc.startsWith(FILE_VAULT_PREFIX));
  const cfgAgain = new ConfigStore(dir, env); assert.equal(cfgAgain.getModel('local_default').apiKey, 'sk-linux-live-key');
  // 错主密钥不能解密原密文，也不回退明文。
  const wrong = path.join(TMP, 'wrong.key'); fs.writeFileSync(wrong, Buffer.alloc(32, 7).toString('base64')); configureSecretStore(dir, { FUFU_SECRET_PROVIDER: 'file', FUFU_MASTER_KEY_FILE: wrong }); assert.throws(() => unprotectSecret(cipher), /主密钥解密失败/);
  // 显式外部 Secret 不存在必须失败，不自行创建到别处。
  assert.throws(() => configureSecretStore(dir, { FUFU_SECRET_PROVIDER: 'file', FUFU_MASTER_KEY_FILE: path.join(TMP, 'missing.secret') }), /找不到外部主密钥文件.*不会回退明文/);
  // 恢复正确provider，供无头网关/备份测试。
  const gwDir = path.join(TMP, 'host-gateway'); fs.mkdirSync(gwDir, { recursive: true }); configureSecretStore(gwDir, env);
  const gw = createGateway({ dataDir: gwDir, env: { ...env, JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    const tokenRaw = fs.readFileSync(path.join(gwDir, 'admin-token.txt'), 'utf8').trim(); assert.ok(tokenRaw.startsWith(FILE_VAULT_PREFIX), '无头管理密钥不以明文落盘'); assert.equal(unprotectSecret(tokenRaw), gw.adminToken);
    const r = await fetch(base + '/api/ping').then((x) => x.json()); assert.equal(r.ok, true); assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123456', deviceName: 'linux-test' }) })).status, 200);
  } finally { await gw.close(); }
  const backup = createBackup(gwDir, { kind: 'manual', passphrase: 'Portable-Multi-Platform-Passphrase-2026' }); assert.equal(backup.manifest.encrypted, true);
  const inspected = inspectBackup(path.join(gwDir, 'backups', backup.name), { passphrase: 'Portable-Multi-Platform-Passphrase-2026' }); assert.ok(inspected.files.has('jinshan.db')); assert.ok(!inspected.files.has('backup-key.dpapi'));
  assert.throws(() => inspectBackup(path.join(gwDir, 'backups', backup.name), { passphrase: 'wrong-passphrase', dataDir: gwDir }), /口令|解密|认证|password|decrypt/i);
  const restored = restoreBackup(gwDir, path.join(gwDir, 'backups', backup.name), { confirm: true, passphrase: 'Portable-Multi-Platform-Passphrase-2026' }); assert.equal(restored.ok, true); assert.ok(restored.safetyBackup, '恢复前自动保存安全快照');
  // 使用指定口令的离线备份可以复制到另一份数据目录恢复（仅加密主密钥本身仍留原卷）。
  const other = path.join(TMP, 'restored-on-other-host'); configureSecretStore(other, env); const cross = restoreBackup(other, path.join(gwDir, 'backups', backup.name), { confirm: true, passphrase: 'Portable-Multi-Platform-Passphrase-2026' }); assert.equal(cross.ok, true); assert.ok(fs.existsSync(path.join(other, 'jinshan.db')));
});

test('无头 CLI：doctor / backup-create 口令环境变量 / backup-inspect / admin-url 不把密钥当命令行参数', async () => {
  const dir = path.join(TMP, 'cli-data'); fs.mkdirSync(dir, { recursive: true }); const cli = path.resolve('bin/fufu-host.mjs'); const env = { ...process.env, FUFU_SECRET_PROVIDER: 'file', FUFU_DATA_DIR: dir };
  const run = (args, extra = {}) => execFileSync(process.execPath, [cli, ...args], { env: { ...env, ...extra }, encoding: 'utf8', windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  const version = run(['version']); assert.match(version, /fufu 0\.\d+\.\d+/);
  const gw = createGateway({ dataDir: dir, env: { ...env, JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); await gw.listen(0, '127.0.0.1');
  try {
    const url = run(['admin-url', '--base', 'http://nas.local:8787']); assert.match(url.trim(), /^http:\/\/nas\.local:8787\/admin#token=/); assert.equal(new URL(url.trim()).hash, '#token=' + encodeURIComponent(gw.adminToken));
    const doctor = JSON.parse(run(['doctor'])); assert.equal(doctor.secretProvider, 'file'); assert.equal(doctor.databaseExists, true);
  } finally { await gw.close(); }
  const created = JSON.parse(run(['backup-create', '--label', 'cli-portable'], { FUFU_BACKUP_PASSPHRASE: 'Cli-Migration-Passphrase-2026' })); assert.ok(fs.existsSync(created.file)); assert.equal(created.encrypted, true);
  const info = JSON.parse(run(['backup-inspect', created.file], { FUFU_BACKUP_PASSPHRASE: 'Cli-Migration-Passphrase-2026' })); assert.equal(info.encrypted, true);
  assert.throws(() => run(['restore', created.file], { FUFU_BACKUP_PASSPHRASE: 'Cli-Migration-Passphrase-2026' }), /--yes|Error|status/);
  assert.throws(() => run(['backup-inspect', created.file], { FUFU_BACKUP_PASSPHRASE: 'wrong' }), /错误/);
});

test('无头远程管理后台：默认仍拒绝非回环 Host；显式 allowRemoteAdmin 且高熵管理密钥才可访问，无/错 token 仍401', async () => {
  const dir = path.join(TMP, 'remote-admin'); fs.mkdirSync(dir, { recursive: true }); const env = { FUFU_SECRET_PROVIDER: 'file', JINSHAN_DISABLE_TAILSCALE: '1' };
  const rawStatus = (url, headers) => new Promise((resolve, reject) => { const req = http.request(url, { headers }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); }); req.on('error', reject); req.end(); });
  let gw = createGateway({ dataDir: dir, env, logger: quiet }); let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`;
  try { const status = await rawStatus(base + '/api/admin/overview', { Host: 'nas.local:8787', 'X-Admin-Token': gw.adminToken }); assert.equal(status, 403); } finally { await gw.close(); }
  gw = createGateway({ dataDir: dir, env, allowRemoteAdmin: true, logger: quiet }); addr = await gw.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${addr.port}`;
  try {
    assert.equal(await rawStatus(base + '/api/admin/overview', { Host: 'nas.local:8787' }), 401, '远程管理仍需独立管理密钥');
    assert.equal(await rawStatus(base + '/api/admin/overview', { Host: 'nas.local:8787', 'X-Admin-Token': 'wrong' }), 401);
    assert.equal(await rawStatus(base + '/api/admin/overview', { Host: 'nas.local:8787', 'X-Admin-Token': gw.adminToken }), 200, '有效高熵token允许无头管理');
  } finally { await gw.close(); }
  // 显式提供过短 ADMIN_TOKEN 时即使请求远程模式也不得放行。
  const dir2 = path.join(TMP, 'remote-short'); fs.mkdirSync(dir2, { recursive: true }); gw = createGateway({ dataDir: dir2, env: { ...env, ADMIN_TOKEN: 'short-token' }, allowRemoteAdmin: true, logger: quiet }); addr = await gw.listen(0, '127.0.0.1');
  try { const status = await rawStatus(`http://127.0.0.1:${addr.port}/api/admin/overview`, { Host: 'nas.local:8787', 'X-Admin-Token': 'short-token' }); assert.equal(status, 403); } finally { await gw.close(); }
});

test('容器监听开关：普通网关仍拒绝0.0.0.0；仅显式FUFU_ALLOW_WILDCARD_BIND=1允许容器内全接口监听，宿主机发布仍由Compose限制回环', async () => {
  const dir = path.join(TMP, 'wildcard'); fs.mkdirSync(dir, { recursive: true }); const baseEnv = { FUFU_SECRET_PROVIDER: 'file', JINSHAN_DISABLE_TAILSCALE: '1' };
  let gw = createGateway({ dataDir: dir, env: baseEnv, logger: quiet });
  try { await assert.rejects(() => gw.listen(0, '0.0.0.0'), /LAN 模式必须显式指定一个私有 IPv4/); } finally { await gw.close(); }
  const dir2 = path.join(TMP, 'wildcard-allowed'); fs.mkdirSync(dir2, { recursive: true }); gw = createGateway({ dataDir: dir2, env: { ...baseEnv, FUFU_ALLOW_WILDCARD_BIND: '1' }, logger: quiet });
  try { const addr = await gw.listen(0, '0.0.0.0'); assert.equal(addr.address, '0.0.0.0'); const ping = await fetch(`http://127.0.0.1:${addr.port}/api/ping`).then((r) => r.json()); assert.equal(ping.ok, true); } finally { await gw.close(); }
});
