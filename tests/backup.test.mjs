import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createGateway } from '../server.mjs';
import { Store } from '../src/store.mjs';
import { inspectBackup, listBackups, backupDir, restoreBackup } from '../src/backup.mjs';
import { VERSION } from '../src/config.mjs';

const TMP = path.join(os.tmpdir(), `fufu-backup-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const quiet = { log() {}, warn() {}, error() {} };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

test('在线一致性备份/下载：包含 SQLite、config、可选 model-services，条目哈希正确，不含管理密钥明文', async () => {
  const dataDir = path.join(TMP, 'online'); fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'model-services.json'), JSON.stringify({ services: [{ id: 'demo', enabled: false }] }), 'utf8');
  const gw = createGateway({ dataDir, machineId: 'backup-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
  try {
    assert.ok(fs.existsSync(path.join(dataDir, 'gateway.lock')), '运行中的网关应写离线恢复检测锁');
    assert.equal((await fetch(base + '/api/admin/backups')).status, 401);
    const invite = await fetch(base + '/api/admin/invitations', { method: 'POST', headers: admin, body: JSON.stringify({ ttlMinutes: 60 }) }).then((r) => r.json());
    const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '备份测试用户', password: 'backup-user-password-2026', inviteCode: invite.invitation.code, deviceName: '备份测试设备' }) });
    assert.equal(reg.status, 200);
    const res = await fetch(base + '/api/admin/backups', { method: 'POST', headers: admin, body: '{}' });
    assert.equal(res.status, 200); const out = await res.json();
    assert.equal(out.ok, true); assert.match(out.backup.name, /^manual-\d{8}-\d{6}-\d{3}\.tar\.gz$/);
    assert.ok(out.backup.size > 1024); assert.equal(out.backup.manifest.entries.map((e) => e.name).join(','), 'jinshan.db,config.json,model-services.json');
    assert.equal(out.backup.manifest.encrypted, true); assert.equal(out.backup.manifest.encryption.algorithm, 'AES-256-GCM'); assert.equal(out.backup.manifest.encryption.authenticated, true); assert.equal(out.backup.manifest.encryption.mode, 'machine'); assert.match(out.backup.manifest.warning, /DPAPI.*加密.*认证/);
    const archive = path.join(backupDir(dataDir), out.backup.name);
    assert.equal(sha(fs.readFileSync(archive)), out.backup.sha256);
    const inspected = inspectBackup(archive);
    assert.equal(inspected.encrypted, true); assert.equal(inspected.encryptionMode, 'machine');
    assert.deepEqual(inspected.manifest.entries.map((e) => e.name), ['jinshan.db', 'config.json', 'model-services.json']);
    assert.ok(!inspected.files.has('admin-token.txt') && !inspected.files.has('gateway.lock'));
    assert.equal(inspected.files.get('jinshan.db').subarray(0, 15).toString('ascii'), 'SQLite format 3');
    assert.ok(!inspected.files.get('config.json').toString('utf8').includes(gw.adminToken), '备份 config 不应包含控制台管理密钥');
    // 真实 HTTP 下载与磁盘一致。
    const dl = await fetch(`${base}/api/admin/backups/${encodeURIComponent(out.backup.name)}/download`, { headers: admin });
    assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'application/octet-stream');
    const bytes = Buffer.from(await dl.arrayBuffer()); assert.equal(bytes.length, out.backup.size); assert.equal(sha(bytes), out.backup.sha256);
    assert.ok(bytes.subarray(0, 8).equals(Buffer.from('FUFUBAK1')), '磁盘/下载应为认证加密容器而非明文 tar.gz');
    assert.ok(!bytes.includes(Buffer.from('SQLite format 3')) && !bytes.includes(Buffer.from('备份测试用户')) && !bytes.includes(Buffer.from('jinshan.db')), '密文不得泄露数据库头、用户名或内部文件名');
    const listed = await fetch(base + '/api/admin/backups', { headers: admin }).then((r) => r.json());
    assert.equal(listed.backups.length, 1); assert.equal(listed.backups[0].kind, 'manual'); assert.equal(listed.backups[0].encrypted, true);
    assert.equal((await fetch(base + '/api/admin/backups/..%2Fgateway.lock/download', { headers: admin })).status, 404);
    const events = await fetch(base + '/api/admin/events?limit=30', { headers: admin }).then((r) => r.json());
    assert.ok(events.events.some((e) => e.type === 'backup.created'));
  } finally { await gw.close(); }
  assert.equal(fs.existsSync(path.join(dataDir, 'gateway.lock')), false, '正常关闭后应移除恢复检测锁');
});

test('离线恢复：运行中拒绝；确认后先自动保存 pre-restore，恢复数据库/config并清除旧 WAL/SHM；损坏归档不改数据', async () => {
  const dataDir = path.join(TMP, 'restore'); fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'model-services.json'), '{"before":"restore"}', 'utf8');
  let gw = createGateway({ dataDir, machineId: 'restore-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let addr = await gw.listen(0, '127.0.0.1'); let base = `http://127.0.0.1:${addr.port}`; const admin = { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' };
  // 准备可辨识的账户、配置与原始备份。
  const invite = await fetch(base + '/api/admin/invitations', { method: 'POST', headers: admin, body: JSON.stringify({ ttlMinutes: 60 }) }).then((r) => r.json());
  const reg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '要恢复的用户', password: 'recover-user-password-2026', inviteCode: invite.invitation.code, deviceName: '恢复测试设备' }) });
  assert.equal(reg.status, 200); const userId = (await reg.json()).account.id;
  await fetch(base + '/api/admin/settings', { method: 'POST', headers: admin, body: JSON.stringify({ serverName: '恢复前的名字', publicUrl: '' }) });
  const good = await fetch(base + '/api/admin/backups', { method: 'POST', headers: admin, body: '{}' }).then((r) => r.json());
  const archive = path.join(backupDir(dataDir), good.backup.name);
  // 运行中恢复必须拒绝，且不改动任何数据。
  assert.throws(() => restoreBackup(dataDir, archive, { confirm: true }), /仍在运行/);
  await gw.close(); gw = null;
  // 模拟用户误删/改坏：删账户、改主机名、改本地模型自动启动配置。
  fs.writeFileSync(path.join(dataDir, 'model-services.json'), '{"after":"broken"}', 'utf8');
  const broken = new Store(dataDir);
  broken.deleteAccount(userId); broken.close();
  const cfgFile = path.join(dataDir, 'config.json'); const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); cfg.serverName = '改坏了'; fs.writeFileSync(cfgFile, JSON.stringify(cfg), 'utf8');
  fs.writeFileSync(path.join(dataDir, 'jinshan.db-wal'), Buffer.from('stale-wal')); fs.writeFileSync(path.join(dataDir, 'jinshan.db-shm'), Buffer.from('stale-shm'));
  // 损坏归档/未确认均拒绝且不触碰当前坏数据。
  const tampered = path.join(TMP, 'tampered.tar.gz'); const raw = fs.readFileSync(archive); raw[Math.floor(raw.length / 2)] ^= 0xff; fs.writeFileSync(tampered, raw);
  assert.throws(() => restoreBackup(dataDir, tampered, { confirm: true }), /校验|invalid|incorrect|备份/);
  assert.throws(() => restoreBackup(dataDir, archive, { confirm: false }), /必须明确/);
  const damagedCheck = new Store(dataDir); assert.equal(damagedCheck.getAccount(userId), null); damagedCheck.close();
  const restored = restoreBackup(dataDir, archive, { confirm: true });
  assert.equal(restored.ok, true); assert.deepEqual(restored.restored, ['jinshan.db', 'config.json', 'model-services.json']);
  assert.match(restored.safetyBackup, /^pre-restore-/);
  assert.equal(fs.existsSync(path.join(dataDir, 'jinshan.db-wal')), false); assert.equal(fs.existsSync(path.join(dataDir, 'jinshan.db-shm')), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'model-services.json'), 'utf8'), '{"before":"restore"}');
  const check = new Store(dataDir);
  assert.equal(check.getAccount(userId).username, '要恢复的用户', '恢复后账户/对话等 SQLite 数据回来了');
  check.close();
  assert.equal(JSON.parse(fs.readFileSync(cfgFile, 'utf8')).serverName, '恢复前的名字');
  const safety = inspectBackup(path.join(backupDir(dataDir), restored.safetyBackup));
  assert.equal(safety.manifest.kind, 'pre-restore');
  const safetyStage = path.join(TMP, 'inspect-safety'); fs.mkdirSync(safetyStage, { recursive: true }); fs.writeFileSync(path.join(safetyStage, 'jinshan.db'), safety.files.get('jinshan.db'));
  const safetyStore = new Store(safetyStage); assert.equal(safetyStore.getAccount(userId), null, '恢复前快照保存的是误删后的当前数据，可用于回滚恢复动作本身'); safetyStore.close();
  // 恢复后的数据可由应用正常启动并继续使用同一管理密钥（admin-token 不在归档中，未被替换）。
  gw = createGateway({ dataDir, machineId: 'restore-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); addr = await gw.listen(0, '127.0.0.1'); base = `http://127.0.0.1:${addr.port}`;
  const overview = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(overview.server.name, '恢复前的名字'); assert.equal(overview.counts.accounts, 2);
  await gw.close(); gw = null;
});

test('升级前自动快照：旧版本/无标记数据先备份再加载；同版本重启不重复；备份失败阻止带病迁移', async () => {
  const dataDir = path.join(TMP, 'upgrade'); fs.mkdirSync(dataDir, { recursive: true });
  let gw = createGateway({ dataDir, machineId: 'upgrade-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  await gw.listen(0, '127.0.0.1'); const originalToken = gw.adminToken; await gw.close(); gw = null;
  // 新目录首次启动不产生迁移快照，但写版本标记。
  assert.equal(listBackups(dataDir).length, 0);
  const marker = path.join(dataDir, '.fufu-version.json'); assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).version, VERSION);
  fs.writeFileSync(marker, JSON.stringify({ version: '0.1.0', updatedAt: new Date().toISOString() }), 'utf8');
  const logs = []; const log = { log(m) { logs.push(m); }, warn() {}, error() {} };
  gw = createGateway({ dataDir, machineId: 'upgrade-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: log }); await gw.listen(0, '127.0.0.1'); await gw.close(); gw = null;
  let backups = listBackups(dataDir); assert.equal(backups.length, 1); assert.equal(backups[0].kind, 'pre-migration');
  const check = inspectBackup(path.join(backupDir(dataDir), backups[0].name));
  assert.equal(check.manifest.kind, 'pre-migration'); assert.equal(check.manifest.sourceVersion, '0.1.0'); assert.equal(check.manifest.targetVersion, VERSION);
  assert.ok(check.files.has('jinshan.db') && check.files.has('config.json'));
  assert.ok(logs.some((m) => m.includes('automatic pre-migration backup created')));
  assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).version, VERSION);
  gw = createGateway({ dataDir, machineId: 'upgrade-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); await gw.listen(0, '127.0.0.1');
  assert.equal(gw.adminToken, originalToken, '备份/重启不改变现有管理密钥');
  await gw.close(); gw = null;
  assert.equal(listBackups(dataDir).length, 1, '同版本重启不再制造自动快照');
  // 无标记但有数据（从旧版直接升级）也自动备份；目标 backups 被普通文件占用时阻止启动加载。
  fs.writeFileSync(marker, JSON.stringify({ version: 'unmarked-old', updatedAt: new Date().toISOString() }), 'utf8');
  fs.rmSync(backupDir(dataDir), { recursive: true, force: true }); fs.writeFileSync(backupDir(dataDir), 'not-a-directory');
  assert.throws(() => createGateway({ dataDir, machineId: 'upgrade-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }), /升级前自动备份失败/);
});

test('自动快照保留上限：只修剪 pre-migration/pre-restore，手动备份永久保留', async () => {
  const dataDir = path.join(TMP, 'retention'); fs.mkdirSync(dataDir, { recursive: true });
  const gw = createGateway({ dataDir, machineId: 'retention-test', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet }); await gw.listen(0, '127.0.0.1'); await gw.close();
  const { createBackup, pruneAutomaticBackups } = await import('../src/backup.mjs');
  const manual = createBackup(dataDir, { kind: 'manual' });
  const envBefore = process.env.FUFU_AUTO_BACKUP_KEEP;
  try {
    process.env.FUFU_AUTO_BACKUP_KEEP = '2';
    for (let i = 0; i < 4; i++) createBackup(dataDir, { kind: 'pre-restore', fromVersion: 'test' });
    const all = listBackups(dataDir);
    assert.equal(all.filter((b) => b.kind === 'manual').length, 1);
    assert.equal(all.filter((b) => b.kind === 'pre-restore').length, 2, '仅保留最近 2 个自动快照');
    assert.ok(all.some((b) => b.name === manual.name), '手动备份不受自动修剪影响');
    assert.equal(pruneAutomaticBackups(dataDir, 2).keep, 2);
  } finally { if (envBefore === undefined) delete process.env.FUFU_AUTO_BACKUP_KEEP; else process.env.FUFU_AUTO_BACKUP_KEEP = envBefore; }
});
