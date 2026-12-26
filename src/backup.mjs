/**
 * 芙芙本地备份/恢复：SQLite 一致性快照 + config（DPAPI 密文）+ 可选 model-services.json。
 * 单文件备份，不上传网络；固定白名单条目 + 逐文件 SHA-256。
 * v0.4 起默认使用 AES-256-GCM 加密并认证完整内容（机器密钥由 Windows DPAPI 保护），
 * 可选口令模式（scrypt + AES-256-GCM）用于跨电脑导出/恢复。仍可读取旧版明文 v1 备份。
 * DPAPI 密文只能在原 Windows 用户/电脑解密；迁移到新电脑后仍需重新填写模型 Key。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { VERSION } from './config.mjs';
import { protectSecret, unprotectSecret, DPAPI_PREFIX } from './dpapi.mjs';

export const BACKUP_SCHEMA = 2;
export const BACKUP_DIR = 'backups';
export const BACKUP_EXT = '.tar.gz';
const BACKUP_MAGIC = Buffer.from('FUFUBAK1', 'ascii');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = BACKUP_MAGIC.length + 1 + SALT_LEN + IV_LEN;
const machineKeys = new Map();
const ALLOWED_FILES = ['config.json', 'model-services.json', 'jinshan.db'];
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function octal(buf, offset, length, value) {
  const s = Math.max(0, Math.floor(Number(value) || 0)).toString(8).padStart(length - 1, '0').slice(-(length - 1));
  buf.write(`${s}\0`, offset, length, 'ascii');
}

function tarHeader(name, size, mtime) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) throw new Error('非法备份条目名称');
  const h = Buffer.alloc(512, 0);
  h.write(name, 0, name.length, 'ascii');
  octal(h, 100, 8, 0o644); octal(h, 108, 8, 0); octal(h, 116, 8, 0);
  octal(h, 124, 12, size); octal(h, 136, 12, mtime);
  h.fill(0x20, 148, 156); h[156] = 0x30;
  h.write('ustar\0', 257, 6, 'ascii'); h.write('00', 263, 2, 'ascii');
  let sum = 0; for (const byte of h) sum += byte;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return h;
}

function packTarGz(files, now = Date.now()) {
  const mtime = Math.floor(now / 1000);
  const chunks = [];
  for (const [name, data] of files) {
    chunks.push(tarHeader(name, data.length, mtime), data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return zlib.gzipSync(Buffer.concat(chunks), { level: 9 });
}

function unpackTarGz(gz) {
  const tar = zlib.gunzipSync(gz, { maxOutputLength: 2 * 1024 * 1024 * 1024 });
  const files = new Map();
  let off = 0;
  while (off + 512 <= tar.length) {
    const h = tar.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const nameEnd = h.indexOf(0, 0); const name = h.subarray(0, nameEnd < 0 ? 100 : Math.min(nameEnd, 100)).toString('ascii');
    if (!/^[A-Za-z0-9._-]{1,100}$/.test(name) || files.has(name)) throw new Error('备份包含非法或重复条目');
    const storedOctal = h.subarray(148, 156).toString('ascii').replace(/\0.*$/, '').trim();
    if (!/^[0-7]+$/.test(storedOctal)) throw new Error('备份 tar 校验和字段无效');
    const storedSum = parseInt(storedOctal, 8);
    h.fill(0x20, 148, 156); let calc = 0; for (const b of h) calc += b;
    if (storedSum !== calc) throw new Error('备份 tar 校验和无效');
    const type = String.fromCharCode(h[156]); if (type !== '0' && type !== '\0') throw new Error('备份只允许普通文件条目');
    const sizeStr = h.subarray(124, 136).toString('ascii').replace(/\0/g, '').trim();
    if (!/^[0-7]+$/.test(sizeStr)) throw new Error('备份条目大小无效');
    const size = parseInt(sizeStr, 8); off += 512;
    if (size > tar.length - off) throw new Error('备份条目被截断');
    files.set(name, Buffer.from(tar.subarray(off, off + size)));
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

export function backupDir(dataDir) { return path.join(path.resolve(dataDir), BACKUP_DIR); }

/** 本机自动加密密钥：Windows 下随机 256 位密钥由 DPAPI(CurrentUser) 保护；仅保存在数据目录，不进入备份或仓库。 */
function machineBackupKey(dataDir, { create = true } = {}) {
  const keyPath = path.join(path.resolve(dataDir), 'backup-key.dpapi');
  if (machineKeys.has(keyPath)) return machineKeys.get(keyPath);
  if (fs.existsSync(keyPath)) {
    let key;
    try {
      const stored = fs.readFileSync(keyPath, 'utf8').trim();
      if (process.platform === 'win32') {
        if (!stored.startsWith(DPAPI_PREFIX)) throw new Error('本机备份密钥不是 DPAPI 格式');
        key = Buffer.from(unprotectSecret(stored), 'base64');
      } else key = Buffer.from(JSON.parse(stored).key, 'base64');
      if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('本机备份密钥长度无效');
    } catch (err) { throw new Error(`无法读取本机备份密钥：${err?.message || err}`); }
    machineKeys.set(keyPath, key); return key;
  }
  if (!create) throw new Error('缺少本机备份密钥：机器加密备份只能在原电脑的同一 Windows 用户下恢复；跨电脑请使用口令导出备份。');
  const key = crypto.randomBytes(32);
  const stored = process.platform === 'win32' ? protectSecret(key.toString('base64')) : JSON.stringify({ format: 'fufu-local-key-v1', key: key.toString('base64') });
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  fs.writeFileSync(keyPath + '.tmp', stored, { mode: 0o600 }); fs.renameSync(keyPath + '.tmp', keyPath);
  machineKeys.set(keyPath, key); return key;
}

function passphraseKey(passphrase, salt) {
  const text = String(passphrase ?? '');
  if (text.length < 8) throw new Error('备份口令至少需要 8 个字符；建议使用 12 个字符以上的独立口令。');
  if (text.length > 256) throw new Error('备份口令过长');
  return crypto.scryptSync(text.normalize('NFC'), salt, 32, { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
}

/** 加密并认证完整 gzip/tar 载荷。头与模式参与 GCM AAD；16 字节 tag 附在末尾，任何位被改动均在解密前拒绝。 */
function sealArchive(gz, dataDir, passphrase = null) {
  const passMode = typeof passphrase === 'string' && passphrase.length > 0;
  const mode = passMode ? 2 : 1;
  const salt = passMode ? crypto.randomBytes(SALT_LEN) : Buffer.alloc(SALT_LEN, 0);
  const iv = crypto.randomBytes(IV_LEN);
  const header = Buffer.concat([BACKUP_MAGIC, Buffer.from([mode]), salt, iv]);
  const key = passMode ? passphraseKey(passphrase, salt) : machineBackupKey(dataDir);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const ciphertext = Buffer.concat([cipher.update(gz), cipher.final()]);
  return Buffer.concat([header, ciphertext, cipher.getAuthTag()]);
}

export function isEncryptedBackupBytes(raw) {
  return Buffer.isBuffer(raw) && raw.length >= BACKUP_MAGIC.length && raw.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC);
}

/** 解密/认证。旧明文 gzip 原样返回以支持 v1 归档；加密容器错误/口令错误/篡改一律拒绝。 */
function openArchive(raw, { dataDir = null, passphrase = null } = {}) {
  if (!isEncryptedBackupBytes(raw)) {
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) return { gz: raw, encrypted: false, mode: 'legacy-plaintext' };
    throw new Error('不支持的备份文件格式');
  }
  if (raw.length < HEADER_LEN + TAG_LEN) throw new Error('加密备份被截断');
  const header = raw.subarray(0, HEADER_LEN); const mode = header[BACKUP_MAGIC.length];
  if (mode !== 1 && mode !== 2) throw new Error('不支持的备份加密模式');
  const salt = header.subarray(BACKUP_MAGIC.length + 1, BACKUP_MAGIC.length + 1 + SALT_LEN);
  const iv = header.subarray(BACKUP_MAGIC.length + 1 + SALT_LEN, HEADER_LEN);
  const ciphertext = raw.subarray(HEADER_LEN, raw.length - TAG_LEN); const tag = raw.subarray(raw.length - TAG_LEN);
  let key;
  if (mode === 1) {
    if (!dataDir) throw new Error('机器加密备份需要原电脑的数据目录/本机密钥');
    key = machineBackupKey(dataDir, { create: false });
  } else {
    if (typeof passphrase !== 'string' || !passphrase) throw new Error('该备份使用口令加密，请输入导出时设置的备份口令');
    key = passphraseKey(passphrase, salt);
  }
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv); decipher.setAAD(header); decipher.setAuthTag(tag);
    const gz = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return { gz, encrypted: true, mode: mode === 2 ? 'passphrase' : 'machine' };
  } catch { throw new Error(mode === 2 ? '备份完整性认证失败：口令不正确或文件被篡改/损坏' : '备份完整性认证失败：本机密钥不匹配或文件被篡改/损坏'); }
}

/** 读取并严格校验备份：只允许白名单文件、必须数据库与 manifest、逐文件大小及 SHA-256。 */
export function inspectBackup(archivePath, { passphrase = null, dataDir = null } = {}) {
  const st = fs.statSync(archivePath);
  if (!st.isFile() || st.size > 512 * 1024 * 1024) throw new Error('备份文件不存在或超过 512MB 限制');
  const raw = fs.readFileSync(archivePath);
  const keyDir = dataDir || path.dirname(path.dirname(path.resolve(archivePath)));
  const opened = openArchive(raw, { dataDir: keyDir, passphrase });
  const files = unpackTarGz(opened.gz);
  if (!files.has('manifest.json') || !files.has('jinshan.db')) throw new Error('备份缺少 manifest.json 或 jinshan.db');
  let manifest;
  try { manifest = JSON.parse(files.get('manifest.json').toString('utf8')); } catch { throw new Error('备份 manifest 不是有效 JSON'); }
  if (![1, BACKUP_SCHEMA].includes(manifest.schema) || manifest.archive !== 'fufu-backup' || !Array.isArray(manifest.entries)) throw new Error('不支持的备份格式或版本');
  if (manifest.schema >= 2 && (opened.encrypted !== true || manifest.encrypted !== true || manifest.encryption?.authenticated !== true)) throw new Error('拒绝：新版备份必须经过加密与完整性认证');
  if (opened.encrypted && manifest.encrypted !== true) throw new Error('备份加密元数据不一致');
  for (const name of files.keys()) if (!ALLOWED_FILES.includes(name) && name !== 'manifest.json') throw new Error(`备份包含不在白名单的条目：${name}`);
  const listed = new Set();
  for (const meta of manifest.entries) {
    if (!ALLOWED_FILES.includes(meta.name) || listed.has(meta.name) || !files.has(meta.name)) throw new Error(`备份清单条目无效：${meta.name}`);
    const data = files.get(meta.name);
    if (data.length !== meta.size || sha256(data) !== meta.sha256) throw new Error(`备份条目校验失败：${meta.name}`);
    listed.add(meta.name);
  }
  for (const name of ALLOWED_FILES) if (files.has(name) && !listed.has(name)) throw new Error(`备份缺少条目哈希：${name}`);
  return { manifest, files, encrypted: opened.encrypted, encryptionMode: opened.mode };
}

function stamp(d = new Date()) { const iso = d.toISOString(); return iso.slice(0, 10).replace(/[-:T]/g, '') + '-' + iso.slice(11, 19).replace(/[-:T]/g, '') + '-' + iso.slice(20, 23); }

/**
 * 在当前打开的 SQLite 连接上 VACUUM INTO 一致性副本，再生成 tar.gz。
 * db 省略时会直接打开 dataDir/jinshan.db（用于升级前快照/离线 CLI）；不会修改 schema 或数据。
 */
export function createBackup(dataDir, { db = null, kind = 'manual', fromVersion = null, toVersion = VERSION, label = '', passphrase = null } = {}) {
  const dir = path.resolve(dataDir); const dbFile = path.join(dir, 'jinshan.db');
  if (!fs.existsSync(dbFile)) throw new Error('数据目录中还没有 jinshan.db，无法创建备份。');
  const outDir = backupDir(dir); fs.mkdirSync(outDir, { recursive: true });
  const now = new Date(); const safeKind = ['manual', 'pre-migration', 'pre-restore'].includes(kind) ? kind : 'manual';
  let prefix = safeKind;
  if (safeKind === 'pre-migration') prefix += `-${String(fromVersion || 'legacy').replace(/[^0-9A-Za-z._-]/g, '')}-to-${String(toVersion).replace(/[^0-9A-Za-z._-]/g, '')}`;
  let filename = `${prefix}-${stamp(now)}${BACKUP_EXT}`; let finalPath = path.join(outDir, filename);
  const snapFile = path.join(outDir, `.snapshot-${process.pid}-${crypto.randomUUID()}.db`);
  let ownDb = null; const tmpOut = finalPath + '.tmp';
  try {
    const conn = db || (ownDb = new DatabaseSync(dbFile));
    conn.exec(`VACUUM INTO '${snapFile.replace(/'/g, "''").replace(/\\/g, '/')}'`);
    const files = new Map();
    const contents = new Map([['jinshan.db', fs.readFileSync(snapFile)]]);
    for (const name of ['config.json', 'model-services.json']) {
      const src = path.join(dir, name); if (fs.existsSync(src)) contents.set(name, fs.readFileSync(src));
    }
    const entries = [];
    for (const name of ['jinshan.db', 'config.json', 'model-services.json']) {
      if (!contents.has(name)) continue;
      const data = contents.get(name); files.set(name, data); entries.push({ name, size: data.length, sha256: sha256(data) });
    }
    const passMode = typeof passphrase === 'string' && passphrase.length > 0;
    const manifest = {
      schema: BACKUP_SCHEMA, archive: 'fufu-backup', app: 'fufu-local-ai', appVersion: VERSION, kind: safeKind,
      createdAt: now.toISOString(), sourceVersion: fromVersion, targetVersion: toVersion, label: String(label || '').slice(0, 120),
      encrypted: true, encryption: passMode
        ? { algorithm: 'AES-256-GCM', authenticated: true, kdf: 'scrypt(N=32768,r=8,p=1,SHA-256)', mode: 'passphrase', portable: true }
        : { algorithm: 'AES-256-GCM', authenticated: true, kdf: 'Windows DPAPI CurrentUser machine key', mode: 'machine', portable: process.platform !== 'win32' },
      warning: passMode ? '已用独立口令加密并认证完整归档；忘记口令无法恢复，请把口令与备份分开保存。' : '已用本机 DPAPI 保护的工作密钥加密并认证；只能在同一电脑同一 Windows 用户下自动解密，跨电脑迁移请另导出带口令的备份。',
      entries
    };
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
    const gz = packTarGz([...files.entries()], now.getTime());
    const sealed = sealArchive(gz, dir, passMode ? passphrase : null);
    fs.writeFileSync(tmpOut, sealed, { mode: 0o600 });
    if (fs.existsSync(finalPath)) { filename = `${prefix}-${stamp(now)}-${crypto.randomBytes(2).toString('hex')}${BACKUP_EXT}`; finalPath = path.join(outDir, filename); }
    fs.renameSync(tmpOut, finalPath);
    pruneAutomaticBackups(dir);
    return { name: filename, size: sealed.length, sha256: sha256(sealed), createdAt: now.toISOString(), manifest };
  } finally {
    try { if (ownDb) ownDb.close(); } catch { /* ignore */ }
    for (const f of [snapFile, tmpOut]) { try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ } }
  }
}

export function listBackups(dataDir) {
  const dir = backupDir(dataDir); if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((n) => /^[A-Za-z0-9._-]+\.tar\.gz$/.test(n)).map((name) => {
    const st = fs.statSync(path.join(dir, name));
    const kind = name.startsWith('pre-migration-') ? 'pre-migration' : name.startsWith('pre-restore-') ? 'pre-restore' : 'manual';
    let encrypted = false; let encryptionMode = 'legacy-or-unknown';
    try {
      const fd = fs.openSync(path.join(dir, name), 'r'); const head = Buffer.alloc(9); fs.readSync(fd, head, 0, 9, 0); fs.closeSync(fd);
      encrypted = isEncryptedBackupBytes(head.subarray(0, 8));
      if (encrypted) encryptionMode = head[8] === 1 ? 'machine' : head[8] === 2 ? 'passphrase' : 'unsupported';
      else if (head[0] === 0x1f && head[1] === 0x8b) encryptionMode = 'legacy-plaintext';
    } catch { /* ignore */ }
    return { name, size: st.size, modifiedAt: st.mtimeMs, kind, encrypted, encryptionMode };
  }).sort((a, b) => b.modifiedAt - a.modifiedAt);
}

/** 自动快照保留上限（默认 10，环境变量 FUFU_AUTO_BACKUP_KEEP=1..100）；只清理 pre-migration/pre-restore，手动备份永不自动删除。 */
export function pruneAutomaticBackups(dataDir, keep = Number(process.env.FUFU_AUTO_BACKUP_KEEP) || 10) {
  const limit = Math.max(1, Math.min(100, Math.floor(Number(keep) || 10)));
  const automatic = listBackups(dataDir).filter((b) => b.kind === 'pre-migration' || b.kind === 'pre-restore');
  const removed = [];
  for (const old of automatic.slice(limit)) { try { fs.unlinkSync(path.join(backupDir(dataDir), old.name)); removed.push(old.name); } catch { /* ignore */ } }
  return { keep: limit, removed };
}

export function resolveBackupFile(dataDir, name) {
  if (!/^[A-Za-z0-9._-]+\.tar\.gz$/.test(String(name || '')) || name.includes('..')) throw new Error('无效的备份文件名');
  const file = path.join(backupDir(dataDir), name);
  if (!fs.existsSync(file)) throw new Error('备份文件不存在');
  return file;
}

/**
 * 恢复后兼容性检查（只读、不修改账户）：TOTP 密钥用原电脑原 Windows 用户的 DPAPI 保护。
 * 跨电脑/跨 Windows 用户恢复后若无法解密，不得静默关闭 MFA；报告账户名，由新电脑本机管理员重置密码（清除 TOTP）后重绑。
 */
export function inspectRestoredCompatibility(dataDir) {
  const result = { totpAccountsNeedingReset: [] };
  const dbFile = path.join(path.resolve(dataDir), 'jinshan.db');
  if (!fs.existsSync(dbFile)) return result;
  let db = null;
  try {
    db = new DatabaseSync(dbFile, { readOnly: true });
    const cols = new Set(db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name));
    if (!cols.has('totp_enabled_at') || !cols.has('totp_secret_enc')) return result;
    const rows = db.prepare("SELECT username, totp_secret_enc FROM accounts WHERE totp_enabled_at IS NOT NULL AND disabled_at IS NULL ORDER BY created_at").all();
    for (const row of rows) {
      let usable = false;
      try { usable = unprotectSecret(row.totp_secret_enc) !== ''; } catch { usable = false; }
      if (!usable) result.totpAccountsNeedingReset.push(row.username);
    }
  } catch { /* 兼容性检查不阻断已完成的恢复；不返回密钥内容 */ }
  finally { try { if (db) db.close(); } catch { /* ignore */ } }
  return result;
}

/**
 * 离线恢复。必须先停止芙芙网关；会先校验归档，再把当前数据自动保存为 pre-restore 快照，最后替换数据库/配置。
 * 不恢复 admin-token.txt（保持当前管理密钥）；恢复后首次启动会按当前 VERSION 正常运行。
 */
export function restoreBackup(dataDir, archivePath, { confirm = false, passphrase = null } = {}) {
  if (confirm !== true) throw new Error('恢复会替换当前数据库，必须明确传入 confirm:true / --yes。');
  const dir = path.resolve(dataDir); fs.mkdirSync(dir, { recursive: true });
  const { manifest, files, encrypted, encryptionMode } = inspectBackup(archivePath, { passphrase, dataDir: dir });
  const targetDb = path.join(dir, 'jinshan.db');
  const lockFile = path.join(dir, 'gateway.lock');
  if (fs.existsSync(lockFile)) {
    try {
      const pid = Number(JSON.parse(fs.readFileSync(lockFile, 'utf8')).pid);
      if (Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); throw new Error('当前芙芙网关仍在运行；请先从托盘退出芙芙或停止网关后再恢复。'); } catch (e) { if (e?.code !== 'ESRCH') throw e; } }
    } catch (e) { if (String(e?.message || '').includes('仍在运行')) throw e; /* 损坏/过期锁忽略 */ }
  }
  // 拒绝在网关仍占用/事务活跃时热恢复；离线 CLI 要求先退出芙芙。
  if (fs.existsSync(targetDb)) {
    let probe = null;
    try {
      probe = new DatabaseSync(targetDb); probe.exec('PRAGMA busy_timeout = 150; BEGIN IMMEDIATE; ROLLBACK;');
    } catch { throw new Error('当前数据库仍在被其他进程使用；请先从托盘退出芙芙/停止网关后再恢复。'); }
    finally { try { if (probe) probe.close(); } catch { /* ignore */ } }
  }
  let safety = null;
  if (fs.existsSync(targetDb)) safety = createBackup(dir, { kind: 'pre-restore', fromVersion: manifest.appVersion || 'unknown' });
  const stage = fs.mkdtempSync(path.join(dir, '.restore-'));
  try {
    for (const [name, data] of files) { if (name !== 'manifest.json') fs.writeFileSync(path.join(stage, name), data, { mode: 0o600 }); }
    const restored = [];
    for (const side of ['-wal', '-shm']) { try { fs.rmSync(targetDb + side, { force: true }); } catch { /* ignore */ } }
    const names = ['jinshan.db', ...[...files.keys()].filter((n) => n === 'config.json' || n === 'model-services.json')];
    const applied = []; const tag = `.old-restoring-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;
    try {
      for (const name of names) {
        const stageFile = path.join(stage, name); const target = path.join(dir, name); const previous = target + tag;
        const hadPrevious = fs.existsSync(target);
        if (hadPrevious) fs.renameSync(target, previous);
        try { fs.renameSync(stageFile, target); }
        catch (err) { if (hadPrevious && fs.existsSync(previous) && !fs.existsSync(target)) fs.renameSync(previous, target); throw err; }
        applied.push({ target, previous, hadPrevious }); restored.push(name);
      }
      for (const a of applied) { if (a.hadPrevious) { try { fs.rmSync(a.previous, { force: true }); } catch { /* 下次清理 */ } } }
    } catch (err) {
      for (const a of applied.reverse()) { try { fs.rmSync(a.target, { force: true }); if (a.hadPrevious && fs.existsSync(a.previous)) fs.renameSync(a.previous, a.target); } catch { /* 安全快照仍保留 */ } }
      throw err;
    }
    return { ok: true, restored, sourceCreatedAt: manifest.createdAt, sourceVersion: manifest.appVersion, safetyBackup: safety?.name || null, encrypted, encryptionMode, compatibility: inspectRestoredCompatibility(dir) };
  } finally { try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* ignore */ } }
}

/**
 * 图形化恢复的托管执行器：先正常关闭已验签且停止接单的网关（释放 SQLite 与 gateway.lock），
 * 再走与离线 CLI 相同的 pre-restore → 原子替换/失败回滚路径；无论成败写脱敏恢复报告，由 Electron 重启网关。
 */
export async function performManagedRestore(gateway, dataDir, archivePath, { passphrase = null, report = {} } = {}) {
  const dir = path.resolve(dataDir);
  let result;
  try {
    await gateway.close();
    const restored = restoreBackup(dir, archivePath, { confirm: true, passphrase });
    result = { ok: true, at: new Date().toISOString(), backup: report.backup || path.basename(archivePath), sourceCreatedAt: restored.sourceCreatedAt, sourceVersion: restored.sourceVersion, restored: restored.restored, safetyBackup: restored.safetyBackup || null, encryptionMode: restored.encryptionMode || report.encryptionMode || 'unknown', compatibility: restored.compatibility || { totpAccountsNeedingReset: [] } };
  } catch (err) {
    result = { ok: false, at: new Date().toISOString(), backup: report.backup || path.basename(archivePath), error: String(err?.message || err).slice(0, 500), message: '恢复失败，已保留或回滚到原数据；请查看恢复报告与日志' };
  }
  const reportFile = path.join(dir, 'restore-result.json');
  try { fs.writeFileSync(reportFile + '.tmp', JSON.stringify(result, null, 2) + '\n', 'utf8'); fs.renameSync(reportFile + '.tmp', reportFile); } catch { /* Electron 仍可根据退出码重启 */ }
  return result;
}

/** 在网关创建最早期调用：数据已存在但版本标记不是当前版本时，先备份再加载配置/迁移数据库。 */
export function backupBeforeUpgradeIfNeeded(dataDir, version = VERSION, logger = console) {
  const dir = path.resolve(dataDir); const markerFile = path.join(dir, '.fufu-version.json');
  const hasData = fs.existsSync(path.join(dir, 'jinshan.db')) || fs.existsSync(path.join(dir, 'config.json'));
  if (!hasData) return null;
  let previous = null;
  try { previous = JSON.parse(fs.readFileSync(markerFile, 'utf8')); } catch { /* legacy/unmarked */ }
  if (previous?.version === version) return null;
  const fromVersion = previous?.version || 'unmarked';
  const result = createBackup(dir, { kind: 'pre-migration', fromVersion, toVersion: version });
  logger?.log?.(`[fufu] automatic pre-migration backup created: ${result.name}`);
  return result;
}

export function writeVersionMarker(dataDir, version = VERSION) {
  const dir = path.resolve(dataDir); fs.mkdirSync(dir, { recursive: true });
  const marker = path.join(dir, '.fufu-version.json'); const tmp = marker + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ version, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8'); fs.renameSync(tmp, marker);
}

export function defaultTempDir(prefix = 'fufu-restore-check-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
