/**
 * 真实无头 Chrome：在全新的临时芙芙实例上走通首次配置向导的密码修改与模型配置/测试。
 * 使用模拟 OpenAI 兼容上游与临时数据目录；不读取真实 data，不打印密码或 API Key。
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY, MOCK_MODEL } from './mock-upstream.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TMP = path.join(HERE, '.tmp');
const SHOTS = process.env.JINSHAN_SCREENSHOTS_DIR ? path.resolve(process.env.JINSHAN_SCREENSHOTS_DIR) : path.join(TMP, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
const NEW_PASSWORD = 'Fufu-Wizard-Strong-2026!';
let mock = null, gw = null, chrome = null, gwClosed = false, debugPage = null;
const passed = [];
const step = (name) => { passed.push(name); console.log('  ✓ ' + name); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  mock = await startMockUpstream();
  const dataDir = path.join(TMP, `onboarding-data-${Date.now()}`);
  gw = createGateway({ dataDir, env: { JINSHAN_DISABLE_TAILSCALE: '1', QWEN_TIMEOUT_MS: '300000' }, logger: { log() {}, warn() {}, error() {} } });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  chrome = await launchChrome({ userDataDir: path.join(TMP, `profile-onboarding-${Date.now()}`), width: 1440, height: 1000, mobile: false, dpr: 1, colorScheme: 'dark' });
  const ad = makeHelpers(chrome.session); const ae = ad.evaluate;
  debugPage = async () => ({
    url: await ae(`location.href.replace(/#.*/, '#<redacted>')`),
    title: await ae(`document.title`),
    body: (await ae(`document.body.innerText`)).slice(-3000),
    alerts: await ae(`[...document.querySelectorAll('[role=alert],[data-ob-error],.ob-alert')].map(e=>e.textContent)`)
  });
  await ad.navigate(base + '/admin#token=' + encodeURIComponent(gw.adminToken));
  await ad.waitFor(`!!document.getElementById('firstRunNotice') && !!document.querySelector('.first-run-accept')`, { timeout: 12000, label: 'fresh admin first-run notice' });
  await ae(`document.querySelector('.first-run-accept').click()`);
  await ad.waitFor(`!!document.querySelector('#onboardingRoot .ob-panel')`, { timeout: 12000, label: 'onboarding opens after copyright notice is acknowledged' });
  assert.equal(await ae(`document.querySelectorAll('#onboardingRoot .ob-steps li').length`), 5);
  assert.ok((await ae(`document.querySelector('#onboardingRoot').textContent`)).includes('欢迎使用芙芙'));
  await ad.screenshot(path.join(SHOTS, '29-onboarding-fresh-welcome.png'));
  step('全新实例在确认版权声明后自动进入五步首次配置向导');

  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`!!document.getElementById('obSecurityForm')`, { label: 'security form' });
  async function fill(id, value) {
    await ae(`(() => { const el = document.getElementById(${JSON.stringify(id)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  await fill('ob-new-password', NEW_PASSWORD); await fill('ob-confirm-password', 'Different-password-2026!');
  await ae(`document.getElementById('obSecurityForm').requestSubmit()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot [role="alert"]')?.textContent.includes('两次输入的新密码不一致')`, { label: 'password confirmation mismatch is rejected client-side' });
  await fill('ob-confirm-password', NEW_PASSWORD);
  await ae(`document.getElementById('obSecurityForm').requestSubmit()`);
  await ad.waitFor(`!!document.getElementById('obModelForm') && document.querySelector('#onboardingRoot').textContent.includes('接上你的模型')`, { timeout: 15000, label: 'password changed and model step shown' });
  let ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(ov.onboarding.defaultAdminPending, false, '真实修改密码后服务器不再报告默认密码待办');
  assert.equal(ov.onboarding.completed, false);
  const oldLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'admin123456', deviceName: 'wizard-test-old' }) });
  assert.equal(oldLogin.ok, false, '公开初始密码立即失效');
  const newLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: NEW_PASSWORD, deviceName: 'wizard-test-new' }) });
  assert.equal(newLogin.status, 200, '向导设置的新密码可登录');
  step('向导真实修改管理员密码：确认不一致被拦截，保存后公开初始密码失效、新密码可登录');

  await ad.waitFor(`!document.querySelector('#onboardingRoot .ob-discover .ob-spinner')`, { timeout: 10000, label: 'local model discovery finished' });
  await ae(`document.querySelector('#onboardingRoot [data-ob="preset"][data-preset="thirdparty"]').click()`);
  await ad.waitFor(`document.getElementById('ob-m-kind')?.value === 'thirdparty' && document.getElementById('ob-m-base')?.value === ''`, { label: 'thirdparty preset selected' });
  await fill('ob-m-name', '向导测试模型'); await fill('ob-m-base', mock.url); await fill('ob-m-model', MOCK_MODEL); await fill('ob-m-key', MOCK_API_KEY);
  await ae(`document.getElementById('obModelForm').requestSubmit()`);
  await ad.waitFor(`!!document.querySelector('#onboardingRoot .ob-alert.ok') && document.querySelector('#onboardingRoot .ob-alert.ok').textContent.includes('连接成功')`, { timeout: 20000, label: 'wizard saves model and real /models test succeeds' });
  const verified = await ae(`({ text: document.querySelector('#onboardingRoot .ob-alert.ok').textContent, next: document.querySelector('#onboardingRoot [data-ob="next"]')?.textContent || '', passwordValue: document.getElementById('ob-m-key').value })`);
  assert.ok(verified.text.includes('测试通过') || verified.text.includes('连接成功'));
  assert.ok(verified.next.includes('模型就绪'));
  assert.equal(verified.passwordValue, '', '保存并测试后应从向导输入框/状态清除 API Key');
  assert.equal(await ae(`document.documentElement.innerHTML.includes(${JSON.stringify(MOCK_API_KEY)})`), false, '保存后渲染 HTML 不应含密钥');
  await ad.screenshot(path.join(SHOTS, '30-onboarding-model-verified.png'));
  ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(ov.models.length, 1, '应替换占位模型而非留下重复占位项');
  assert.equal(ov.models[0].name, '向导测试模型'); assert.equal(ov.models[0].model, MOCK_MODEL); assert.equal(ov.models[0].isDefault, true); assert.equal(ov.models[0].hasApiKey, true);
  assert.equal(ov.models[0].apiKeySource, 'stored');
  const rawConfig = fs.readFileSync(path.join(dataDir, 'config.json'), 'utf8');
  assert.equal(rawConfig.includes(MOCK_API_KEY), false, '磁盘 config 不应出现模型密钥明文');
  assert.ok(typeof JSON.parse(rawConfig).models[0].apiKeyEnc === 'string' && JSON.parse(rawConfig).models[0].apiKeyEnc.length > 20);
  step('向导把占位模型更新为真实配置并测试连接，API Key 由 DPAPI 加密保存且保存后不回显');

  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot')?.textContent.includes('让手机安全地找到这台电脑')`, { label: 'phone step after verified model' });
  await ae(`document.querySelector('#onboardingRoot .ob-actions [data-ob="next"]:last-child').click()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot')?.textContent.includes('这是你的配置清单')`, { label: 'finish summary after skipping optional phone' });
  const summary = await ae(`document.querySelector('#onboardingRoot').textContent`);
  assert.ok(summary.includes('管理员初始密码已更新') && summary.includes('向导测试模型') && summary.includes('本次测试通过') && summary.includes('尚未开启公网入口'));
  await ad.screenshot(path.join(SHOTS, '31-onboarding-complete-summary.png'));
  await ae(`document.querySelector('#onboardingRoot [data-ob="finish"]').click()`);
  await ad.waitFor(`!document.getElementById('onboardingRoot') && !document.querySelector('.onboarding-warning') && !!document.querySelector('.hero-card')`, { timeout: 12000, label: 'wizard saved completion and overview has no weak-password warning' });
  await ae(`document.querySelector('[data-action="open-onboarding"]').click()`);
  await ad.waitFor(`!!document.querySelector('#onboardingRoot .ob-panel')`, { label: 'completed wizard can be reopened manually from overview' });
  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot')?.textContent.includes('管理员账户已经受保护')`, { label: 'reopened wizard already sees updated password' });
  await ad.screenshot(path.join(SHOTS, '32-onboarding-reopen-protected.png'));
  step('总结清单显示安全与模型已通过、手机入口可选；完成后弱密码警告消失且可手动重新打开');

  ov = await fetch(base + '/api/admin/overview', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(ov.onboarding.completed, true); assert.ok(ov.onboarding.completedAt > 0); assert.equal(ov.onboarding.defaultAdminPending, false);
  const pages = await (await fetch(base + '/admin/onboarding.js')).text();
  assert.ok(pages.includes('首次配置向导') && pages.includes('createOnboarding'));
  assert.deepEqual(chrome.errors, [], '首次向导真实流程不应产生脚本或 CSP 错误');
  console.log('\n首次配置向导浏览器验证通过：' + passed.length + ' 项');
} catch (err) {
  console.error('\n首次配置向导浏览器验证失败：', err?.stack || err);
  if (chrome) console.error('browser errors:', JSON.stringify(chrome.errors, null, 2));
  if (debugPage) { try { console.error('page debug:', JSON.stringify(await debugPage(), null, 2)); } catch { /* ignore */ } }
  process.exitCode = 1;
} finally {
  try { if (chrome) await chrome.close(); } catch { /* ignore */ }
  try { if (gw && !gwClosed) { gwClosed = true; await gw.close(); } } catch { /* ignore */ }
  try { if (mock) await mock.close(); } catch { /* ignore */ }
}
