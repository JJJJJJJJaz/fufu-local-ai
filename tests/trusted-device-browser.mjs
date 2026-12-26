/** 真实 Chrome 模拟原生桥：管理员启动无需密码，用 ECDSA P-256 对服务器随机挑战签名自动登录；撤销后不循环、不保留旧令牌，提示重新配对。 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { createGateway } from '../server.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';

const TMP = path.join(os.tmpdir(), `fufu-trusted-browser-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
let gw, chrome;
try {
  gw = createGateway({ dataDir: path.join(TMP, 'data'), env: { JINSHAN_DISABLE_TAILSCALE: '1' }, adminTrustedOnly: true, logger: { log() {}, warn() {}, error() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`; const json = { 'Content-Type': 'application/json' }; const admin = { 'X-Admin-Token': gw.adminToken, ...json };
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = publicKey.export({ type: 'spki', format: 'der' }).toString('base64'); const privateJwk = privateKey.export({ format: 'jwk' });
  const pairing = await fetch(base + '/api/admin/admin-devices/pairing-codes', { method: 'POST', headers: admin, body: JSON.stringify({ ttlMinutes: 5 }) }).then((r) => r.json());
  const paired = await fetch(base + '/api/auth/admin-device/pair', { method: 'POST', headers: json, body: JSON.stringify({ code: pairing.code, name: '浏览器模拟管理员手机', publicKeySpki: spki }) }).then((r) => r.json());
  assert.ok(paired.credentialId.startsWith('cred_'));
  chrome = await launchChrome({ userDataDir: path.join(TMP, 'profile'), width: 390, height: 844, mobile: true, dpr: 2, colorScheme: 'light' });
  const session = chrome.session; const ph = makeHelpers(session); const ev = ph.evaluate;
  const bridge = `(() => {
    const jwk = ${JSON.stringify(privateJwk)}; const cred = ${JSON.stringify(paired.credentialId)};
    function b64Bytes(s) { const bin = atob(s); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
    function rawToDer(raw) {
      const encInt = (bytes) => { let i = 0; while (i < bytes.length - 1 && bytes[i] === 0) i++; let b = Array.from(bytes.slice(i)); if (b[0] & 0x80) b.unshift(0); return [0x02, b.length, ...b]; };
      const r = encInt(raw.slice(0, 32)), s = encInt(raw.slice(32)); return new Uint8Array([0x30, r.length + s.length, ...r, ...s]);
    }
    window.FufuNative = {
      getCredentialId() { return cred; },
      getAppVersion() { return '0.3.2（6）'; },
      checkForUpdatesNow() { window.__nativeUpdateChecks = (window.__nativeUpdateChecks || 0) + 1; },
      openServerSettings() { window.__nativeServerOpens = (window.__nativeServerOpens || 0) + 1; },
      reloadFromServer() { window.__nativeReloads = (window.__nativeReloads || 0) + 1; },
      openAdminPairingDialog() { window.__nativeBindOpens = (window.__nativeBindOpens || 0) + 1; },
      async signBase64(payloadBase64) { const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']); const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, b64Bytes(payloadBase64))); const der = rawToDer(sig); let bin = ''; for (const b of der) bin += String.fromCharCode(b); return btoa(bin); }
    };
  })();`;
  await session.send('Page.addScriptToEvaluateOnNewDocument', { source: bridge });
  await ph.navigate(base + '/');
  await ph.waitFor(`!!document.getElementById('firstRunNotice')`, { timeout: 12000, label: 'notice' }); await ev(`document.querySelector('.first-run-accept').click()`);
  await ph.waitFor(`!document.getElementById('appShell').hidden && document.getElementById('authView').hidden && document.getElementById('statusText').textContent === '模型就绪'`, { timeout: 15000, label: 'native trusted auto login enters app without password' });
  const logged = await ev(`({ token: (localStorage.getItem('jinshan.token.v1') || '').length, username: JSON.parse(localStorage.getItem('jinshan.account.v1')).username, role: JSON.parse(localStorage.getItem('jinshan.account.v1')).role, device: document.getElementById('drawerDevice')?.textContent || '', persistedCred: !!(window.__dummy) })`);
  assert.ok(logged.token > 30); assert.equal(logged.role, 'admin');
  // 手机设置页：显示原生壳版本；点击检查更新调用原生桥（由原生层请求更新清单并弹结果）。
  await ev(`document.getElementById('statusPill').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden`, { timeout: 5000, label: 'settings sheet opens' });
  assert.match(await ev(`document.getElementById('nativeAppVersion').textContent`), /0\.3\.2.*6/);
  await ev(`document.getElementById('checkUpdateBtn').click()`);
  await ph.waitFor(`window.__nativeUpdateChecks === 1`, { timeout: 3000, label: 'settings button invokes native update checker' });
  assert.match(await ev(`document.getElementById('updateCheckHint').textContent`), /正在检查|检查完成/);
  console.log('  ✓ 手机设置显示原生壳版本，点击「检查更新」调用原生手动检查桥并给出反馈');
  // 原顶部原生工具栏已移除后：服务器/刷新/管理员绑定/关于都从设置按需打开，抽屉不再单独有关于按钮。
  assert.equal(await ev(`document.getElementById('aboutBtn').closest('#settingsSheet') !== null`), true, '关于芙芙位于设置内');
  assert.equal(await ev(`!document.getElementById('nativeConnectionGroup').hidden && !document.getElementById('nativeAdminTools').hidden`), true, '原生管理员设置显示连接与可信手机入口');
  await ev(`document.getElementById('changeServerBtn').click()`);
  await ev(`document.getElementById('reloadConnectionBtn').click()`);
  await ev(`document.getElementById('bindAdminPhoneBtn').click()`);
  assert.deepEqual(await ev(`({server:window.__nativeServerOpens,reload:window.__nativeReloads,bind:window.__nativeBindOpens})`), { server: 1, reload: 1, bind: 1 });
  await ev(`document.getElementById('aboutBtn').click()`);
  await ph.waitFor(`!document.getElementById('aboutSheet').hidden`, { timeout: 5000, label: 'about opens from settings' });
  console.log('  ✓ 设置中可打开服务器、刷新连接、管理员绑定及关于芙芙；关于不再单独放抽屉');
  await ev(`document.querySelector('[data-close-sheet]').click()`);
  const me = await fetch(base + '/api/me', { headers: { Authorization: 'Bearer ' + await ev(`localStorage.getItem('jinshan.token.v1')`) } }).then((r) => r.json()); assert.equal(me.account.role, 'admin'); assert.equal(me.capabilities.totpEnabled, false);
  console.log('  ✓ 有已配对原生桥时，打开 App 直接对随机挑战签名进入管理员界面，无密码/TOTP提示，无第三方验证器');
  // 撤销唯一管理员手机：已有令牌立即失效；重新加载时自动尝试一次会失败并显示恢复说明，不循环、不保留旧令牌。
  const revoke = await fetch(`${base}/api/admin/admin-devices/${paired.credentialId}`, { method: 'DELETE', headers: admin }).then((r) => r.json()); assert.equal(revoke.ok, true); assert.ok(revoke.revokedSessions >= 1);
  await session.send('Page.reload');
  await ph.waitFor(`!document.getElementById('authView').hidden && document.getElementById('appShell').hidden && document.getElementById('authError').textContent.includes('重新配对')`, { timeout: 15000, label: 'revoked device stops auto login with recovery hint' });
  assert.equal(await ev(`localStorage.getItem('jinshan.token.v1')`), null, '撤销后旧令牌被清理');
  assert.match(await ev(`document.getElementById('authError').textContent`), /撤销|重新配对|未获批准/);
  console.log('  ✓ 电脑撤销手机后，旧令牌立即失效；重新打开只尝试一次即停止，清除旧令牌并明确提示重新配对');
  const unexpected = chrome.errors.filter((e) => !(e.kind === 'log.network' && /401 \(Unauthorized\)|403 \(Forbidden\)/.test(e.text)));
  assert.deepEqual(unexpected, [], '除预期认证拒绝外无脚本/CSP错误');
  if (chrome.errors.length) console.log(`  （已忽略 ${chrome.errors.length} 条预期的 401/403 网络日志）`);
  console.log('管理员可信设备浏览器模拟验证通过：3 项');
} catch (err) { console.error('管理员可信设备浏览器模拟验证失败：', err?.stack || err); if (chrome) console.error(JSON.stringify(chrome.errors?.slice(-6) || [], null, 2)); try { if (chrome) console.error(await makeHelpers(chrome.session).evaluate(`({authHidden:document.getElementById('authView').hidden,appHidden:document.getElementById('appShell').hidden,error:document.getElementById('authError').textContent,bootHidden:document.getElementById('bootScreen').hidden})`)); } catch {} process.exitCode = 1; }
finally { try { if (chrome) await chrome.close(); } catch {} try { if (gw) await gw.close(); } catch {} try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} }
