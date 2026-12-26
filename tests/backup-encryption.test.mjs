import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createGateway } from '../server.mjs';
import { createBackup, inspectBackup, restoreBackup, listBackups, backupDir } from '../src/backup.mjs';

const quiet = { log() {}, warn() {}, error() {} };
const TMP = path.join(os.tmpdir(), `fufu-backup-crypto-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('备份默认机器加密：DPAPI 工作密钥不出现在归档； AES-GCM 认证任何位篡改并拒绝用其他目录机器密钥解密', async () => {
  const dataDir = path.join(TMP, 'machine'); fs.mkdirSync(dataDir, { recursive: true });
  const gw = createGateway({ dataDir, machineId: 'backup-crypto', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  try {
    const archive = path.join(backupDir(dataDir), 'machine-case.tar.gz');
    const out = createBackup(dataDir, { db: gw.store.db, label: '机密聊天备份' });
    fs.renameSync(path.join(backupDir(dataDir), out.name), archive);
    assert.equal(out.manifest.schema, 2); assert.equal(out.manifest.encrypted, true); assert.equal(out.manifest.encryption.authenticated, true); assert.equal(out.manifest.encryption.mode, 'machine');
    const raw = fs.readFileSync(archive); assert.equal(raw.subarray(0, 8).toString('ascii'), 'FUFUBAK1'); assert.ok(!raw.includes(Buffer.from('SQLite format 3')) && !raw.includes(Buffer.from('机密聊天备份')));
    const keyFile = path.join(dataDir, 'backup-key.dpapi'); assert.ok(fs.existsSync(keyFile)); const storedKey = fs.readFileSync(keyFile, 'utf8');
    assert.ok(storedKey.startsWith(process.platform === 'win32' ? 'dpapi:v1:' : '{"format":"fufu-local-key-v1"'));
    assert.ok(!raw.includes(Buffer.from(storedKey)), '归档不得包含本机受保护密钥');
    const opened = inspectBackup(archive); assert.equal(opened.encryptionMode, 'machine'); assert.ok(opened.files.get('jinshan.db').subarray(0, 15).equals(Buffer.from('SQLite format 3')));
    // 移到没有本机密钥的目录，无法解密。
    const foreign = path.join(TMP, 'foreign', 'backups'); fs.mkdirSync(foreign, { recursive: true }); const moved = path.join(foreign, 'machine-case.tar.gz'); fs.copyFileSync(archive, moved);
    assert.throws(() => inspectBackup(moved), /缺少本机备份密钥|无法读取本机备份密钥|本机密钥不匹配/);
    // 篡改/截断都必须在解密认证阶段失败。
    for (const where of ['headerMagic', 'iv', 'ciphertext', 'tag']) {
      const bad = Buffer.from(raw);
      if (where === 'headerMagic') bad[0] ^= 1;
      else if (where === 'iv') bad[8 + 1 + 16 + 4] ^= 1;
      else if (where === 'ciphertext') bad[Math.floor(bad.length / 2)] ^= 1;
      else bad[bad.length - 1] ^= 1;
      const f = path.join(TMP, `bad-${where}.bin`); fs.writeFileSync(f, bad);
      assert.throws(() => inspectBackup(f, { dataDir }), /不支持的备份|完整性认证失败|截断/);
    }
    const cut = raw.subarray(0, raw.length - 16); const cf = path.join(TMP, 'cut.bin'); fs.writeFileSync(cf, cut);
    assert.throws(() => inspectBackup(cf, { dataDir }), /截断|完整性认证失败/);
  } finally { await gw.close(); }
});

test('口令导出备份：scrypt+ AES-256-GCM 跨目录恢复；无口令/错误口令/改密文均拒绝且目标数据不被替换', async () => {
  const source = path.join(TMP, 'pass-source'); fs.mkdirSync(source, { recursive: true });
  const gw = createGateway({ dataDir: source, machineId: 'backup-pass', env: { JINSHAN_DISABLE_TAILSCALE: '1' }, logger: quiet });
  let archive;
  try {
    gw.store.createConversation({ id: 'conv_secret_1', accountId: gw.store.getDefaultAdmin()?.id || gw.store.db.prepare("SELECT id FROM accounts WHERE role='admin' LIMIT 1").get().id, title: '只有授权恢复者可见', modelId: 'local_default', now: Date.now() });
    const phrase = 'correct horse battery staple 2026';
    const out = createBackup(source, { db: gw.store.db, passphrase: phrase, label: '跨电脑机密' });
    archive = path.join(TMP, 'portable-backup.bin'); fs.copyFileSync(path.join(backupDir(source), out.name), archive);
    assert.equal(out.manifest.encryption.mode, 'passphrase'); assert.equal(out.manifest.encryption.portable, true); assert.match(out.manifest.encryption.kdf, /scrypt/);
    const raw = fs.readFileSync(archive); assert.ok(raw.subarray(0, 8).equals(Buffer.from('FUFUBAK1')) && !raw.includes(Buffer.from('只有授权恢复者可见')) && !raw.includes(Buffer.from('portable-backup')));
    assert.throws(() => inspectBackup(archive), /口令加密.*备份口令/);
    assert.throws(() => inspectBackup(archive, { passphrase: 'wrong-passphrase-12345' }), /完整性认证失败/);
    const ok = inspectBackup(archive, { passphrase: phrase }); assert.equal(ok.encryptionMode, 'passphrase'); assert.equal(ok.manifest.encrypted, true);
    assert.ok(!ok.files.has('backup-key.dpapi') && !ok.files.has('admin-token.txt'));
    // 新目录没有原机器密钥也可恢复；口令错误/未提供在触碰目标前失败。
    const target = path.join(TMP, 'pass-target'); fs.mkdirSync(target, { recursive: true });
    assert.throws(() => restoreBackup(target, archive, { confirm: true, passphrase: 'wrong-passphrase-12345' }), /完整性认证失败/);
    assert.throws(() => restoreBackup(target, archive, { confirm: true }), /备份口令/);
    assert.ok(!fs.existsSync(path.join(target, 'jinshan.db')), '失败认证不得写入或替换目标数据库');
    const restored = restoreBackup(target, archive, { confirm: true, passphrase: phrase });
    assert.equal(restored.ok, true); assert.equal(restored.encryptionMode, 'passphrase');
    assert.ok(restored.safetyBackup === null, '空目标首次恢复无需旧数据安全快照');
    assert.ok(fs.existsSync(path.join(target, 'jinshan.db')));
    // 目标已有数据时：篡改备份认证失败不得创建/改动当前数据；正确恢复自动创建本机加密 safety 快照。
    const before = fs.readFileSync(path.join(target, 'jinshan.db')); const beforeList = listBackups(target).length;
    const bad = Buffer.from(raw); bad[bad.length - 20] ^= 0x80; const badFile = path.join(TMP, 'tampered-pass.bin'); fs.writeFileSync(badFile, bad);
    assert.throws(() => restoreBackup(target, badFile, { confirm: true, passphrase: phrase }), /完整性认证失败/);
    assert.ok(fs.readFileSync(path.join(target, 'jinshan.db')).equals(before)); assert.equal(listBackups(target).length, beforeList);
    const again = restoreBackup(target, archive, { confirm: true, passphrase: phrase }); assert.ok(again.safetyBackup);
    const safety = inspectBackup(path.join(backupDir(target), again.safetyBackup)); assert.equal(safety.manifest.kind, 'pre-restore'); assert.equal(safety.manifest.encrypted, true);
  } finally { await gw.close(); }
});
