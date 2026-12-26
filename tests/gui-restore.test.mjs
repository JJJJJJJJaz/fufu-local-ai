import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createGateway } from '../server.mjs';
import { performManagedRestore, inspectBackup, backupDir } from '../src/backup.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-gui-restore-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

function convIds(dbFile) { const db = new DatabaseSync(dbFile, { readOnly: true }); try { return db.prepare('SELECT id FROM conversations ORDER BY id').all().map((r) => r.id); } finally { db.close(); } }

test('GUI 恢复（本机加密备份）：仅托管网关可用；确认/验签先于改动；关闭 DB 后原子恢复，pre-restore 加密快照保留恢复前新数据，重启后读取到成功报告', async () => {
  const dataDir = path.join(TMP, 'machine'); fs.mkdirSync(dataDir, { recursive: true });
  let gw; let resolveDone; const done = new Promise((resolve) => { resolveDone = resolve; });
  gw = createGateway({ dataDir, machineId: 'gui-restore-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet, onRestoreRequested: async (args) => { try { resolveDone(await performManagedRestore(gw, dataDir, args.file, args)); } catch (err) { resolveDone({ ok: false, error: String(err) }); } } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
  const backupRes = await fetch(base + '/api/admin/backups', { method: 'POST', headers: admin, body: '{}' }).then((r) => r.json());
  const backupName = backupRes.backup.name;
  const owner = gw.store.getDefaultAdmin();
  gw.store.createConversation({ id: 'conv_after_backup', accountId: owner.id, title: '备份之后新增的数据', modelId: 'local_default', assistantId: '', now: Date.now() + 1000 });
  assert.deepEqual(convIds(path.join(dataDir, 'jinshan.db')), ['conv_after_backup']);
  let listed = await fetch(base + '/api/admin/backups', { headers: admin }).then((r) => r.json());
  assert.equal(listed.guiRestoreAvailable, true); assert.equal(listed.backups[0].encrypted, true); assert.equal(listed.backups[0].encryptionMode, 'machine'); assert.equal(listed.lastRestore, null);
  const url = `${base}/api/admin/backups/${backupName}/restore`;
  let r = await fetch(url, { method: 'POST', headers: admin, body: '{}' }); assert.equal(r.status, 400); assert.equal((await r.json()).error.type, 'restore_confirmation_required');
  assert.equal((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) })).status, 401, '恢复必须管理密钥');
  assert.deepEqual(convIds(path.join(dataDir, 'jinshan.db')), ['conv_after_backup'], '未确认请求不得改动数据');
  assert.equal((await fetch(url.replace(backupName, 'not-exists.tar.gz'), { method: 'POST', headers: admin, body: JSON.stringify({ confirm: true }) })).status, 404);
  r = await fetch(url, { method: 'POST', headers: admin, body: JSON.stringify({ confirm: true }) });
  assert.equal(r.status, 200); const accepted = await r.json(); assert.equal(accepted.accepted, true); assert.equal(accepted.restarting, true); assert.equal(accepted.verified.encryptionMode, 'machine');
  const result = await Promise.race([done, new Promise((_, reject) => setTimeout(() => reject(new Error('托管恢复未在期限内执行')), 15000))]);
  assert.equal(result.ok, true); assert.ok(result.restored.includes('jinshan.db')); assert.ok(result.safetyBackup); assert.equal(result.encryptionMode, 'machine');
  await assert.rejects(fetch(base + '/api/ping'), '恢复期间网关按设计退出以释放端口/DB，供桌面主进程重启');
  assert.equal(fs.existsSync(path.join(dataDir, 'gateway.lock')), false, '正常关闭应释放恢复检测锁');
  assert.deepEqual(convIds(path.join(dataDir, 'jinshan.db')), [], '恢复后回到备份时点，不含之后新增的对话');
  const report = JSON.parse(fs.readFileSync(path.join(dataDir, 'restore-result.json'), 'utf8')); assert.equal(report.ok, true); assert.equal(report.backup, backupName); assert.equal(report.safetyBackup, result.safetyBackup);
  // 恢复前自动快照应是加密认证格式，且保留备份之后、恢复之前的新数据用于回滚。
  const safetyPath = path.join(backupDir(dataDir), result.safetyBackup);
  const rawSafety = fs.readFileSync(safetyPath); assert.equal(rawSafety.subarray(0, 8).toString('ascii'), 'FUFUBAK1');
  const safety = inspectBackup(safetyPath); assert.equal(safety.encryptionMode, 'machine'); assert.equal(safety.manifest.kind, 'pre-restore'); assert.equal(safety.manifest.encrypted, true);
  const tempDb = path.join(TMP, 'safety.db'); fs.writeFileSync(tempDb, safety.files.get('jinshan.db')); assert.deepEqual(convIds(tempDb), ['conv_after_backup']);
  // 模拟 Electron 重新拉起网关：数据目录正常打开，报告可读。
  const restarted = createGateway({ dataDir, machineId: 'gui-restore-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr2 = await restarted.listen(0, '127.0.0.1');
  try {
    listed = await fetch(`http://127.0.0.1:${addr2.port}/api/admin/backups`, { headers: { 'X-Admin-Token': restarted.adminToken } }).then((r) => r.json());
    assert.equal(listed.lastRestore.ok, true); assert.equal(listed.lastRestore.backup, backupName); assert.ok(listed.backups.some((b) => b.name === result.safetyBackup && b.kind === 'pre-restore')); assert.equal(listed.guiRestoreAvailable, false, '非托管实例不提供在线恢复');
  } finally { await restarted.close(); }
});

test('GUI 恢复（口令备份）：缺少/错误口令在关闭网关前拒绝且不改数据；正确口令执行恢复；缺失确认与无托管执行器分别拒绝', async () => {
  const dataDir = path.join(TMP, 'pass'); fs.mkdirSync(dataDir, { recursive: true });
  let gw; let resolveDone; const done = new Promise((resolve) => { resolveDone = resolve; });
  gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet, onRestoreRequested: async (args) => { resolveDone(await performManagedRestore(gw, dataDir, args.file, args)); } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`; const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
  const passphrase = 'GUI-portable-pass-2026!';
  const created = await fetch(base + '/api/admin/backups', { method: 'POST', headers: admin, body: JSON.stringify({ passphrase }) }).then((r) => r.json());
  assert.equal(created.backup.manifest.encryption.mode, 'passphrase'); const name = created.backup.name;
  const owner = gw.store.getDefaultAdmin(); gw.store.createConversation({ id: 'conv_pass_after', accountId: owner.id, title: '新增', modelId: 'local_default', now: Date.now() + 1000 });
  let listed = await fetch(base + '/api/admin/backups', { headers: admin }).then((r) => r.json()); assert.equal(listed.backups[0].encryptionMode, 'passphrase');
  const url = `${base}/api/admin/backups/${name}/restore`;
  let r = await fetch(url, { method: 'POST', headers: admin, body: JSON.stringify({ confirm: true }) }); assert.equal(r.status, 400); assert.match((await r.json()).error.message, /口令/);
  r = await fetch(url, { method: 'POST', headers: admin, body: JSON.stringify({ confirm: true, passphrase: 'wrong-passphrase' }) }); assert.equal(r.status, 400);
  assert.ok((await r.json()).error.message.includes('当前数据未改动'));
  assert.equal((await fetch(base + '/api/ping')).status, 200, '验证失败不得关闭正在工作的网关');
  assert.deepEqual(convIds(path.join(dataDir, 'jinshan.db')), ['conv_pass_after']);
  r = await fetch(url, { method: 'POST', headers: admin, body: JSON.stringify({ confirm: true, passphrase }) }); assert.equal(r.status, 200); assert.equal((await r.json()).verified.encryptionMode, 'passphrase');
  const result = await done; assert.equal(result.ok, true); assert.equal(result.encryptionMode, 'passphrase'); assert.ok(result.safetyBackup);
  assert.deepEqual(convIds(path.join(dataDir, 'jinshan.db')), []);
  const unmanaged = createGateway({ dataDir: path.join(TMP, 'unmanaged'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  try {
    const a = await unmanaged.listen(0, '127.0.0.1');
    const res = await fetch(`http://127.0.0.1:${a.port}/api/admin/backups/any.tar.gz/restore`, { method: 'POST', headers: { 'X-Admin-Token': unmanaged.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
    assert.equal(res.status, 501); assert.equal((await res.json()).error.type, 'restore_desktop_required');
    const options = await fetch(`http://127.0.0.1:${a.port}/api/admin/backups`, { headers: { 'X-Admin-Token': unmanaged.adminToken } }).then((x) => x.json()); assert.equal(options.guiRestoreAvailable, false);
  } finally { await unmanaged.close(); }
});
