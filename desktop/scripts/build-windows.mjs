#!/usr/bin/env node
/**
 * 芙芙启动器 Windows 构建脚本（无 electron-builder 依赖）
 * 1) 使用 electron dist 或本机 Electron 缓存 zip 生成便携目录 Fufu-win32-x64
 * 2) 用 Windows 内置 csc.exe 编译安装向导与卸载器
 * 3) 生成单文件安装包 Fufu-Setup-<version>.exe（安装器桩 + 内嵌压缩负载）
 *
 * 用法：node desktop/scripts/build-windows.mjs [--out=<目录>] [--electron-zip=<zip>]
 * 默认输出：desktop/dist/win32-x64（已 gitignore；发布产物请输出到个人实例目录）
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, '..');
const REPO = path.resolve(DESKTOP, '..');
const VERSION = '0.12.10';
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.replace(/^--/, ''), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const OUT = path.resolve(args.out || path.join(DESKTOP, 'dist', 'win32-x64'));
const STAGE = path.join(OUT, `Fufu-${VERSION}-win32-x64`);
const appDir = path.join(STAGE, 'resources', 'app');
const log = (...a) => console.log('[build]', ...a);

function run(bin, argv, opts = {}) {
  log('run', path.basename(bin), argv.slice(0, 3).join(' '));
  const r = spawnSync(bin, argv, { stdio: 'inherit', windowsHide: true, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${path.basename(bin)} exited ${r.status}`);
}

function findElectronZip() {
  if (args['electron-zip'] && fs.existsSync(args['electron-zip'])) return path.resolve(args['electron-zip']);
  const cache = path.join(process.env.LOCALAPPDATA || '', 'electron', 'Cache');
  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p, depth + 1);
      else if (/^electron-v\d+\.\d+\.\d+-win32-x64\.zip$/i.test(ent.name)) found.push(p);
    }
  };
  walk(cache);
  return found.find((p) => p.includes('34.5.8')) || found.sort().at(-1) || '';
}

function copy(src, dst) { fs.cpSync(src, dst, { recursive: true, force: true }); }
function need(file, hint) { if (!fs.existsSync(file)) throw new Error(`找不到 ${file}。${hint || ''}`); }

async function main() {
  if (fs.existsSync(STAGE)) fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  log('staging', STAGE);

  const installedElectronDist = path.join(DESKTOP, 'node_modules', 'electron', 'dist');
  if (fs.existsSync(path.join(installedElectronDist, 'electron.exe'))) {
    log('copy electron from node_modules/electron/dist');
    copy(installedElectronDist, STAGE);
  } else {
    const zip = findElectronZip();
    if (!zip) throw new Error('未找到 Electron 运行时。请先在 desktop/ 执行 npm install，或传 --electron-zip=<electron-v34.5.8-win32-x64.zip>。');
    log('extract electron zip', zip);
    run('tar.exe', ['-xf', zip, '-C', STAGE]);
  }
  need(path.join(STAGE, 'electron.exe'), 'Electron 运行时解压不完整');
  fs.renameSync(path.join(STAGE, 'electron.exe'), path.join(STAGE, 'Fufu.exe'));
  const defaultAsar = path.join(STAGE, 'resources', 'default_app.asar');
  try { if (fs.existsSync(defaultAsar)) fs.rmSync(defaultAsar); } catch { /* 可忽略 */ }

  // 桌面壳
  fs.mkdirSync(appDir, { recursive: true });
  fs.copyFileSync(path.join(DESKTOP, 'main.cjs'), path.join(appDir, 'main.cjs'));
  fs.copyFileSync(path.join(DESKTOP, 'update-lib.cjs'), path.join(appDir, 'update-lib.cjs'));
  fs.copyFileSync(path.join(DESKTOP, 'update-runner.cjs'), path.join(appDir, 'update-runner.cjs'));
  fs.copyFileSync(path.join(DESKTOP, 'splash.html'), path.join(appDir, 'splash.html'));
  const dPkg = JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));
  delete dPkg.devDependencies; delete dPkg.scripts;
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify(dPkg, null, 2) + '\n', 'utf8');
  // 随包网关：包含根 package-lock 固定的生产依赖闭包（proper-lockfile 跨平台单实例租约及其传递依赖）。
  fs.copyFileSync(path.join(REPO, 'server.mjs'), path.join(appDir, 'server.mjs'));
  copy(path.join(REPO, 'src'), path.join(appDir, 'src'));
  copy(path.join(REPO, 'public'), path.join(appDir, 'public'));
  for (const dep of ['proper-lockfile', 'graceful-fs', 'retry', 'signal-exit']) {
    const from = path.join(REPO, 'node_modules', dep);
    if (!fs.existsSync(from)) throw new Error(`缺少生产运行时依赖 ${dep}，请先在仓库执行 npm ci --omit=dev`);
    copy(from, path.join(appDir, 'node_modules', dep));
  }
  const docFiles = ['LICENSE', 'README.md', 'PROJECT.md', 'COMMERCIAL-LICENSE.md', 'CLA.md', 'CONTRIBUTING.md', 'SECURITY.md', 'SECURITY_REVIEW_GUIDE.md', 'docs/THREAT_MODEL.md', 'docs/SUPPORT_MATRIX.md', 'docs/AUTO_UPDATE_THREAT_MODEL.md'];
  for (const dest of [appDir, STAGE]) for (const f of docFiles) {
    const src = path.join(REPO, f);
    if (!fs.existsSync(src)) continue;
    const target = path.join(dest, f);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(src, target);
  }
  fs.copyFileSync(path.join(DESKTOP, 'assets', 'fufu.ico'), path.join(STAGE, 'fufu.ico'));
  // 随包提供现代 Node.js：Electron 自带运行时不一定包含网关需要的 node:sqlite。
  const nodeDir = path.join(STAGE, 'resources', 'node');
  fs.mkdirSync(nodeDir, { recursive: true });
  fs.copyFileSync(process.execPath, path.join(nodeDir, 'node.exe'));
  const nodeLicense = path.join(path.dirname(process.execPath), 'LICENSE');
  if (fs.existsSync(nodeLicense)) fs.copyFileSync(nodeLicense, path.join(nodeDir, 'LICENSE'));
  log('bundled node runtime', process.version, fs.statSync(process.execPath).size, 'bytes');
  // 可选：将与之配套、已签名的 Android APK 一起打入桌面应用；网关启动时会自动发布到手机 OTA 仓库。
  if (args['mobile-apk']) {
    const apkPath = path.resolve(args['mobile-apk']);
    const infoPath = path.resolve(args['mobile-info'] || path.join(path.dirname(apkPath), 'android-build-info.json'));
    need(apkPath, '找不到 --mobile-apk 指定的 APK。'); need(infoPath, '找不到 APK 对应的 android-build-info.json。');
    const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
    const apkBytes = fs.readFileSync(apkPath);
    const apkSha = crypto.createHash('sha256').update(apkBytes).digest('hex');
    if (info.package !== 'ai.fufu.mobile' || info.signed !== true) throw new Error('配套 APK 构建信息必须为已签名的 ai.fufu.mobile。');
    if (apkSha !== info.sha256 || apkBytes.length !== Number(info.bytes)) throw new Error('配套 APK 与构建信息大小/SHA-256 不一致，拒绝打包。');
    const artifact = String(info.artifact || `Fufu-Mobile-${info.version}.apk`);
    if (!/^[A-Za-z0-9._-]+\.apk$/.test(artifact) || artifact.includes('..')) throw new Error('APK artifact 文件名无效。');
    const mobileDir = path.join(appDir, 'mobile');
    fs.mkdirSync(mobileDir, { recursive: true });
    fs.copyFileSync(apkPath, path.join(mobileDir, artifact));
    const release = {
      schema: 1, package: info.package, versionCode: Number(info.versionCode), versionName: String(info.version || info.versionName),
      apkSha256: apkSha, apkSize: apkBytes.length, artifact, desktopVersion: VERSION,
      notes: String(args['mobile-notes'] || info.notes || '').slice(0, 4000), publishedAt: new Date().toISOString()
    };
    fs.writeFileSync(path.join(mobileDir, 'release.json'), JSON.stringify(release, null, 2) + '\n', 'utf8');
    log('bundled compatible Android APK', artifact, apkBytes.length, 'bytes sha256=' + apkSha);
  }
  log('bundled gateway code + desktop shell');

  // C# 工具链（Windows 内置 .NET Framework 4 csc）
  const fw = path.join(process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const csc = path.join(fw, 'csc.exe');
  need(csc, '需要 Windows .NET Framework 4.x 编译器。');
  const ref = (name) => `/r:${path.join(fw, name)}`;
  const ico = path.join(DESKTOP, 'assets', 'fufu.ico');

  log('compile uninstaller');
  run(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', '/platform:anycpu', `/win32icon:${ico}`, `/out:${path.join(STAGE, 'FufuUninstall.exe')}`,
    ref('System.dll'), ref('System.Core.dll'), ref('System.Windows.Forms.dll'), ref('System.Drawing.dll'), ref('Microsoft.CSharp.dll'),
    path.join(DESKTOP, 'installer', 'FufuUninstall.cs')]);

  const payloadZip = path.join(OUT, `payload-${VERSION}.zip`);
  try { if (fs.existsSync(payloadZip)) fs.rmSync(payloadZip); } catch { /* ignore */ }
  log('compress payload');
  const ps = `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory('${STAGE.replace(/'/g, "''")}','${payloadZip.replace(/'/g, "''")}',[System.IO.Compression.CompressionLevel]::Optimal,$false)`;
  run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', ps]);
  const payloadSize = fs.statSync(payloadZip).size;
  log('payload bytes', payloadSize);

  log('compile setup stub');
  const stub = path.join(OUT, `setup-stub-${VERSION}.exe`);
  run(csc, ['/nologo', '/target:winexe', '/optimize+', '/codepage:65001', '/platform:anycpu', `/win32icon:${ico}`, `/out:${stub}`,
    ref('System.dll'), ref('System.Core.dll'), ref('System.Windows.Forms.dll'), ref('System.Drawing.dll'), ref('System.IO.Compression.dll'), ref('System.IO.Compression.FileSystem.dll'), ref('Microsoft.CSharp.dll'),
    path.join(DESKTOP, 'installer', 'FufuSetup.cs')]);

  const setup = path.join(OUT, `Fufu-Setup-${VERSION}.exe`);
  fs.copyFileSync(stub, setup);
  const chunk = 8 * 1024 * 1024;
  const fdIn = fs.openSync(payloadZip, 'r');
  try {
    const buf = Buffer.allocUnsafe(chunk);
    let pos = 0;
    while (pos < payloadSize) {
      const n = fs.readSync(fdIn, buf, 0, Math.min(chunk, payloadSize - pos), pos);
      if (!n) break;
      fs.appendFileSync(setup, buf.subarray(0, n));
      pos += n;
    }
  } finally { fs.closeSync(fdIn); }
  const lenBytes = Buffer.alloc(8); lenBytes.writeBigInt64LE(BigInt(payloadSize));
  fs.appendFileSync(setup, lenBytes);
  log('setup built', setup, fs.statSync(setup).size, 'bytes');
  try { fs.rmSync(stub); fs.rmSync(payloadZip); } catch { /* ignore */ }
  log('portable dir', STAGE);
  log('DONE');
}

main().catch((err) => { console.error('[build] FAILED:', err?.message || err); process.exitCode = 1; });
