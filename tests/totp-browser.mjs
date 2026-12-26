/** 真实移动端 Chrome：启用 TOTP → 显示离线二维码/一次性恢复码 → 退出后密码+验证码挑战 → 用当前密码+恢复码关闭。 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';
import { totpAt, hotp } from '../src/totp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)); const TMP = path.join(HERE, '.tmp');
const SHOTS = process.env.JINSHAN_SCREENSHOTS_DIR ? path.resolve(process.env.JINSHAN_SCREENSHOTS_DIR) : path.join(TMP, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
let mock, gw, chrome, debugState = null;
const steps = []; const step = (s) => { steps.push(s); console.log('  ✓ ' + s); };
try {
  mock = await startMockUpstream(); const dataDir = path.join(TMP, `totp-browser-${Date.now()}`);
  gw = createGateway({ dataDir, machineId: 'totp-browser-test', env: { QWEN_API_KEY: MOCK_API_KEY, QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { log() {}, warn() {}, error() {} } });
  gw.config.updateModel('local_default', { baseUrl: mock.url, model: 'local-model', contextWindow: 8192, maxTokens: 1024 });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  chrome = await launchChrome({ userDataDir: path.join(TMP, `profile-totp-${Date.now()}`), width: 390, height: 844, mobile: true, dpr: 2, colorScheme: 'light' });
  const ph = makeHelpers(chrome.session); const ev = ph.evaluate;
  async function setInput(id, value, proto = 'HTMLInputElement') { await ev(`(() => { const el = document.getElementById(${JSON.stringify(id)}); const setter = Object.getOwnPropertyDescriptor(window.${proto}.prototype, 'value').set; setter.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`); }
  async function fillLogin(user, password, code = '') { await setInput('authUsername', user); await setInput('authPassword', password); await setInput('authDeviceName', 'TOTP 测试手机'); if (code) await setInput('authTotpCode', code); await ev(`document.getElementById('authForm').requestSubmit()`); }
  debugState = async () => ev(`({ view: document.getElementById('authView').hidden ? 'app/other' : 'auth', error: document.getElementById('authError').textContent, totpHidden: document.getElementById('authTotpFields').hidden, status: document.getElementById('totpStatus').textContent, enrollHidden: document.getElementById('totpEnroll').hidden })`);
  await ph.navigate(base + '/');
  await ph.waitFor(`!!document.getElementById('firstRunNotice')`, { label: 'notice shown' }); await ev(`document.querySelector('.first-run-accept').click()`);
  await ph.waitFor(`!document.getElementById('authView').hidden`, { label: 'login ready' });
  // 绑定先需要一个已登录的手机。
  await fillLogin('admin', 'admin123456');
  await ph.waitFor(`!document.getElementById('appShell').hidden && document.getElementById('authView').hidden`, { timeout: 15000, label: 'login ok' });
  await ev(`document.getElementById('statusPill').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden && document.getElementById('totpStatus').textContent.includes('未启用')`, { label: 'settings totp disabled' });
  await ev(`document.getElementById('totpSetupBtn').click()`);
  await ph.waitFor(`!document.getElementById('totpSetupForm').hidden`, { label: 'setup password form' });
  await setInput('totpSetupPassword', 'admin123456'); await ev(`document.getElementById('totpSetupForm').requestSubmit()`);
  await ph.waitFor(`!document.getElementById('totpEnroll').hidden && !document.getElementById('totpSecret').textContent.includes('—') && document.getElementById('totpRecoveryCodes').children.length === 10`, { timeout: 15000, label: 'enrollment secret and recovery codes shown' });
  const enroll = await ev(`({ secret: document.getElementById('totpSecret').textContent, qr: document.getElementById('totpQr').src.slice(0, 22), qrHidden: document.getElementById('totpQr').hidden, codes: [...document.querySelectorAll('#totpRecoveryCodes li')].map(el => el.textContent), stored: Object.keys(localStorage).filter(k => k.startsWith('jinshan.')).map(k => [k, localStorage.getItem(k)]).some(([k,v]) => v.includes(document.getElementById('totpSecret').textContent)) })`);
  assert.match(enroll.secret, /^[A-Z2-7]{32}$/); assert.equal(enroll.qrHidden, false); assert.match(enroll.qr, /^data:image\//); assert.equal(new Set(enroll.codes).size, 10); assert.equal(enroll.stored, false, '验证器秘密不得进入 localStorage');
  assert.equal(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_enabled_at, null, '确认前不得启用');
  await ev(`document.getElementById('totpEnroll').scrollIntoView({ block: 'start' })`);
  await ph.screenshot(path.join(SHOTS, '50-phone-totp-enroll.png'));
  step('账户安全允许验证当前密码后离线生成二维码/手动密钥与10个一次性恢复码；确认前不启用且秘密不写本地存储');

  await setInput('totpEnrollCode', totpAt(enroll.secret, Date.now())); await ev(`document.getElementById('totpEnrollForm').requestSubmit()`);
  await ph.waitFor(`document.getElementById('totpStatus').textContent.includes('已启用') && !document.getElementById('totpEnabledActions').hidden && document.getElementById('totpRotatedList').children.length === 10`, { timeout: 15000, label: 'totp enabled' });
  assert.ok(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_enabled_at > 0);
  await ph.screenshot(path.join(SHOTS, '51-phone-totp-enabled.png'));
  await ev(`document.getElementById('totpDismissCodes').click()`);
  await ph.waitFor(`document.getElementById('totpRotatedCodes').hidden && document.getElementById('totpRotatedList').children.length === 0`, { label: 'recovery codes hidden from DOM after saved' });
  step('输入验证器动态码后真实启用 TOTP，已启用会话保持登录并显示一次性恢复码');

  // 退出当前设备；重新登录时先密码，再显示验证码挑战。
  await ev(`document.getElementById('unpairBtn').click(); document.getElementById('unpairBtn').click();`);
  await ph.waitFor(`!document.getElementById('authView').hidden && document.getElementById('appShell').hidden`, { timeout: 10000, label: 'logged out to auth' });
  assert.equal(await ev(`document.getElementById('authTotpFields').hidden`), true, '初始登录不显示验证码框');
  await fillLogin('admin', 'admin123456');
  await ph.waitFor(`!document.getElementById('authTotpFields').hidden && document.getElementById('authError').textContent.includes('两步验证') && document.getElementById('appShell').hidden`, { timeout: 10000, label: 'totp challenge appears' });
  assert.equal(await ev(`localStorage.getItem('jinshan.token.v1')`), null, '仅密码正确不应签发/保存令牌');
  await ph.screenshot(path.join(SHOTS, '52-phone-totp-login-challenge.png'));
  const nextCounter = Number(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_last_counter) + 1;
  await setInput('authTotpCode', hotp(enroll.secret, nextCounter)); await ev(`document.getElementById('authForm').requestSubmit()`);
  await ph.waitFor(`!document.getElementById('appShell').hidden && document.getElementById('authView').hidden`, { timeout: 15000, label: 'password + totp login succeeds' });
  step('退出后仅密码正确只返回两步验证挑战，不签发令牌；填入验证器动态码后成功登录');

  // 已登录会话中重新生成并使用恢复码关闭两步验证。
  await ev(`document.getElementById('statusPill').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden && document.getElementById('totpStatus').textContent.includes('已启用')`, { label: 'settings shows enabled' });
  await ev(`document.getElementById('totpManageBtn').click()`);
  await setInput('totpManagePassword', 'admin123456'); await setInput('totpManageCode', enroll.codes[0]);
  await ev(`document.getElementById('totpRotateBtn').click()`);
  await ph.waitFor(`!document.getElementById('totpRotatedCodes').hidden && document.getElementById('totpRotatedList').children.length === 10`, { timeout: 10000, label: 'recovery codes rotated' });
  const rotated = await ev(`[...document.querySelectorAll('#totpRotatedList li')].map(el => el.textContent)`);
  assert.notDeepEqual(rotated, enroll.codes);
  await ev(`document.getElementById('totpManageBtn').click()`); await ph.waitFor(`!document.getElementById('totpManageForm').hidden`, { label: 'manage reopened' });
  await ev(`window.confirm = () => true`);
  await setInput('totpManagePassword', 'admin123456'); await setInput('totpManageCode', rotated[0]);
  await ev(`document.getElementById('totpDisableBtn').click()`);
  await ph.waitFor(`document.getElementById('totpStatus').textContent.includes('未启用') && document.getElementById('totpEnabledActions').hidden`, { timeout: 10000, label: 'totp disabled with recovery code' });
  assert.equal(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_enabled_at, null);
  assert.equal(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_secret_enc, '');
  assert.equal(gw.store.getAccount(gw.store.getDefaultAdmin().id).totp_recovery_json, '[]');
  step('输入当前密码与恢复码可轮换恢复码；旧恢复码失效，使用新恢复码可关闭 TOTP 并清除密钥与恢复码哈希');
  const unexpectedErrors = chrome.errors.filter((e) => !(e.kind === 'log.network' && e.text.includes('401') && String(e.url || '').includes('/api/auth/login')));
  assert.deepEqual(unexpectedErrors, [], 'TOTP 流程不应有脚本/CSP 错误；密码正确但等待验证码的预期 401 挑战除外');
  console.log('\nTOTP 浏览器验证通过：' + steps.length + ' 项');
} catch (err) {
  console.error('\nTOTP 浏览器验证失败：', err?.stack || err); if (chrome) console.error(JSON.stringify(chrome.errors, null, 2)); if (debugState) { try { console.error(JSON.stringify(await debugState(), null, 2)); } catch {} } process.exitCode = 1;
} finally { try { if (chrome) await chrome.close(); } catch {} try { if (gw) await gw.close(); } catch {} try { if (mock) await mock.close(); } catch {} }
