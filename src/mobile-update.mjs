/** 手机 APK 版本清单与电脑端更新仓库（仅数据目录中的固定文件，安全可验证）。 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const MOBILE_PACKAGE = 'ai.fufu.mobile';
export const MOBILE_UPDATE_DIR = 'mobile-updates';
const APK_NAME = 'fufu-mobile.apk';
const META_NAME = 'latest.json';

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function normalize(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('更新清单不是对象。');
  const versionCode = Number(raw.versionCode);
  if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error('versionCode 必须是正整数。');
  const versionName = String(raw.versionName ?? raw.version ?? '').trim();
  if (!/^[0-9A-Za-z._-]{1,40}$/.test(versionName)) throw new Error('versionName 格式无效。');
  const pkg = String(raw.package || '');
  if (pkg !== MOBILE_PACKAGE) throw new Error(`仅支持发布 ${MOBILE_PACKAGE}。`);
  if (raw.signed === false) throw new Error('拒绝发布未签名的 APK。');
  const apkSha256 = String(raw.apkSha256 ?? raw.sha256 ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(apkSha256)) throw new Error('APK SHA-256 格式无效。');
  const apkSize = Number(raw.apkSize ?? raw.bytes);
  if (!Number.isInteger(apkSize) || apkSize < 1024) throw new Error('APK 大小无效。');
  const artifact = String(raw.artifact || `Fufu-Mobile-${versionName}.apk`).trim();
  if (!/^[A-Za-z0-9._-]{1,100}\.apk$/.test(artifact) || artifact.includes('..')) throw new Error('APK 文件名无效。');
  const notes = String(raw.notes || '').trim().slice(0, 4000);
  const desktopVersion = String(raw.desktopVersion || '').trim().slice(0, 40);
  return { schema: 1, package: pkg, versionCode, versionName, apkSha256, apkSize, artifact, desktopVersion, notes };
}

export function mobileUpdatePaths(dataDir) {
  const dir = path.join(path.resolve(dataDir), MOBILE_UPDATE_DIR);
  return { dir, apk: path.join(dir, APK_NAME), meta: path.join(dir, META_NAME) };
}

/** 读取当前已发布版本；不存在/损坏/大小不一致一律视为未发布（不抛异常）。 */
export function readMobileUpdate(dataDir) {
  const p = mobileUpdatePaths(dataDir);
  try {
    const raw = JSON.parse(fs.readFileSync(p.meta, 'utf8'));
    const meta = normalize(raw);
    const st = fs.statSync(p.apk);
    if (!st.isFile() || st.size !== meta.apkSize) return null;
    return { ...meta, publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null };
  } catch { return null; }
}

/** 校验真实 APK 的字节数与 SHA-256 后，原子发布到 <dataDir>/mobile-updates。 */
export function publishMobileUpdate(dataDir, { apkPath, apk, meta: rawMeta, force = false }) {
  const source = path.resolve(apkPath || apk || '');
  const st = fs.statSync(source);
  if (!st.isFile()) throw new Error('APK 路径不是文件。');
  const meta = normalize(rawMeta);
  if (st.size !== meta.apkSize) throw new Error(`APK 大小不符：实测 ${st.size}，清单 ${meta.apkSize}。`);
  const actualSha = sha256File(source);
  if (actualSha !== meta.apkSha256) throw new Error('APK SHA-256 与构建信息不一致，拒绝发布。');
  const existing = readMobileUpdate(dataDir);
  if (existing && !force) {
    if (meta.versionCode < existing.versionCode) throw new Error(`拒绝降级：已发布 versionCode=${existing.versionCode}，新包=${meta.versionCode}。`);
    if (meta.versionCode === existing.versionCode && meta.apkSha256 !== existing.apkSha256) throw new Error('同 versionCode 的 APK 哈希不同；请递增版本号，或在确认后使用 --force。');
  }
  const paths = mobileUpdatePaths(dataDir);
  fs.mkdirSync(paths.dir, { recursive: true });
  const tag = `${process.pid}-${Date.now()}`;
  const tmpApk = path.join(paths.dir, `.apk-${tag}.new`);
  const tmpMeta = path.join(paths.dir, `.meta-${tag}.new`);
  const publishedAt = existing && existing.versionCode === meta.versionCode && existing.apkSha256 === meta.apkSha256 && existing.publishedAt ? existing.publishedAt : new Date().toISOString();
  try {
    fs.copyFileSync(source, tmpApk);
    if (sha256File(tmpApk) !== actualSha) throw new Error('复制后的 APK 校验失败。');
    fs.writeFileSync(tmpMeta, JSON.stringify({ ...meta, publishedAt }, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpApk, paths.apk);
    fs.renameSync(tmpMeta, paths.meta);
  } finally {
    for (const f of [tmpApk, tmpMeta]) { try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ } }
  }
  return readMobileUpdate(dataDir);
}

/** 桌面安装包自带配套 APK：仅在它比数据目录现有版本更新时发布。 */
export function syncBundledMobileUpdate(dataDir, bundledDir, logger = console) {
  try {
    const metaFile = path.join(bundledDir, 'release.json');
    if (!fs.existsSync(metaFile)) return null;
    const raw = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    const apkPath = path.join(bundledDir, path.basename(String(raw.artifact || '')));
    if (!fs.existsSync(apkPath)) return null;
    const existing = readMobileUpdate(dataDir);
    if (existing && existing.versionCode >= Number(raw.versionCode)) return existing;
    const published = publishMobileUpdate(dataDir, { apkPath, meta: raw });
    logger?.log?.(`[fufu] bundled mobile update v${published.versionName} (${published.versionCode}) is now available to Android clients`);
    return published;
  } catch (err) {
    logger?.warn?.('[fufu] bundled mobile update ignored:', err?.message || err);
    return null;
  }
}
