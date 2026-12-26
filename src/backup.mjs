/**
 * 芙芙本地备份/恢复：SQLite 一致性快照 + config（DPAPI 密文）+ 可选 model-services.json。
 * 单文件 tar.gz，不加密、不上传网络；只允许固定白名单条目，恢复前校验大小与 SHA-256。
 * DPAPI 密文只能在原 Windows 用户/电脑解密；迁移到新电脑后仍需重新填写模型 Key。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { VERSION } from './config.mjs';

export const BACKUP_SCHEMA = 1;
export const BACKUP_DIR = 'backups';
export const BACKUP_EXT = '.tar.gz';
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

/** 读取并严格校验备份：只允许白名单文件、必须数据库与 manifest、逐文件大小及 SHA-256。 */
export function inspectBackup(archivePath) {
  const st = fs.statSync(archivePath);
  if (!st.isFile() || st.size > 512 * 1024 * 1024) throw new Error('备份文件不存在或超过 512MB 限制');
  const files = unpackTarGz(fs.readFileSync(archivePath));
  if (!files.has('manifest.json') || !files.has('jinshan.db')) throw new Error('备份缺少 manifest.json 或 jinshan.db');
  let manifest;
  try { manifest = JSON.parse(files.get('manifest.json').toString('utf8')); } catch { throw new Error('备份 manifest 不是有效 JSON'); }
  if (manifest.schema !== BACKUP_SCHEMA || manifest.archive !== 'fufu-backup' || !Array.isArray(manifest.entries)) throw new Error('不支持的备份格式或版本');
  for (const name of files.keys()) if (!ALLOWED_FILES.includes(name) && name !== 'manifest.json') throw new Error(`备份包含不在白名单的条目：${name}`);
  const listed = new Set();
  for (const meta of manifest.entries) {
    if (!ALLOWED_FILES.includes(meta.name) || listed.has(meta.name) || !files.has(meta.name)) throw new Error(`备份清单条目无效：${meta.name}`);
    const data = files.get(meta.name);
    if (data.length !== meta.size || sha256(data) !== meta.sha256) throw new Error(`备份条目校验失败：${meta.name}`);
    listed.add(meta.name);
  }
  for (const name of ALLOWED_FILES) if (files.has(name) && !listed.has(name)) throw new Error(`备份缺少条目哈希：${name}`);
  return { manifest, files };
}

function stamp(d = new Date()) { const iso = d.toISOString(); return iso.slice(0, 10).replace(/[-:T]/g, '') + '-' + iso.slice(11, 19).replace(/[-:T]/g, '') + '-' + iso.slice(20, 23); }

/**
 * 在当前打开的 SQLite 连接上 VACUUM INTO 一致性副本，再生成 tar.gz。
 * db 省略时会直接打开 dataDir/jinshan.db（用于升级前快照/离线 CLI）；不会修改 schema 或数据。
 */
export function createBackup(dataDir, { db = null, kind = 'manual', fromVersion = null, toVersion = VERSION, label = '' } = {}) {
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
    const manifest = {
      schema: BACKUP_SCHEMA, archive: 'fufu-backup', app: 'fufu-local-ai', appVersion: VERSION, kind: safeKind,
      createdAt: now.toISOString(), sourceVersion: fromVersion, targetVersion: toVersion, label: String(label || '').slice(0, 120),
      encrypted: false, warning: '包含完整聊天数据库与 DPAPI 密文，请本地妥善保存；新电脑需重新输入模型 API Key。',
      entries
    };
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));
    const gz = packTarGz([...files.entries()], now.getTime());
    fs.writeFileSync(tmpOut, gz, { mode: 0o600 });
    if (fs.existsSync(finalPath)) { filename = `${prefix}-${stamp(now)}-${crypto.randomBytes(2).toString('hex')}${BACKUP_EXT}`; finalPath = path.join(outDir, filename); }
    fs.renameSync(tmpOut, finalPath);
    pruneAutomaticBackups(dir);
    return { name: filename, size: gz.length, sha256: sha256(gz), createdAt: now.toISOString(), manifest };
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
    return { name, size: st.size, modifiedAt: st.mtimeMs, kind };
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
 * 离线恢复。必须先停止芙芙网关；会先校验归档，再把当前数据自动保存为 pre-restore 快照，最后替换数据库/配置。
 * 不恢复 admin-token.txt（保持当前管理密钥）；恢复后首次启动会按当前 VERSION 正常运行。
 */
export function restoreBackup(dataDir, archivePath, { confirm = false } = {}) {
  if (confirm !== true) throw new Error('恢复会替换当前数据库，必须明确传入 confirm:true / --yes。');
  const dir = path.resolve(dataDir); fs.mkdirSync(dir, { recursive: true });
  const { manifest, files } = inspectBackup(archivePath);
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
    return { ok: true, restored, sourceCreatedAt: manifest.createdAt, sourceVersion: manifest.appVersion, safetyBackup: safety?.name || null };
  } finally { try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* ignore */ } }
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
