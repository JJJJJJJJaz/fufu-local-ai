#!/usr/bin/env node
/** 将已签名、已校验的 Android APK 发布为电脑端 OTA 更新（写入 <dataDir>/mobile-updates）。 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishMobileUpdate, mobileUpdatePaths } from '../src/mobile-update.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.replace(/^--/, ''), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
try {
  const dataDir = path.resolve(args['data-dir'] || process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || path.join(ROOT, 'data'));
  const infoPath = path.resolve(args.info || path.join(ROOT, 'android', 'dist', 'android-build-info.json'));
  if (!fs.existsSync(infoPath)) throw new Error(`找不到构建信息 ${infoPath}；请先构建 APK 或传 --info=<android-build-info.json>。`);
  const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
  if (info.signed !== true) throw new Error('android-build-info.json 未标明已完成签名。');
  const apkPath = path.resolve(args.apk || path.join(path.dirname(infoPath), info.artifact || ''));
  if (!fs.existsSync(apkPath)) throw new Error(`找不到 APK ${apkPath}；请传 --apk=<路径>。`);
  let desktopVersion = args['desktop-version'] || info.desktopVersion || '';
  if (!desktopVersion) { try { desktopVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch { /* optional metadata */ } }
  const meta = {
    schema: 1, package: info.package, versionCode: Number(info.versionCode), versionName: info.versionName || info.version,
    apkSha256: info.sha256 || info.apkSha256, apkSize: info.bytes || info.apkSize, artifact: info.artifact,
    desktopVersion, notes: args.notes || info.notes || ''
  };
  const published = publishMobileUpdate(dataDir, { apkPath, meta, force: args.force === '1' });
  const paths = mobileUpdatePaths(dataDir);
  console.log(`已发布芙芙手机端 v${published.versionName}（versionCode ${published.versionCode}）`);
  console.log(`  APK：${published.artifact}  ${published.apkSize} bytes`);
  console.log(`  SHA-256：${published.apkSha256}`);
  console.log(`  电脑端更新仓库：${paths.dir}`);
  console.log('  手机下次打开/恢复使用时会检查 /api/mobile/update；下载后由 Android 系统安装器确认安装。');
} catch (err) {
  console.error('[publish-mobile-update] FAILED:', err?.message || err);
  process.exitCode = 1;
}
