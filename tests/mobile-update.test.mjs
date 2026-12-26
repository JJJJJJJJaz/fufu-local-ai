import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createGateway } from '../server.mjs';
import { publishMobileUpdate, readMobileUpdate, syncBundledMobileUpdate, mobileUpdatePaths, MOBILE_PACKAGE } from '../src/mobile-update.mjs';
import { VERSION } from '../src/config.mjs';

const TMP = path.join(os.tmpdir(), `fufu-mobile-update-test-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function fixture(dir, versionCode, versionName, fill) {
  fs.mkdirSync(dir, { recursive: true });
  const data = Buffer.alloc(4096 + versionCode * 13, fill);
  const apk = path.join(dir, `Fufu-Mobile-${versionName}.apk`);
  fs.writeFileSync(apk, data);
  return {
    apk,
    meta: { schema: 1, package: MOBILE_PACKAGE, versionCode, versionName, apkSha256: sha(data), apkSize: data.length, artifact: path.basename(apk), desktopVersion: '0.1.0', notes: `适配电脑端 ${versionName}`, signed: true }
  };
}

test('手机更新发布器：校验真实大小/SHA-256、拒绝降级与同版本不同包、幂等、原子替换与随桌面安装包自动发布', () => {
  const dir = path.join(TMP, 'publisher'); const dataDir = path.join(dir, 'data'); fs.mkdirSync(dataDir, { recursive: true });
  const v2 = fixture(path.join(dir, 'v2'), 2, '0.1.1', 0x21);
  const published2 = publishMobileUpdate(dataDir, v2);
  assert.equal(published2.versionCode, 2);
  assert.equal(published2.apkSha256, v2.meta.apkSha256);
  assert.ok(published2.publishedAt);
  assert.equal(readMobileUpdate(dataDir).versionName, '0.1.1');
  assert.deepEqual(fs.readFileSync(mobileUpdatePaths(dataDir).apk), fs.readFileSync(v2.apk));
  const again = publishMobileUpdate(dataDir, v2);
  assert.equal(again.publishedAt, published2.publishedAt, '相同版本/相同 APK 重发应幂等');

  const badHash = fixture(path.join(dir, 'bad'), 3, VERSION, 0x44);
  badHash.meta.apkSha256 = '0'.repeat(64);
  assert.throws(() => publishMobileUpdate(dataDir, badHash), /SHA-256 与构建信息不一致/);
  const badSize = fixture(path.join(dir, 'badsize'), 3, VERSION, 0x45); badSize.meta.apkSize += 1;
  assert.throws(() => publishMobileUpdate(dataDir, badSize), /APK 大小不符/);
  const downgrade = fixture(path.join(dir, 'old'), 1, '0.1.0', 0x31);
  assert.throws(() => publishMobileUpdate(dataDir, downgrade), /拒绝降级/);
  const sameCodeDifferent = fixture(path.join(dir, 'conflict'), 2, VERSION, 0x77);
  assert.throws(() => publishMobileUpdate(dataDir, sameCodeDifferent), /同 versionCode 的 APK 哈希不同/);
  assert.equal(readMobileUpdate(dataDir).apkSha256, v2.meta.apkSha256, '拒绝发布时现有版本不能被破坏');
  assert.throws(() => publishMobileUpdate(dataDir, { apkPath: v2.apk, meta: { ...v2.meta, signed: false } }), /拒绝发布未签名/);

  const v3 = fixture(path.join(dir, 'v3'), 3, VERSION, 0x55);
  const published3 = publishMobileUpdate(dataDir, v3);
  assert.equal(published3.versionCode, 3);
  assert.deepEqual(fs.readFileSync(mobileUpdatePaths(dataDir).apk), fs.readFileSync(v3.apk), '升级应替换旧 APK');
  assert.equal(readMobileUpdate(dataDir).versionCode, 3);

  // 桌面安装包自带更新 APK：只有比数据目录现有版本新才自动发布会话仓库。
  const bundled = path.join(dir, 'bundled'); fs.mkdirSync(bundled, { recursive: true });
  const v4 = fixture(path.join(dir, 'v4'), 4, '0.1.3', 0x66);
  fs.copyFileSync(v4.apk, path.join(bundled, v4.meta.artifact));
  fs.writeFileSync(path.join(bundled, 'release.json'), JSON.stringify({ ...v4.meta, publishedAt: new Date().toISOString() }), 'utf8');
  const synced = syncBundledMobileUpdate(dataDir, bundled, { log() {}, warn() {} });
  assert.equal(synced.versionCode, 4);
  assert.equal(readMobileUpdate(dataDir).versionName, '0.1.3');
  assert.equal(syncBundledMobileUpdate(dataDir, bundled, { log() {}, warn() {} }).versionCode, 4, '重复启动幂等');
});

test('网关公开手机更新接口：无需登录返回清单，下载字节/类型/大小/ETag 正确；未发布或清单损坏安全降级为无更新', async () => {
  const dir = path.join(TMP, 'http'); const dataDir = path.join(dir, 'data'); fs.mkdirSync(dataDir, { recursive: true });
  const gw = createGateway({ dataDir, machineId: 'mobile-ota-test', env: { JINSHAN_DISABLE_TAILSCALE: '1', QWEN_API_KEY: 'test-key' }, logger: { log() {}, warn() {}, error() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  try {
    let r = await fetch(base + '/api/mobile/update');
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, serverVersion: VERSION, update: null });
    assert.equal((await fetch(base + '/api/mobile/apk')).status, 404);
    const v2 = fixture(path.join(dir, 'v2'), 2, '0.1.1', 0x5a);
    const published = publishMobileUpdate(dataDir, v2);
    const manifestRes = await fetch(base + '/api/mobile/update', { headers: { Accept: 'application/json' } });
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers.get('cache-control'), 'no-store');
    const manifest = await manifestRes.json();
    assert.equal(manifest.ok, true); assert.equal(manifest.serverVersion, VERSION);
    assert.equal(manifest.update.package, 'ai.fufu.mobile'); assert.equal(manifest.update.versionCode, 2); assert.equal(manifest.update.versionName, '0.1.1');
    assert.equal(manifest.update.artifact, 'Fufu-Mobile-0.1.1.apk'); assert.equal(manifest.update.apkUrl, '/api/mobile/apk');
    assert.equal(manifest.update.apkSha256, published.apkSha256); assert.equal(manifest.update.desktopVersion, '0.1.0');
    assert.ok(manifest.update.publishedAt && manifest.update.notes.includes('适配电脑端'));
    assert.equal('apkFile' in manifest.update, false, '不得泄露服务器文件路径');

    const head = await fetch(base + '/api/mobile/apk', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.equal(head.headers.get('content-length'), String(v2.meta.apkSize));
    assert.equal(head.headers.get('etag'), `"${v2.meta.apkSha256}"`);
    assert.equal(head.headers.get('x-fufu-apk-sha256'), v2.meta.apkSha256);
    assert.match(head.headers.get('content-disposition'), /Fufu-Mobile-0\.1\.1\.apk/);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const dl = await fetch(base + '/api/mobile/apk');
    assert.equal(dl.status, 200);
    const bytes = Buffer.from(await dl.arrayBuffer());
    assert.equal(bytes.length, v2.meta.apkSize); assert.equal(sha(bytes), v2.meta.apkSha256);
    assert.deepEqual(bytes, fs.readFileSync(v2.apk));

    // 清单损坏或 APK 大小不符时不向客户端推荐坏包。
    fs.writeFileSync(mobileUpdatePaths(dataDir).meta, '{broken', 'utf8');
    r = await fetch(base + '/api/mobile/update'); assert.equal(r.status, 200); assert.equal((await r.json()).update, null);
    assert.equal((await fetch(base + '/api/mobile/apk')).status, 404);
  } finally { await gw.close(); }
});
