#!/usr/bin/env node
/**
 * 芙芙 Android APK 构建脚本（原生 WebView 壳，无 Gradle/Maven 依赖）
 *
 * 依赖：JDK 11+（含 javac/jar/keytool）、Android SDK build-tools 36.0.0 与 platforms/android-36。
 * 用法示例：
 *   node android/scripts/build-android.mjs --sdk=D:\APP\AndroidSdk --out=android/dist \
 *     --default-url=https://your-host.ts.net \
 *     --keystore=C:\path\fufu-release.p12 --ks-pass-file=C:\path\pass.txt
 *
 * 通用公开版不要传个人地址；个人构建在发布目录生成带默认地址的 APK，但不改本源码。
 * 签名私钥/口令绝不能提交到仓库。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ANDROID = path.resolve(HERE, '..');
const REPO = path.resolve(ANDROID, '..');
const VERSION = '0.3.5';
const VERSION_CODE = '9';
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.replace(/^--/, ''), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
const SDK = path.resolve(args.sdk || process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME || '');
const BT = path.join(SDK, 'build-tools', args['build-tools'] || '36.0.0');
const PLATFORM = path.join(SDK, 'platforms', args.platform || 'android-36');
const OUT = path.resolve(args.out || path.join(ANDROID, 'dist'));
const WORK = path.join(os.tmpdir(), 'fufu-android-build');
const log = (...a) => console.log('[android]', ...a);

function need(file, hint) { if (!fs.existsSync(file)) throw new Error(`找不到 ${file}。${hint || ''}`); }
function run(bin, argv, opts = {}) {
  log('run', path.basename(bin), argv.slice(0, 5).join(' '));
  const r = spawnSync(bin, argv, { stdio: 'inherit', windowsHide: true, ...opts });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${path.basename(bin)} exited ${r.status}`);
}
function xmlEscape(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function walk(dir, ext, out = []) { for (const ent of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, ent.name); if (ent.isDirectory()) walk(p, ext, out); else if (p.endsWith(ext)) out.push(p); } return out; }

function main() {
  const androidJar = path.join(PLATFORM, 'android.jar');
  const d8Jar = path.join(BT, 'lib', 'd8.jar');
  const apksignerJar = path.join(BT, 'lib', 'apksigner.jar');
  need(androidJar, '请安装 Android SDK Platform 36，或传 --sdk=<SDK目录>。');
  need(d8Jar, '请安装 Android SDK Build-Tools 36.0.0。');
  need(path.join(BT, 'aapt2.exe'));
  need(path.join(BT, 'zipalign.exe'));
  need(apksignerJar);
  if (!args.keystore) throw new Error('需要 --keystore=<私钥库路径> 和 --ks-pass-file=<口令文件>；请勿把私钥提交到仓库。');
  const keystore = path.resolve(args.keystore);
  const passFile = path.resolve(args['ks-pass-file'] || '');
  need(keystore);
  need(passFile);
  const password = fs.readFileSync(passFile, 'utf8').trim();
  if (!password) throw new Error('签名口令文件为空。');
  const alias = args['ks-alias'] || 'fufu';
  const defaultUrl = String(args['default-url'] || '').trim();
  if (defaultUrl && !/^https?:\/\//i.test(defaultUrl)) throw new Error('--default-url 需要 http:// 或 https:// 地址。');

  if (fs.existsSync(WORK)) fs.rmSync(WORK, { recursive: true, force: true });
  const src = path.join(WORK, 'src', 'main');
  fs.mkdirSync(path.dirname(src), { recursive: true });
  fs.cpSync(path.join(ANDROID, 'app', 'src', 'main'), src, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  log('work', WORK, 'output', OUT);
  if (defaultUrl) {
    const cfg = path.join(src, 'res', 'values', 'config.xml');
    let xml = fs.readFileSync(cfg, 'utf8');
    xml = xml.replace(/<string name="default_server_url"[^>]*>[\s\S]*?<\/string>/, `<string name="default_server_url" translatable="false">${xmlEscape(defaultUrl)}</string>`);
    fs.writeFileSync(cfg, xml, 'utf8');
    log('injected default server for this build only (not written to source)');
  }
  if (args['app-name']) {
    const strings = path.join(src, 'res', 'values', 'strings.xml');
    fs.writeFileSync(strings, fs.readFileSync(strings, 'utf8').replace(/<string name="app_name">.*?<\/string>/, `<string name="app_name">${xmlEscape(args['app-name'])}</string>`), 'utf8');
  }

  const gen = path.join(WORK, 'gen');
  const classes = path.join(WORK, 'classes');
  const dex = path.join(WORK, 'dex');
  fs.mkdirSync(gen, { recursive: true }); fs.mkdirSync(classes, { recursive: true }); fs.mkdirSync(dex, { recursive: true });
  const compiled = path.join(WORK, 'compiled-res.zip');
  const unsigned = path.join(WORK, 'unsigned.apk');
  const aligned = path.join(WORK, 'aligned.apk');
  const finalApk = path.join(OUT, args['artifact-name'] || `Fufu-Mobile-${VERSION}.apk`);

  log('aapt2 compile resources');
  run(path.join(BT, 'aapt2.exe'), ['compile', '--dir', path.join(src, 'res'), '-o', compiled]);
  log('aapt2 link base APK + R.java');
  run(path.join(BT, 'aapt2.exe'), ['link', '-o', unsigned, '-I', androidJar, '--manifest', path.join(src, 'AndroidManifest.xml'), '-R', compiled, '--java', gen, '--min-sdk-version', '26', '--target-sdk-version', '34', '--version-code', VERSION_CODE, '--version-name', VERSION, '--auto-add-overlay']);

  const javaFiles = [...walk(path.join(src, 'java'), '.java'), ...walk(gen, '.java')];
  log('javac', javaFiles.length, 'source files');
  const zxingJar = path.join(ANDROID, 'vendor', 'zxing-core-3.5.3.jar'); need(zxingJar, '缺少内置扫码解码库');
  run('javac', ['-encoding', 'UTF-8', '-source', '11', '-target', '11', '-Xlint:-options', '-classpath', androidJar + path.delimiter + zxingJar, '-d', classes, ...javaFiles]);
  log('d8 dex');
  const classFiles = walk(classes, '.class');
  if (!classFiles.length) throw new Error('javac 没有生成 class 文件。');
  run('java', ['-cp', d8Jar, 'com.android.tools.r8.D8', '--release', '--min-api', '26', '--lib', androidJar, '--output', dex, ...classFiles, zxingJar]);
  need(path.join(dex, 'classes.dex'));
  log('insert classes.dex into APK');
  run('jar', ['--update', '--file', unsigned, '-C', dex, 'classes.dex']);
  log('zipalign');
  run(path.join(BT, 'zipalign.exe'), ['-p', '-f', '4', unsigned, aligned]);
  log('apksigner sign (v2 + v3)');
  const signedEnv = { ...process.env, FUFU_ANDROID_KS_PASS: password };
  run('java', ['-jar', apksignerJar, 'sign', '--ks', keystore, '--ks-type', args['ks-type'] || 'PKCS12', '--ks-key-alias', alias, '--ks-pass', 'env:FUFU_ANDROID_KS_PASS', '--key-pass', 'env:FUFU_ANDROID_KS_PASS', '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--min-sdk-version', '26', '--out', finalApk, aligned], { env: signedEnv });

  log('verify signature + badging');
  run('java', ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', finalApk]);
  const badging = spawnSync(path.join(BT, 'aapt2.exe'), ['dump', 'badging', finalApk], { encoding: 'utf8', windowsHide: true });
  if (badging.status !== 0) throw new Error('aapt2 dump badging failed: ' + (badging.stderr || ''));
  const summaryLines = badging.stdout.split(/\r?\n/).filter((l) => /^package:|^sdkVersion:|^targetSdkVersion:|^application-label:|^application-icon-|^launchable-activity:|^uses-permission:/.test(l));
  console.log(summaryLines.join('\n'));
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(finalApk)).digest('hex');
  const info = { product: '芙芙 Android 手机端', version: VERSION, versionCode: Number(VERSION_CODE), package: 'ai.fufu.mobile', artifact: path.basename(finalApk), bytes: fs.statSync(finalApk).size, sha256, minSdk: 26, targetSdk: 34, signed: true, defaultServerConfigured: !!defaultUrl, buildDate: new Date().toISOString() };
  fs.writeFileSync(path.join(OUT, 'android-build-info.json'), JSON.stringify(info, null, 2) + '\n', 'utf8');
  log('APK', finalApk, info.bytes, 'bytes sha256=' + sha256);
  log('DONE');
  if (!args['keep-work']) fs.rmSync(WORK, { recursive: true, force: true });
}

try { main(); } catch (err) { console.error('[android] FAILED:', err && err.message ? err.message : err); process.exitCode = 1; }
