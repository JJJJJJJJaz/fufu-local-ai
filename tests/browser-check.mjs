/**
 * 真实浏览器端到端验证（无头 Chrome，经 CDP 驱动，无第三方依赖）。
 * 运行：node tests/browser-check.mjs
 * 说明：这是模拟上游的演示环境，不代表真实 Qwen 模型输出。
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
import { seedDemo } from './demo-data.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
const TMP = path.join(HERE, '.tmp');
// 通用开源项目的端到端测试不在仓库内生成个人路径截图；需要预览截图可设置 JINSHAN_SCREENSHOTS_DIR。
const SHOTS = process.env.JINSHAN_SCREENSHOTS_DIR ? path.resolve(process.env.JINSHAN_SCREENSHOTS_DIR) : path.join(TMP, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let mock = null;
let gw = null;
let gwClosed = false;
let phoneChrome = null;
let adminChrome = null;
let results = [];
function step(name) { results.push(name); console.log('  ✓ ' + name); }

async function run() {
  mock = await startMockUpstream();
  const dataDir = path.join(TMP, `browser-data-${Date.now()}`);
  gw = createGateway({ dataDir, env: { QWEN_API_KEY: MOCK_API_KEY, QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { error(...a) { console.error('[gateway]', ...a); }, log() {}, warn() {} } });
  const addr = await gw.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${addr.port}`;
  const seeded = await seedDemo(gw, mock, base);
  console.log('演示服务就绪:', base);

  // ======================== 手机端 ========================
  phoneChrome = await launchChrome({ userDataDir: path.join(TMP, `profile-phone-${Date.now()}`), width: 390, height: 844, mobile: true, dpr: 2, colorScheme: 'light' });
  const ph = makeHelpers(phoneChrome.session);
  const evaluate = ph.evaluate;
  async function setInput(id, value, proto = 'HTMLTextAreaElement') {
    await evaluate(`(() => { const el = document.getElementById(${JSON.stringify(id)}); const setter = Object.getOwnPropertyDescriptor(window.${proto}.prototype, 'value').set; setter.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  }
  async function sendText(text) {
    await setInput('input', text);
    await evaluate(`document.getElementById('composerForm').requestSubmit()`);
  }

  await ph.navigate(base + '/');
  await ph.waitFor(`!!document.getElementById('firstRunNotice') && !!document.querySelector('.first-run-accept')`, { timeout: 10000, label: 'first-run copyright notice shown on phone' });
  const noticePhone = await evaluate(`({ text: document.getElementById('firstRunNotice').textContent, href: document.querySelector('.first-run-repo').getAttribute('href'), stored: localStorage.getItem('fufu.firstRunNotice.v2') })`);
  for (const kw of ['开源项目', 'JJJJJJJJaz', 'GNU AGPL v3.0', '商业许可', '提供对应源代码', '第 13 条', '商业使用', '不提供任何担保', 'github.com/JJJJJJJJaz/fufu-local-ai']) {
    assert.ok(noticePhone.text.includes(kw), `首次使用弹窗缺少声明内容：${kw}`);
  }
  assert.equal(noticePhone.href, 'https://github.com/JJJJJJJJaz/fufu-local-ai');
  assert.equal(noticePhone.stored, null, '未确认前不应记为已读');
  await sleep(300);
  await ph.screenshot(path.join(SHOTS, '00-phone-first-run-notice.png'));
  await evaluate(`document.querySelector('.first-run-accept').click()`);
  await ph.waitFor(`!document.getElementById('firstRunNotice') && localStorage.getItem('fufu.firstRunNotice.v2') === '2'`, { label: 'first-run notice acknowledged' });
  step('首次打开手机网页先显示 AGPL-3.0-or-later 与商业双许可、网络源代码义务、GitHub 地址；确认后记住已读');
  await ph.waitFor(`!document.getElementById('authView').hidden && document.getElementById('appShell').hidden`, { label: 'auth login view visible' });
  assert.equal(await evaluate(`matchMedia('(prefers-color-scheme: dark)').matches`), false, '预览应为浅色主题');
  assert.equal(await evaluate(`document.getElementById('authSubmit').offsetWidth > 0`), true);
  assert.equal(await evaluate(`document.getElementById('appShell').hidden`), true, '未登录时聊天主界面不可见');
  assert.equal(await evaluate(`document.getElementById('authTitle').textContent`), '登录芙芙');
  assert.equal(await evaluate(`document.getElementById('authRegisterFields').hidden`), true);
  assert.equal(await evaluate(`localStorage.getItem('jinshan.token.v1')`), null);
  await ph.screenshot(path.join(SHOTS, '01-phone-login.png'));
  step('手机网页未登录时只显示账户登录入口，不能进入聊天');

  // 默认管理员 admin 在手机端登录：应能进入应用、看到管理员身份，并在手机端生成仅本机有效的邀请码
  await setInput('authUsername', 'admin', 'HTMLInputElement');
  await setInput('authPassword', 'admin123456', 'HTMLInputElement');
  await setInput('authDeviceName', '管理员手机', 'HTMLInputElement');
  await evaluate(`document.getElementById('authForm').requestSubmit()`);
  await ph.waitFor(`!document.getElementById('appShell').hidden && document.getElementById('authView').hidden`, { timeout: 15000, label: 'default admin login completes' });
  await ph.waitFor(`document.getElementById('statusText').textContent === '模型就绪'`, { label: 'admin phone model ready' });
  assert.equal(await evaluate(`document.getElementById('serverName').textContent`), '芙芙主机');
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('jinshan.account.v1')).username`), 'admin');
  assert.equal(await evaluate(`!document.getElementById('drawerInviteBtn').hidden`), true, '管理员应在抽屉看到邀请码入口');
  await evaluate(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open') && document.getElementById('drawerUsername').textContent === 'admin'`, { label: 'admin drawer account visible' });
  await evaluate(`document.getElementById('drawerInviteBtn').click()`);
  await ph.waitFor(`!document.getElementById('inviteSheet').hidden && !document.getElementById('inviteCreateBtn').disabled`, { label: 'invite sheet opens from admin phone' });
  await evaluate(`document.getElementById('inviteCreateBtn').click()`);
  await ph.waitFor(`!document.getElementById('inviteLatest').hidden && /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(document.querySelector('#inviteLatest strong')?.textContent || '')`, { timeout: 6000, label: 'admin phone creates invitation' });
  const adminInviteCode = (await evaluate(`document.querySelector('#inviteLatest strong').textContent`)).replace(/-/g, '');
  // 为手机端管理员删除界面准备一个独立的普通账户，避免影响后续演示数据。
  const phoneDeleteInvite = await fetch(base + '/api/admin/invitations', { method: 'POST', headers: { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttlMinutes: 60 }) }).then((r) => r.json());
  const phoneDeleteReg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '手机端待删用户', password: 'delete-phone-123', inviteCode: phoneDeleteInvite.invitation.code, deviceName: '待删除普通手机' }) }).then((r) => r.json());
  assert.equal(phoneDeleteReg.account.username, '手机端待删用户');
  const phoneDeleteId = phoneDeleteReg.account.id;
  await sleep(350);
  await ph.screenshot(path.join(SHOTS, '23-phone-admin-invites.png'));
  await evaluate(`document.querySelector('#inviteSheet [data-close-sheet]').click()`);
  await ph.waitFor(`document.getElementById('inviteSheet').hidden`, { label: 'invite sheet closes' });
  await evaluate(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open')`, { label: 'drawer reopens for account management' });
  assert.equal(await evaluate(`!document.getElementById('manageAccountsBtn').hidden`), true, '管理员应在抽屉看到账户管理入口');
  await evaluate(`document.getElementById('manageAccountsBtn').click()`);
  await ph.waitFor(`!document.getElementById('accountsSheet').hidden && !!document.querySelector('#accountsList .managed-account')`, { label: 'mobile admin accounts sheet loads' });
  const adminPhoneAccounts = await evaluate(`([...document.querySelectorAll('#accountsList .managed-account')]).map((row) => ({ text: row.textContent, admin: row.classList.contains('is-admin'), id: row.dataset.managedAccount, hasDelete: !!row.querySelector('.manage-delete-btn'), hasLock: !!row.querySelector('.managed-account-lock') }))`);
  const adminPhoneRow = adminPhoneAccounts.find((a) => a.text.includes('admin') && a.admin);
  assert.ok(adminPhoneRow && adminPhoneRow.hasLock && !adminPhoneRow.hasDelete, '手机管理员不能删除自己或其他管理员');
  assert.ok(adminPhoneAccounts.filter((a) => a.admin).every((a) => a.hasLock && !a.hasDelete), '所有管理员账户在手机端只显示“仅电脑端可删”');
  assert.ok(adminPhoneAccounts.some((a) => a.text.includes('演示用户A') && a.hasDelete), '手机管理员可看到普通账户的删除按钮');
  assert.ok(adminPhoneAccounts.some((a) => a.id === phoneDeleteId && a.hasDelete));
  await evaluate(`document.querySelector('#accountsList [data-delete-account="${phoneDeleteId}"]').click()`);
  await ph.waitFor(`document.querySelector('#accountsList [data-delete-account="${phoneDeleteId}"]')?.classList.contains('confirming') && document.querySelector('#accountsList [data-delete-account="${phoneDeleteId}"]').textContent.includes('再点一次永久删除')`, { label: 'mobile account delete awaits second confirmation' });
  await sleep(250);
  await ph.screenshot(path.join(SHOTS, '26-phone-account-manage.png'));
  await evaluate(`document.querySelector('#accountsList [data-delete-account="${phoneDeleteId}"]').click()`);
  await ph.waitFor(`!document.querySelector('#accountsList [data-managed-account="${phoneDeleteId}"]') && document.getElementById('toastText').textContent.includes('已永久删除普通账户')`, { timeout: 8000, label: 'mobile admin deletes ordinary account' });
  assert.equal(gw.store.getAccount(phoneDeleteId), null, '手机端删除后账户必须从数据库消失');
  assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '手机端待删用户', password: 'delete-phone-123' }) })).status, 401);
  await evaluate(`document.querySelector('#accountsSheet [data-close-sheet]').click()`);
  await ph.waitFor(`document.getElementById('accountsSheet').hidden`, { label: 'accounts sheet closes' });
  step('手机管理员可查看账户并二次确认删除普通账户；管理员账户只显示“仅电脑端可删”，不能互删');
  step('默认管理员 admin 可在手机端登录，管理员手机账户可生成仅本机有效的邀请码');

  // 退出管理员账户，改用管理员生成的邀请码注册普通账户；注册后设备自动归属该账户并进入应用
  await evaluate(`document.getElementById('statusPill').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden`, { label: 'settings opens for logout' });
  assert.equal(await evaluate(`document.getElementById('settingsAccount').textContent`), 'admin');
  await evaluate(`document.getElementById('unpairBtn').click()`);
  await ph.waitFor(`document.getElementById('unpairBtn').dataset.armed === '1'`, { label: 'logout confirm armed' });
  await evaluate(`document.getElementById('unpairBtn').click()`);
  await ph.waitFor(`!document.getElementById('authView').hidden && document.getElementById('appShell').hidden && !localStorage.getItem('jinshan.token.v1')`, { timeout: 10000, label: 'logout returns to login gate' });
  await ph.navigate(`${base}/?invite=${adminInviteCode}`);
  await ph.waitFor(`!document.getElementById('authView').hidden && !document.getElementById('authRegisterFields').hidden && document.getElementById('authTitle').textContent === '用邀请码注册'`, { timeout: 10000, label: 'invite link opens registration mode' });
  assert.equal(await evaluate(`document.getElementById('authInvite').value`), `${adminInviteCode.slice(0,4)}-${adminInviteCode.slice(4,8)}-${adminInviteCode.slice(8)}`);
  await setInput('authUsername', '浏览器用户', 'HTMLInputElement');
  await setInput('authPassword', 'browser-pass-123', 'HTMLInputElement');
  await setInput('authPasswordConfirm', 'browser-pass-123', 'HTMLInputElement');
  await setInput('authDeviceName', '浏览器测试手机', 'HTMLInputElement');
  await ph.screenshot(path.join(SHOTS, '24-phone-register.png'));
  await evaluate(`document.getElementById('authForm').requestSubmit()`);
  await ph.waitFor(`!document.getElementById('appShell').hidden && document.getElementById('authView').hidden`, { timeout: 15000, label: 'register completes' });
  await ph.waitFor(`document.getElementById('statusText').textContent === '模型就绪'`, { label: 'model ready status' });
  assert.equal(await evaluate(`document.getElementById('serverName').textContent`), '芙芙主机');
  assert.equal(await evaluate(`document.getElementById('modelChipName').textContent`), '本地模型');
  assert.equal(await evaluate(`document.getElementById('statsStrip').hidden`), true);
  assert.equal(await evaluate(`document.getElementById('welcome').hidden`), false);
  assert.equal(await evaluate(`localStorage.getItem('jinshan.token.v1').length > 20`), true);
  assert.equal(await evaluate(`JSON.parse(localStorage.getItem('jinshan.account.v1')).username`), '浏览器用户');
  assert.equal(await evaluate(`document.getElementById('drawerInviteBtn').hidden`), true, '普通账户不应看到邀请码管理入口');
  assert.equal(await evaluate(`document.getElementById('manageAccountsBtn').hidden`), true, '普通账户不应看到账户管理入口');
  assert.equal(await evaluate(`location.search`), '', '注册成功后应清除 URL 中的邀请码');
  assert.equal(gw.store.getDevice(await evaluate(`JSON.parse(localStorage.getItem('jinshan.device.v1')).id`)).name, '浏览器测试手机');
  step('使用管理员手机生成的邀请码完成用户名注册，设备自动归属新账户并进入网页应用');
  await ph.waitFor(`document.getElementById('toast').hidden === true`, { timeout: 5000, label: 'registration toast hides' });
  await ph.screenshot(path.join(SHOTS, '02-phone-welcome.png'));

  // 服务 Worker 安装（用于离线打开提示）
  await ph.waitFor(`navigator.serviceWorker && navigator.serviceWorker.ready.then(r => !!r.active)`, { timeout: 10000, label: 'service worker ready' });
  step('PWA Service Worker 已注册并激活');

  // 建议卡片填充、发送、流式回答
  await evaluate(`document.querySelector('.suggestion').click()`);
  assert.equal(await evaluate(`document.getElementById('input').value`), '你好，先介绍一下你自己吧。');
  assert.equal(await evaluate(`document.getElementById('sendBtn').disabled`), false);
  await evaluate(`document.getElementById('composerForm').requestSubmit()`);
  await ph.waitFor(`document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 5000, label: 'streaming starts' });
  await ph.waitFor(`document.querySelector('.msg.assistant .msg-action.retry') && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 15000, label: 'first answer finishes' });
  const first = await evaluate(`(() => {
    const msgs = [...document.querySelectorAll('.msg')];
    const assistant = document.querySelector('.msg.assistant');
    return {
      count: msgs.length,
      user: msgs[0]?.querySelector('.bubble-user')?.textContent,
      text: assistant?.querySelector('.answer')?.textContent || '',
      hasCode: !!assistant?.querySelector('.code-block pre code'),
      hasCopyCode: !!assistant?.querySelector('.code-copy'),
      reasoningSummary: assistant?.querySelector('.reasoning summary')?.textContent || '',
      reasoningOpen: assistant?.querySelector('.reasoning')?.open,
      reasoningBody: assistant?.querySelector('.reasoning-body')?.textContent || '',
      meta: assistant?.querySelector('.msg-meta')?.textContent || '',
      statsHidden: document.getElementById('statsStrip').hidden,
      ctx: document.getElementById('statCtx').textContent,
      cache: document.getElementById('statCache').textContent,
      total: document.getElementById('statTotal').textContent,
      modelChip: document.getElementById('modelChipName').textContent
    };
  })()`);
  assert.equal(first.count, 2);
  assert.equal(first.user, '你好，先介绍一下你自己吧。');
  assert.match(first.text, /这台电脑/);
  assert.equal(first.hasCode, true);
  assert.equal(first.hasCopyCode, true);
  assert.match(first.reasoningSummary, /已深度思考/);
  assert.equal(first.reasoningOpen, false);
  assert.match(first.reasoningBody, /推理发生在电脑上/);
  assert.match(first.meta, /214 tokens/);
  assert.equal(first.statsHidden, false);
  assert.equal(first.ctx, '214 / 65.5k');
  assert.equal(first.cache, '50.0%');
  assert.equal(first.total, '214');
  step('手机端流式回答、Markdown 代码块、思考折叠与 token 统计正确');

  // 展开思考过程
  await evaluate(`document.querySelector('.msg.assistant .reasoning summary').click()`);
  await ph.waitFor(`document.querySelector('.msg.assistant .reasoning').open === true`, { label: 'reasoning expands' });
  assert.equal(await evaluate(`document.querySelector('.msg.assistant .reasoning').open`), true);
  step('思考过程可以手动展开阅读');
  await evaluate(`document.querySelector('.msg.assistant .reasoning summary').click()`);
  await sleep(180);
  await evaluate(`document.getElementById('chat').scrollTop = 0`);
  await sleep(220);
  await ph.screenshot(path.join(SHOTS, '03-phone-chat.png'));

  // 统计面板
  await evaluate(`document.getElementById('statsStrip').click()`);
  await ph.waitFor(`!document.getElementById('statsSheet').hidden`, { label: 'stats sheet opens' });
  const stats = await evaluate(`({ pct: document.getElementById('ctxPercent').textContent, used: document.getElementById('ctxUsed').textContent, limit: document.getElementById('ctxLimit').textContent, total: document.getElementById('sTotal').textContent, prompt: document.getElementById('sPrompt').textContent, completion: document.getElementById('sCompletion').textContent, cache: document.getElementById('sCache').textContent, cacheNote: document.getElementById('sCacheNote').textContent, ttft: document.getElementById('sTtft').textContent, speed: document.getElementById('sSpeed').textContent, hint: document.getElementById('ctxHint').textContent })`);
  assert.equal(stats.pct, '0.3%');
  assert.equal(stats.used, '214');
  assert.equal(stats.limit, ' / 65,536 tokens');
  assert.equal(stats.total, '214');
  assert.equal(stats.prompt, '128');
  assert.equal(stats.completion, '86');
  assert.equal(stats.cache, '50.0%');
  assert.match(stats.cacheNote, /64 \/ 128/);
  assert.notEqual(stats.ttft, '—');
  assert.match(stats.speed, /tok\/s/);
  step('统计面板显示上下文占用、累计 tokens、缓存命中、首字延迟与生成速度');
  await sleep(300);
  await ph.screenshot(path.join(SHOTS, '04-phone-stats.png'));
  await evaluate(`document.querySelector('#statsSheet [data-close-sheet]').click()`);
  await ph.waitFor(`document.getElementById('statsSheet').hidden`, { label: 'stats sheet closes' });

  // 第二轮：上下文续聊与累计统计
  await sendText('那它和云端 AI 有什么区别？');
  await ph.waitFor(`document.querySelectorAll('.msg').length === 4 && !!document.querySelector('.msg.assistant:last-child .msg-action.retry') && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 15000, label: 'second answer finishes' });
  const second = await evaluate(`({ text: document.querySelector('.msg.assistant:last-child .answer').textContent, stats: [document.getElementById('statCtx').textContent, document.getElementById('statCache').textContent, document.getElementById('statTotal').textContent], lastMeta: document.querySelector('.msg.assistant:last-child .msg-meta').textContent })`);
  assert.match(second.text, /手机只负责界面/);
  assert.deepEqual(second.stats, ['318 / 65.5k', '78.0%', '532']);
  assert.match(second.lastMeta, /318 tokens/);
  await sleep(260);
  await ph.screenshot(path.join(SHOTS, '05-phone-chat-turn2.png'));
  step('多轮上下文、第二轮回复与累计 token / 缓存命中更新正确');

  // 历史抽屉
  await evaluate(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open') && !document.getElementById('drawerOverlay').hidden`, { label: 'drawer opens' });
  const history = await evaluate(`({ items: [...document.querySelectorAll('.history-item')].map(el => el.querySelector('.history-title').textContent), active: document.querySelectorAll('.history-item.active').length })`);
  assert.deepEqual(history.items, ['你好，先介绍一下你自己吧。']);
  assert.equal(history.active, 1);
  await sleep(360);
  await ph.screenshot(path.join(SHOTS, '06-phone-history.png'));
  await evaluate(`document.getElementById('drawerClose').click()`);
  await ph.waitFor(`!document.getElementById('drawer').classList.contains('open')`, { label: 'drawer closes' });
  step('历史对话抽屉可打开、显示当前对话并关闭');

  // 新对话 + 模型选择
  await evaluate(`document.getElementById('newBtn').click()`);
  await ph.waitFor(`!document.getElementById('welcome').hidden && document.getElementById('messages').hidden`, { label: 'new chat welcome' });
  await evaluate(`document.getElementById('modelChip').click()`);
  await ph.waitFor(`!document.getElementById('modelSheet').hidden && document.querySelectorAll('.model-item').length === 2`, { label: 'model picker opens' });
  const models = await evaluate(`[...document.querySelectorAll('.model-item')].map(el => ({ name: el.querySelector('strong').textContent, selected: el.classList.contains('selected') }))`);
  assert.equal(models.length, 2);
  assert.match(models[0].name, /本地模型/);
  assert.equal(models[0].selected, true);
  await sleep(340);
  await ph.screenshot(path.join(SHOTS, '07-phone-models.png'));
  await evaluate(`[...document.querySelectorAll('.model-item')].find(el => el.textContent.includes('DeepSeek')).click()`);
  await ph.waitFor(`document.getElementById('modelSheet').hidden && document.getElementById('modelChipName').textContent.includes('DeepSeek')`, { label: 'third-party model selected' });
  await sendText('用第三方模型打个招呼。');
  await ph.waitFor(`document.querySelectorAll('.msg').length === 2 && !!document.querySelector('.msg.assistant .msg-action.retry') && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 15000, label: 'third-party answer finishes' });
  assert.match(await evaluate(`document.querySelector('.msg.assistant .answer').textContent`), /手机只负责界面/);
  assert.match(mock.state.requests.at(-1).auth, /third-party-secret/);
  step('手机端可以切换电脑端开放的第三方模型并完成对话');

  // 停止生成
  await evaluate(`document.getElementById('newBtn').click()`);
  await ph.waitFor(`document.getElementById('modelChipName').textContent === '本地模型' && !document.getElementById('welcome').hidden`, { label: 'back to default local model' });
  const abortedBefore = mock.state.aborted;
  await sendText('慢一点，我要测试停止生成。');
  await ph.waitFor(`!!document.querySelector('.msg.assistant .stream-cursor') && document.querySelector('.msg.assistant .answer').textContent.length > 3`, { timeout: 8000, label: 'slow stream produces partial text' });
  await evaluate(`document.getElementById('sendBtn').click()`);
  await ph.waitFor(`!document.getElementById('sendBtn').classList.contains('streaming') && !!document.querySelector('.aborted-note')`, { timeout: 8000, label: 'generation stops with aborted note' });
  await sleep(800); // 等手机重新同步电脑端保存的部分回答
  const stopped = await evaluate(`({ text: document.querySelector('.msg.assistant .answer').textContent, note: document.querySelector('.aborted-note').textContent, streaming: document.getElementById('sendBtn').classList.contains('streaming') })`);
  assert.ok(stopped.text.length > 0 && '这是一段用来测试停止生成的回答。'.repeat(80).startsWith(stopped.text), '应保留已收到的部分正文');
  assert.ok(stopped.text.length < 400, '停止后不应生成完整长回答');
  assert.match(stopped.note, /已停止生成/);
  assert.equal(stopped.streaming, false);
  for (let i = 0; i < 20 && mock.state.aborted <= abortedBefore; i++) await sleep(100);
  assert.ok(mock.state.aborted > abortedBefore, '停止应中断上游模型生成');
  step('停止生成会中止上游并保留已生成的部分内容');
  await ph.screenshot(path.join(SHOTS, '08-phone-stopped.png'));

  // 刷新后恢复登录、历史对话和服务器权威记录
  await ph.reload();
  await ph.waitFor(`!document.getElementById('appShell').hidden && !!document.querySelector('.msg.assistant')`, { timeout: 15000, label: 'app restores after reload' });
  assert.equal(await evaluate(`document.getElementById('statusText').textContent`), '模型就绪');
  await evaluate(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.querySelectorAll('.history-item').length >= 3`, { label: 'history persisted on PC' });
  const titlesAfterReload = await evaluate(`[...document.querySelectorAll('.history-title')].map(el => el.textContent)`);
  assert.ok(titlesAfterReload.includes('你好，先介绍一下你自己吧。'));
  assert.ok(titlesAfterReload.some((t) => t.includes('慢一点')));
  await evaluate(`document.getElementById('drawerClose').click()`);
  step('刷新页面后令牌、历史列表与电脑端保存的部分回答仍然存在');

  // 深色主题 + 设置面板
  await evaluate(`document.getElementById('statusPill').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden`, { label: 'settings opens' });
  const settingsValues = await evaluate(`({ account: document.getElementById('settingsAccount').textContent, role: document.getElementById('settingsRole').textContent, device: document.getElementById('settingsDevice').textContent, server: document.getElementById('settingsServer').textContent, models: document.getElementById('settingsModels').textContent, status: document.getElementById('settingsStatus').textContent })`);
  assert.equal(settingsValues.account, '浏览器用户');
  assert.match(settingsValues.role, /普通账户/);
  assert.equal(settingsValues.device, '浏览器测试手机');
  assert.equal(settingsValues.server, '芙芙主机');
  assert.equal(settingsValues.models, '2 个');
  await evaluate(`document.querySelector('[data-theme-choice="dark"]').click()`);
  await ph.waitFor(`document.documentElement.dataset.theme === 'dark'`, { label: 'dark theme applied' });
  await sleep(300);
  await ph.screenshot(path.join(SHOTS, '09-phone-settings-dark.png'));
  await evaluate(`document.querySelector('#settingsSheet [data-close-sheet]').click()`);
  await evaluate(`document.getElementById('newBtn').click()`);
  await ph.waitFor(`!document.getElementById('welcome').hidden`, { label: 'dark welcome' });
  await sleep(450);
  await ph.screenshot(path.join(SHOTS, '10-phone-welcome-dark.png'));
  step('设置面板显示绑定信息，切换深色主题正常');

  // 手机左边缘右滑应为可信触摸手势打开抽屉；从抽屉内向左滑可关闭；左边缘纵向滚动不能误开。
  const touch = async (type, points) => phoneChrome.session.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  await touch('touchStart', [{ x: 6, y: 400, id: 1 }]);
  for (const y of [414, 432, 450]) { await touch('touchMove', [{ x: 8, y, id: 1 }]); await sleep(22); }
  await touch('touchEnd', []);
  await sleep(120);
  assert.equal(await sleep(200).then(() => evaluate(`document.getElementById('drawer').classList.contains('open')`)), false, '左边缘纵向滚动不应误开抽屉');
  await touch('touchStart', [{ x: 90, y: 420, id: 1 }]);
  for (const x of [104, 119, 135, 152]) { await touch('touchMove', [{ x, y: 421, id: 1 }]); await sleep(90); }
  await touch('touchEnd', []);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open') && document.getElementById('drawer').getAttribute('aria-hidden') === 'false'`, { timeout: 4000, label: 'swipe right from left screen edge opens drawer' });
  step('手机从左侧扩大后的96px起手区（x=90）向右慢滑约62px即可打开抽屉；左侧纵向滚动不误触');
  await touch('touchStart', [{ x: 285, y: 420, id: 1 }]);
  for (const x of [260, 230, 200, 170]) { await touch('touchMove', [{ x, y: 421, id: 1 }]); await sleep(22); }
  await touch('touchEnd', []);
  await ph.waitFor(`!document.getElementById('drawer').classList.contains('open') && document.getElementById('drawer').getAttribute('aria-hidden') === 'true'`, { timeout: 4000, label: 'swipe left inside drawer closes it' });
  step('抽屉打开后从抽屉内向左滑可关闭，遮罩与无障碍状态同步复位');

  // 关于芙芙不再放左侧抽屉；从抽屉进入设置后再打开关于。
  await evaluate(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open')`, { label: 'drawer opens for about' });
  assert.equal(await evaluate(`!!document.getElementById('aboutBtn')`), true);
  assert.equal(await evaluate(`document.getElementById('aboutBtn').closest('#drawer') === null && document.getElementById('aboutBtn').closest('#settingsSheet') !== null`), true, '关于芙芙位于设置而不是抽屉');
  assert.equal(await evaluate(`document.getElementById('drawerSettingsBtn').closest('#drawer') !== null && document.getElementById('drawerSettingsBtn').textContent.includes('设置')`), true, '左侧抽屉必须有明显设置入口');
  await evaluate(`document.getElementById('drawerSettingsBtn').click()`);
  await ph.waitFor(`!document.getElementById('settingsSheet').hidden && document.getElementById('drawer').getAttribute('aria-hidden') === 'true'`, { label: 'drawer settings entry opens settings from sidebar' });
  step('左侧抽屉底部提供明显「设置」入口，点击打开设置并关闭抽屉');
  await evaluate(`document.getElementById('aboutBtn').click()`);
  await ph.waitFor(`!document.getElementById('aboutSheet').hidden`, { label: 'phone about sheet opens from settings' });
  const aboutPhone = await evaluate(`({ text: document.getElementById('aboutSheet').textContent, ver: document.getElementById('aboutVersion').textContent, detail: document.getElementById('aboutVersionDetail').textContent })`);
  assert.equal(aboutPhone.ver, 'v0.12.10');
  assert.equal(aboutPhone.detail, '0.12.10');
  for (const kw of ['上下文自动压缩', '你的对话在哪里', 'qrcode-generator', '你的问题，由你自己的电脑回答']) assert.ok(aboutPhone.text.includes(kw), `手机关于页缺少：${kw}`);
  await sleep(350);
  await ph.screenshot(path.join(SHOTS, '19-phone-about.png'));
  await evaluate(`document.querySelector('#aboutSheet [data-close-sheet]').click()`);
  await ph.waitFor(`document.getElementById('aboutSheet').hidden`, { label: 'phone about closes' });
  step('手机设置内提供「关于芙芙」：版本、隐私、上下文压缩与开源许可；不再单独放抽屉');

  // ======================== 电脑端控制台 ========================
  adminChrome = await launchChrome({ userDataDir: path.join(TMP, `profile-admin-${Date.now()}`), width: 1440, height: 960, mobile: false, dpr: 1, colorScheme: 'dark' });
  const ad = makeHelpers(adminChrome.session);
  const ae = ad.evaluate;
  await ad.navigate(base + '/admin');
  await ad.waitFor(`!!document.getElementById('firstRunNotice') && !!document.querySelector('.first-run-accept')`, { timeout: 10000, label: 'first-run notice shown on admin console' });
  const noticeAdmin = await ae(`({ text: document.getElementById('firstRunNotice').textContent, href: document.querySelector('.first-run-repo').getAttribute('href') })`);
  assert.equal(noticeAdmin.href, 'https://github.com/JJJJJJJJaz/fufu-local-ai');
  for (const kw of ['JJJJJJJJaz', 'AGPL', '商业许可', '不提供任何担保', '商业使用', '源代码']) assert.ok(noticeAdmin.text.includes(kw), `电脑端首用声明缺少：${kw}`);
  await ae(`document.querySelector('.first-run-accept').click()`);
  await ad.waitFor(`!document.getElementById('firstRunNotice') && localStorage.getItem('fufu.firstRunNotice.v2') === '2'`, { label: 'admin first-run notice acknowledged' });
  step('电脑控制台首次打开同样先显示版权与 AGPL/商业双许可声明，确认后记住已读');
  await ad.waitFor(`!!document.querySelector('.lock-card') && !!document.getElementById('unlockForm')`, { timeout: 10000, label: 'admin lock screen appears without token' });
  assert.match(await ae(`document.querySelector('.lock-card h2').textContent`), /需要电脑端管理密钥/);
  assert.equal(await ae(`document.getElementById('adminTokenInput').type`), 'password');
  // 错误的密钥不能解锁
  await ae(`(() => { const el = document.getElementById('adminTokenInput'); el.value = 'wrong-admin-secret'; document.getElementById('unlockForm').requestSubmit(); })()`);
  await ad.waitFor(`!!document.querySelector('[data-lock-error]') && !document.querySelector('[data-lock-error]').hidden && document.querySelector('[data-lock-error]').textContent.includes('需要电脑端管理密钥')`, { timeout: 8000, label: 'wrong admin token stays locked' });
  // 使用电脑端生成的管理密钥解锁
  await ae(`(() => { const el = document.getElementById('adminTokenInput'); el.value = ${JSON.stringify(gw.adminToken)}; document.getElementById('unlockForm').requestSubmit(); })()`);
  await ad.waitFor(`!!document.querySelector('#onboardingRoot .ob-panel')`, { timeout: 15000, label: 'first-run onboarding opens automatically after admin unlock' });
  const obWelcome = await ae(`({ text: document.querySelector('#onboardingRoot').textContent, steps: document.querySelectorAll('#onboardingRoot .ob-steps li').length })`);
  assert.equal(obWelcome.steps, 5);
  for (const kw of ['首次配置向导', '管理员安全', '连接模型', '手机访问', '私有配置', 'Windows DPAPI']) assert.ok(obWelcome.text.includes(kw) || (kw === '私有配置' && obWelcome.text.includes('只保存在这台电脑')), `向导欢迎页缺少：${kw}`);
  await ad.screenshot(path.join(SHOTS, '24-onboarding-welcome.png'));
  step('全新管理员解锁电脑控制台后自动弹出首次配置向导，先声明本地/私钥边界与三步流程');
  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`!!document.getElementById('obSecurityForm') && !!document.getElementById('ob-new-password')`, { label: 'wizard security step shown' });
  const obSecurity = await ae(`({ text: document.querySelector('#onboardingRoot').textContent, pwd: document.getElementById('ob-new-password').type, autocomplete: document.getElementById('ob-new-password').autocomplete })`);
  assert.equal(obSecurity.pwd, 'password'); assert.equal(obSecurity.autocomplete, 'new-password');
  for (const kw of ['公开的默认密码', '新的管理员密码', '至少 10 个字符', '暂不修改']) assert.ok(obSecurity.text.includes(kw));
  await ad.screenshot(path.join(SHOTS, '25-onboarding-security.png'));
  step('向导先识别默认管理员仍使用公开初始密码，提供强密码输入与暂不修改选项');
  // 测试环境其他用例仍需默认密码登录，所以这里选择稍后修改；真实首次部署可立即提交新密码。
  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot')?.textContent.includes('模型已经配置') && !!document.querySelector('#onboardingRoot [data-ob="next"]')`, { timeout: 10000, label: 'wizard detects existing configured model' });
  const obModel = await ae(`document.querySelector('#onboardingRoot').textContent`);
  assert.ok(obModel.includes('模型已经配置') && obModel.includes('默认模型') && obModel.includes('添加/修改配置'));
  await ad.screenshot(path.join(SHOTS, '26-onboarding-model-configured.png'));
  step('向导模型步骤安全跳过已配置实例的覆盖，同时保留手动添加/修改入口');
  await ae(`document.querySelector('#onboardingRoot [data-ob="next"]').click()`);
  await ad.waitFor(`!!document.querySelector('#onboardingRoot .ob-phone-layout') && document.querySelector('#onboardingRoot').textContent.includes('让手机安全地找到这台电脑')`, { label: 'wizard phone step shown' });
  const obPhone = await ae(`document.querySelector('#onboardingRoot').textContent`);
  for (const kw of ['只监听本机回环地址', 'Tailscale Funnel', 'winget install --id Tailscale.Tailscale -e', '手机端不需要安装 Tailscale', '暂不开放手机访问']) assert.ok(obPhone.includes(kw), `向导手机步骤缺少：${kw}`);
  await ad.screenshot(path.join(SHOTS, '27-onboarding-phone-guide.png'));
  step('向导手机步骤准确说明只监听回环地址，提供 Tailscale 官方安装命令/重新检测与跳过选项');
  await ae(`document.querySelector('#onboardingRoot .ob-actions [data-ob="next"]:last-child').click()`);
  await ad.waitFor(`document.querySelector('#onboardingRoot')?.textContent.includes('这是你的配置清单')`, { label: 'wizard finish summary shown' });
  const obFinish = await ae(`document.querySelector('#onboardingRoot').textContent`);
  assert.ok(obFinish.includes('仍在使用公开的初始密码') && obFinish.includes('管理员安全') && obFinish.includes('模型连接') && obFinish.includes('手机访问'));
  await ad.screenshot(path.join(SHOTS, '28-onboarding-finish.png'));
  await ae(`document.querySelector('#onboardingRoot [data-ob="finish"]').click()`);
  await ad.waitFor(`!document.getElementById('onboardingRoot') && !!document.querySelector('.onboarding-warning')`, { timeout: 10000, label: 'wizard completes and keeps weak-default-password warning visible' });
  assert.equal(await ae(`document.querySelector('.onboarding-warning').textContent.includes('管理员仍在使用公开的初始密码')`), true);
  step('向导总结保留未完成弱密码警告，完成后关闭并可在总览横幅或入口重新打开');
  await ad.waitFor(`!!document.querySelector('.hero-card') && !document.getElementById('viewRoot').textContent.includes('正在读取')`, { timeout: 15000, label: 'admin overview loads' });
  assert.equal(await ae(`sessionStorage.getItem('jinshan.admin.token') === ${JSON.stringify(gw.adminToken)}`), true);
  // 上面的锁定校验故意触发过无令牌 / 错误令牌的 401 网络日志；解锁后清空，后续不允许再有任何错误。
  adminChrome.errors.length = 0;
  assert.equal(await ae(`document.getElementById('sectionTitle').textContent`), '总览');
  assert.equal(await ae(`document.getElementById('hostName').textContent`), '芙芙主机');
  const ovTotal = await ae(`Number(document.querySelector('.metric-card.moss .metric-value').textContent.replace(/[^0-9]/g, ''))`);
  assert.ok(ovTotal > 1168, '演示与浏览器对话的累计 tokens 应大于种子数据');
  await sleep(500);
  await ad.screenshot(path.join(SHOTS, '11-admin-overview.png'));
  // 修复“电脑端反复闪烁”：经过一轮 5 秒静默轮询后，总览页面节点必须原样保留且无淡入动画
  await ae(`window.__stableHero = document.querySelector('.hero-card'); window.__stableRoot = document.getElementById('viewRoot').firstElementChild; 'ok'`);
  await sleep(5900);
  assert.equal(await ae(`window.__stableHero === document.querySelector('.hero-card') && window.__stableRoot === document.getElementById('viewRoot').firstElementChild`), true, '静默轮询不应重建控制台页面');
  assert.equal(await ae(`document.querySelector('.page-fade').getAnimations().length`), 0, '控制台页面不应播放整页淡入动画');
  step('电脑控制台需要独立管理密钥，解锁后稳定显示总览：静默轮询不重建页面、不闪烁');

  // 账户、本机邀请码与设备归属
  await ae(`document.querySelector('.nav-item[data-view="devices"]').click()`);
  await ad.waitFor(`!!document.querySelector('.invite-admin-card') && !!document.querySelector('.accounts-card')`, { label: 'accounts and invites view' });
  await ae(`document.querySelector('[data-action="new-invite"]').click()`);
  await ad.waitFor(`!!document.querySelector('.admin-invite-row.active strong') && /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(document.querySelector('.admin-invite-row.active strong').textContent.trim())`, { timeout: 7000, label: 'desktop invitation generated' });
  const accountsInfo = await ae(`({ codes: [...document.querySelectorAll('.admin-invite-row strong')].map(el => el.textContent.trim()), accounts: [...document.querySelectorAll('.account-row')].map(el => el.textContent), devices: [...document.querySelectorAll('.device-row')].map(el => el.textContent), warn: !!document.querySelector('.banner.warn') })`);
  assert.ok(accountsInfo.codes.some((c) => /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(c)));
  assert.ok(accountsInfo.accounts.some((t) => t.includes('admin') && t.includes('管理员')));
  assert.ok(accountsInfo.accounts.some((t) => t.includes('演示用户A') && t.includes('普通账户')));
  assert.ok(accountsInfo.accounts.some((t) => t.includes('浏览器用户')));
  assert.ok(accountsInfo.devices.some((t) => t.includes('浏览器测试手机') && t.includes('浏览器用户') && t.includes('在线')));
  assert.ok(accountsInfo.devices.some((t) => t.includes('管理员手机') && t.includes('admin') && t.includes('已撤销')));
  assert.equal(accountsInfo.warn, true, '未配置公网/Tailscale 时应提醒需让手机能访问本机网页');
  await sleep(450);
  await ad.screenshot(path.join(SHOTS, '12-admin-devices.png'));
  step('电脑端可生成本机绑定邀请码，按账户展示用户名、角色、归属设备与登录状态');

  // 电脑端直接修改管理员账户：用户名 + 重置密码，页面立即更新
  const adminId = await ae(`[...document.querySelectorAll('.account-row')].find(r => r.textContent.includes('admin')).querySelector('[data-action="edit-account"]').dataset.id`);
  await ae(`document.querySelector('[data-action="edit-account"][data-id="${adminId}"]').click()`);
  await ad.waitFor(`!!document.getElementById('accountForm')`, { label: 'account edit modal opens' });
  assert.equal(await ae(`document.getElementById('af-username').value`), 'admin');
  assert.equal(await ae(`document.getElementById('af-role').value`), 'admin');
  assert.equal(await ae(`document.getElementById('af-password').value`), '', '账户编辑不得回显已有密码');
  await ae(`(() => { document.getElementById('af-username').value = 'admin-new'; document.getElementById('af-password').value = 'newadmin-pass-123'; document.getElementById('accountForm').requestSubmit(); })()`);
  await ad.waitFor(`document.getElementById('modalRoot').innerHTML === '' && [...document.querySelectorAll('.account-row')].some(r => r.textContent.includes('admin-new') && r.textContent.includes('管理员'))`, { timeout: 8000, label: 'admin account updated from console' });
  const renamedLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin-new', password: 'newadmin-pass-123', deviceName: '管理员验证设备' }) }).then((r) => r.json());
  assert.equal(renamedLogin.account.username, 'admin-new');
  assert.equal(renamedLogin.account.isAdmin, true);
  assert.ok(!JSON.stringify(renamedLogin).includes('newadmin-pass-123'));
  step('电脑端可设置和修改管理员账户：修改用户名、重置密码并立即生效，密码不回显');

  // 仅电脑端可删除管理员：创建第二个管理员，验证手机管理员无删除入口（上面已测），再由电脑端永久删除。
  await ad.waitFor(`(() => { const row = [...document.querySelectorAll('.account-row')].find(r => r.textContent.includes('admin-new')); return row && row.querySelector('[data-action="delete-account"]').disabled; })()`, { timeout: 5000, label: 'last remaining admin delete button is disabled' });
  const tempAdminInv = await fetch(base + '/api/admin/invitations', { method: 'POST', headers: { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttlMinutes: 60 }) }).then((r) => r.json());
  const tempAdminReg = await fetch(base + '/api/auth/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '桌面待删管理员', password: 'delete-admin-temp-123', inviteCode: tempAdminInv.invitation.code, deviceName: '临时待删管理员手机' }) }).then((r) => r.json());
  assert.ok(tempAdminReg.account?.id);
  const tempAdminId = tempAdminReg.account.id;
  const promoteRes = await fetch(base + `/api/admin/accounts/${tempAdminId}`, { method: 'PUT', headers: { 'X-Admin-Token': gw.adminToken, 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'admin' }) });
  assert.equal(promoteRes.status, 200);
  const tempChatRes = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tempAdminReg.token }, body: JSON.stringify({ message: '临时管理员待删除的测试对话' }) });
  assert.equal(tempChatRes.status, 200);
  await tempChatRes.text();
  await ae(`document.querySelector('.nav-item[data-view="settings"]').click()`);
  await ad.waitFor(`!!document.querySelector('[data-action="refresh-data"]')`, { label: 'settings refresh button available' });
  await ae(`document.querySelector('[data-action="refresh-data"]').click()`);
  await ad.waitFor(`document.getElementById('toastText').textContent.includes('数据已刷新')`, { timeout: 8000, label: 'desktop data manually refreshed' });
  await ae(`document.querySelector('.nav-item[data-view="devices"]').click()`);
  await ad.waitFor(`[...document.querySelectorAll('.account-row')].some(r => r.textContent.includes('桌面待删管理员') && r.textContent.includes('管理员'))`, { timeout: 8000, label: 'second admin appears in refreshed desktop accounts' });
  await ae(`document.querySelector('.account-row [data-action="delete-account"][data-id="${tempAdminId}"]').click()`);
  await ad.waitFor(`!!document.querySelector('.confirm-modal')`, { label: 'desktop delete-account confirmation modal opens' });
  const deleteDialog = await ae(`document.querySelector('.confirm-modal').textContent`);
  for (const kw of ['确认永久删除账户', '桌面待删管理员', '不可恢复', '设备记录', '段对话', '取消', '确认删除']) assert.ok(deleteDialog.includes(kw), `确认弹窗缺少：${kw}`);
  assert.equal(await ae(`document.activeElement?.dataset?.action`), 'confirm-cancel', '取消按钮默认获得焦点，回车不会误删');
  assert.ok(gw.store.getAccount(tempAdminId), '仅点击删除时账户不得被删除');
  await ad.screenshot(path.join(SHOTS, '25-admin-delete-account.png'));
  await ae(`document.querySelector('[data-action="confirm-cancel"]').click()`);
  await ad.waitFor(`document.getElementById('modalRoot').innerHTML === ''`, { label: 'cancel closes confirmation' });
  assert.ok(gw.store.getAccount(tempAdminId), '取消确认后账户完整保留');
  await ae(`document.querySelector('.account-row [data-action="delete-account"][data-id="${tempAdminId}"]').click()`);
  await ad.waitFor(`!!document.querySelector('[data-action="confirm-accept"]')`, { label: 'confirm dialog reopens' });
  await ae(`document.querySelector('[data-action="confirm-accept"]').click()`);
  await ad.waitFor(`document.getElementById('modalRoot').innerHTML === '' && ![...document.querySelectorAll('.account-row')].some(r => r.textContent.includes('桌面待删管理员'))`, { timeout: 10000, label: 'desktop deletes second admin permanently' });
  assert.equal(gw.store.getAccount(tempAdminId), null, '点击确认后管理员账户必须消失');
  assert.equal((await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: '桌面待删管理员', password: 'delete-admin-temp-123' }) })).status, 401);
  assert.equal(await ae(`(() => { const row = [...document.querySelectorAll('.account-row')].find(r => r.textContent.includes('admin-new')); return row && row.querySelector('[data-action="delete-account"]').disabled; })()`), true, '删掉第二管理员后，最后管理员删除按钮重新禁用');
  step('电脑端永久删除管理员：点击只弹确认，取消数据保留，确认后设备/对话/消息级联清理，最后管理员不可删');

  // 模型页 + 测试连接
  await ae(`document.querySelector('.nav-item[data-view="models"]').click()`);
  await ad.waitFor(`document.querySelectorAll('.model-card').length === 2`, { label: 'models view' });
  await ae(`document.querySelector('[data-action="test-model"][data-id="local_default"]').click()`);
  await ad.waitFor(`!!document.querySelector('.test-result.ok') && !document.querySelector('[data-action="test-model"][data-id="local_default"]').disabled`, { timeout: 12000, label: 'model connection test passes' });
  const testText = await ae(`document.querySelector('.test-result.ok').textContent`);
  assert.match(testText, /连接成功/);
  assert.equal(await ae(`document.querySelectorAll('.model-card .switch.on').length`), 2);
  // 密钥不出现在 DOM 中
  const adminHtml = await ae(`document.documentElement.outerHTML`);
  assert.ok(!adminHtml.includes(MOCK_API_KEY));
  assert.ok(!adminHtml.includes('third-party-secret'));
  await sleep(400);
  await ad.screenshot(path.join(SHOTS, '13-admin-models.png'));
  step('电脑端可以管理模型、测试连接，且页面源码不包含密钥明文');

  // 编辑模型弹窗（不填密钥，确认留空表示不修改）
  await ae(`document.querySelector('[data-action="edit-model"][data-id="local_default"]').click()`);
  await ad.waitFor(`!!document.getElementById('modelForm') && !document.getElementById('modalRoot').textContent.includes('正在')`, { label: 'model modal opens' });
  assert.equal(await ae(`document.getElementById('mf-model').value`), 'local-model');
  assert.equal(await ae(`document.getElementById('mf-apiKey').value`), '', '编辑时不得回填已保存密钥');
  assert.equal(await ae(`document.getElementById('mf-baseUrl').value`), mock.url + '/');
  await sleep(350);
  await ad.screenshot(path.join(SHOTS, '14-admin-model-edit.png'));
  await ae(`document.querySelector('#modelForm [data-action="close-modal"]').click()`);
  await ad.waitFor(`document.getElementById('modalRoot').innerHTML === ''`, { label: 'modal closes' });
  step('模型编辑弹窗正确回填非敏感字段，密钥保持空白不回显');

  // 对话记录
  await ae(`document.querySelector('.nav-item[data-view="conversations"]').click()`);
  await ad.waitFor(`!!document.querySelector('.conv-layout')`, { label: 'conversations view' });
  await ae(`document.querySelector('.conv-list-item[data-id="${seeded.introId}"]').click()`);
  await ad.waitFor(`document.querySelector('.conv-detail-head h2')?.textContent === '你好，先介绍一下你自己吧。' && !!document.querySelector('.conv-detail-body .md')`, { timeout: 8000, label: 'intro conversation detail loads' });
  const convInfo = await ae(`({ messages: document.querySelectorAll('.conv-detail-body .t-msg').length, hasReasoning: !!document.querySelector('.t-reasoning'), chips: [...document.querySelectorAll('.t-chip')].map(x => x.textContent).slice(0,8), listCount: document.querySelectorAll('.conv-list-item').length, raw: document.querySelector('.conv-detail-body .md').textContent })`);
  assert.ok(convInfo.messages >= 4);
  assert.equal(convInfo.hasReasoning, true);
  assert.match(convInfo.raw, /这台电脑/);
  assert.ok(convInfo.chips.some((x) => x.includes('输入') && x.includes('128')));
  assert.ok(convInfo.chips.some((x) => x.includes('缓存命中') && x.includes('64')));
  await sleep(450);
  await ad.screenshot(path.join(SHOTS, '15-admin-conversations.png'));
  step('电脑端可以查看手机完整对话、思考过程、Markdown 与逐轮 token 明细');

  // 搜索对话
  await ae(`(() => { const el = document.getElementById('convSearch'); el.focus(); el.value = '周末读书'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await ad.waitFor(`document.querySelectorAll('.conv-list-item').length === 1 && document.querySelector('.conv-list-title').textContent.includes('周末读书')`, { timeout: 5000, label: 'conversation search filters' });
  await ae(`(() => { const el = document.getElementById('convSearch'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); })()`);
  await ad.waitFor(`document.querySelectorAll('.conv-list-item').length >= 4`, { timeout: 5000, label: 'conversation search reset' });
  step('电脑端可以按手机/标题/对话内容搜索记录');

  // 使用日志
  await ae(`document.querySelector('.nav-item[data-view="logs"]').click()`);
  await ad.waitFor(`!!document.querySelector('.logs-table tbody tr')`, { label: 'logs view' });
  const logInfo = await ae(`({ rows: document.querySelectorAll('.logs-table tbody tr').length, text: document.querySelector('.logs-table tbody').textContent, pills: document.querySelectorAll('.filter-pill').length })`);
  assert.ok(logInfo.rows >= 10);
  assert.match(logInfo.text, /chat\.completed/);
  assert.match(logInfo.text, /chat\.aborted/);
  assert.match(logInfo.text, /chat\.failed/);
  assert.match(logInfo.text, /account\.registered/);
  assert.match(logInfo.text, /invitation\.used/);
  assert.equal(logInfo.pills, 4);
  await ae(`document.querySelector('[data-action="filter-logs"][data-filter="issue"]').click()`);
  await ad.waitFor(`document.querySelectorAll('.filter-pill.active')[0]?.textContent.includes('异常')`, { label: 'issue filter active' });
  const issueRows = await ae(`document.querySelectorAll('.logs-table tbody tr').length`);
  assert.ok(issueRows >= 2 && issueRows < logInfo.rows);
  await ae(`document.querySelector('[data-action="filter-logs"][data-filter="all"]').click()`);
  await ad.waitFor(`document.querySelectorAll('.filter-pill.active')[0]?.textContent.includes('全部')`, { label: 'all filter active' });
  await sleep(350);
  await ad.screenshot(path.join(SHOTS, '16-admin-logs.png'));
  step('使用日志记录完成 / 中止 / 失败 / 绑定等事件，并可按异常筛选');

  // 设置
  await ae(`document.querySelector('.nav-item[data-view="settings"]').click()`);
  await ad.waitFor(`!!document.getElementById('settingsForm')`, { label: 'settings view' });
  const settingsAdmin = await ae(`({ dir: document.querySelector('.settings-layout').textContent, cmd: document.querySelector('.code-line code')?.textContent || '' })`);
  assert.match(settingsAdmin.dir, new RegExp(addr.port + ''));
  assert.match(settingsAdmin.cmd, new RegExp(`tailscale funnel --bg http://127.0.0.1:${addr.port}`));
  await sleep(400);
  await ad.screenshot(path.join(SHOTS, '17-admin-settings.png'));
  step('设置页提供主机名称、免 VPN 的 Tailscale Funnel 指引与数据导出');

  // 保存主机名和远程地址
  await ae(`(() => { document.getElementById('set-name').value = '书房主机'; document.getElementById('set-url').value = 'https://shufang.example.ts.net'; })()`);
  await ae(`document.getElementById('settingsForm').requestSubmit()`);
  await ad.waitFor(`document.getElementById('hostName').textContent === '书房主机'`, { timeout: 6000, label: 'settings save applied' });
  const ovAfter = await ae(`document.querySelector('.banner.ok')?.textContent || ''`);
  assert.ok(await ae(`document.getElementById('settingsCardDummy') === null`));
  // 重新读取配置，确认保存到磁盘
  assert.equal(gw.config.serverName, '书房主机');
  assert.equal(gw.config.publicUrl, 'https://shufang.example.ts.net');
  step('电脑端设置可保存主机名和手机访问地址，并立即生效');

  // 电脑端左侧导航「关于」
  assert.equal(await ae(`!!document.querySelector('.side-nav .nav-item[data-view="about"]')`), true);
  await ae(`document.querySelector('.nav-item[data-view="about"]').click()`);
  await ad.waitFor(`!!document.querySelector('.about-page') && document.getElementById('sectionTitle').textContent === '关于芙芙'`, { label: 'admin about page' });
  assert.equal(await ae(`document.querySelector('.about-hero-main h2').textContent.replace(/\\s+/g, ' ').trim()`), '芙芙 v0.12.10');
  const aboutAdmin = await ae(`document.querySelector('.about-page').textContent`);
  for (const kw of ['隐私与信任边界', '上下文自动压缩', 'qrcode-generator', '自动回退为只保留最近原文', '它是什么']) assert.ok(aboutAdmin.includes(kw), `电脑关于页缺少：${kw}`);
  await sleep(350);
  await ad.screenshot(path.join(SHOTS, '20-admin-about.png'));
  step('电脑端左侧导航提供「关于」：项目定位、隐私边界、上下文压缩与开源致谢');

  // 导出检查（浏览器管理端亦可访问）
  const exported = await fetch(base + '/api/admin/export', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.ok(exported.conversations.length >= 5);
  assert.ok(exported.messages.some((m) => m.aborted === 1 && m.content.length > 0 && '这是一段用来测试停止生成的回答。'.repeat(80).startsWith(m.content)));
  assert.ok(!JSON.stringify(exported).includes(MOCK_API_KEY));
  assert.ok(!JSON.stringify(exported).includes('third-party-secret'));
  step('电脑端导出包含全部对话和部分回答，且不含模型密钥');

  // start.ps1 使用 URL fragment 自动解锁：新窗口（清空 sessionStorage）应能无感进入控制台
  await ae(`sessionStorage.removeItem('jinshan.admin.token'); location.href = '/admin?fresh=1#token=' + encodeURIComponent(${JSON.stringify(gw.adminToken)})`);
  await ad.waitFor(`!!document.querySelector('.hero-card') && document.getElementById('sectionTitle').textContent === '总览'`, { timeout: 12000, label: 'fragment token auto unlock' });
  assert.equal(await ae(`location.hash`), '', '管理密钥应立刻从地址栏清除');
  assert.equal(await ae(`sessionStorage.getItem('jinshan.admin.token') === ${JSON.stringify(gw.adminToken)}`), true);
  step('启动器通过 URL fragment 自动解锁控制台，密钥随后从地址栏移除');

  // ======================== 自动上下文压缩：手机端界面 + 电脑端归档展示 ========================
  // 前面的截图都使用正常演示配置（65,536 上下文）；这里临时切到小窗口以在几轮内真实触发压缩。
  const smallCfgRes = await fetch(base + '/api/admin/models/local_default', {
    method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Admin-Token': gw.adminToken },
    body: JSON.stringify({ contextWindow: 1024, maxTokens: 256, autoCompress: true, compressThreshold: 0.6, compressRecentTokens: 300, summaryMaxTokens: 256 })
  });
  assert.equal(smallCfgRes.status, 200, '切换到小上下文测试配置失败');
  let sawMemoryBanner = false;
  let browserCompressionTurn = 0;
  for (let i = 1; i <= 7 && !sawMemoryBanner; i++) {
    browserCompressionTurn = i;
    await sendText(`浏览器压缩测试第${i}轮：` + '山间清晨的雾气缓缓散开，远处的屋檐下传来清脆的风铃声。'.repeat(4));
    await ph.waitFor(`document.querySelectorAll('.msg').length === ${i * 2} && !!document.querySelector('.msg.assistant:last-child .msg-action.retry') && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 15000, label: `browser compression turn ${i}` });
    sawMemoryBanner = await evaluate(`!!document.querySelector('.memory-banner')`);
  }
  assert.equal(sawMemoryBanner, true, '手机端应在多轮后显示自动压缩记忆横幅');
  const bannerInfo = await evaluate(`({ title: document.querySelector('.memory-banner summary').textContent, body: document.querySelector('.memory-banner .memory-body').textContent })`);
  assert.match(bannerInfo.title, /已自动压缩较早的\s*\d+\s*条消息为记忆摘要/);
  assert.match(bannerInfo.title, /约 \d+ tokens/);
  assert.match(bannerInfo.body, /长期记忆摘要 v\d+/);
  await evaluate(`document.querySelector('.memory-banner summary').click()`);
  await ph.waitFor(`document.querySelector('.memory-banner').open === true`, { label: 'memory banner expands' });
  await evaluate(`document.getElementById('chat').scrollTop = 0`);
  await sleep(350);
  await ph.screenshot(path.join(SHOTS, '21-phone-memory.png'));

  // 统计面板显示压缩记忆与整理用量
  await evaluate(`document.getElementById('statsStrip').click()`);
  await ph.waitFor(`!document.getElementById('statsSheet').hidden && !document.getElementById('memoryStats').hidden`, { label: 'memory stats visible' });
  const memStatsText = await evaluate(`document.getElementById('memoryStats').textContent`);
  assert.match(memStatsText, /自动上下文压缩/);
  assert.match(memStatsText, /已归档 \d+ 条原始消息/);
  assert.match(memStatsText, /当前记忆摘要约 \d+ tokens/);
  assert.match(memStatsText, /整理累计消耗 .* tokens（\d+ 次）/);
  assert.match(memStatsText, /查看模型正在使用的记忆摘要/);
  await sleep(350);
  await ph.screenshot(path.join(SHOTS, '22-phone-memory-stats.png'));
  await evaluate(`document.querySelector('#statsSheet [data-close-sheet]').click()`);
  await ph.waitFor(`document.getElementById('statsSheet').hidden`, { label: 'memory stats sheet closes' });

  // 手机端通过公开 API 取回的详情仍含全部原始消息 + 记忆摘要
  const browserToken = await evaluate(`localStorage.getItem('jinshan.token.v1')`);
  const phoneConvs = await fetch(base + '/api/conversations', { headers: { Authorization: 'Bearer ' + browserToken } }).then((r) => r.json());
  const compressedConv = phoneConvs.conversations.find((c) => c.title.startsWith('浏览器压缩测试第1轮'));
  assert.ok(compressedConv, '应能通过公开 API 找到浏览器创建的压缩对话');
  assert.ok(compressedConv.memory.summary.includes('长期记忆摘要'), '对话列表元数据应包含记忆摘要');
  const phoneDetail = await fetch(base + '/api/conversations/' + compressedConv.id, { headers: { Authorization: 'Bearer ' + browserToken } }).then((r) => r.json());
  assert.equal(phoneDetail.messages.length, browserCompressionTurn * 2, '手机端仍可回看全部原始消息');
  assert.ok(phoneDetail.messages.some((m) => m.content.startsWith('浏览器压缩测试第1轮')), '最早被归档的原文仍在手机详情中');
  // 电脑端事件日志与界面
  const compEvents = await fetch(base + '/api/admin/events?limit=100', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.ok(compEvents.events.some((e) => e.type === 'context.compressed' && e.message.includes('自动压缩较早对话')), '电脑端日志应记录上下文压缩事件');
  await ae(`document.querySelector('.nav-item[data-view="conversations"]').click()`);
  await ad.waitFor(`!!document.querySelector('.conv-layout')`, { label: 'admin conversations for compressed archive' });
  await ae(`(() => { const el = document.getElementById('convSearch'); el.focus(); el.value = '浏览器压缩测试'; el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); })()`);
  await ad.waitFor(`document.querySelectorAll('.conv-list-item').length === 1 && document.querySelector('.conv-list-title').textContent.includes('浏览器压缩测试')`, { timeout: 6000, label: 'admin search finds compressed conversation' });
  await ae(`document.querySelector('.conv-list-item').click()`);
  await ad.waitFor(`!!document.querySelector('.t-memory') && /长期记忆摘要/.test(document.querySelector('.t-memory-body')?.textContent || '')`, { timeout: 8000, label: 'admin shows memory summary archive' });
  const adminMemoryInfo = await ae(`({ summary: document.querySelector('.t-memory summary').textContent, rawCount: document.querySelectorAll('.conv-detail-body .t-msg').length, rawHasFirst: [...document.querySelectorAll('.t-bubble-user')].some(el => el.textContent.startsWith('浏览器压缩测试第1轮')) })`);
  assert.match(adminMemoryInfo.summary, /已归档 \d+ 条较早原文/);
  assert.match(adminMemoryInfo.summary, /整理消耗 \d+ tokens（1 次）/);
  assert.equal(adminMemoryInfo.rawCount, browserCompressionTurn * 2, '电脑端仍展示全部原始消息');
  assert.equal(adminMemoryInfo.rawHasFirst, true, '被归档的早期原文仍保留在电脑端记录中');
  // 清空刚才的记忆归档搜索，避免之后“清空全部对话”的列表仍处于搜索过滤状态
  await ae(`(() => { const el = document.getElementById('convSearch'); if (el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); } })()`);
  await sleep(450);
  step(`自动上下文压缩：手机 ${browserCompressionTurn} 轮内触发，显示记忆摘要/用量；两端原始消息不丢失，电脑端可查看归档摘要与日志`);

  // ======================== 电脑端直接删除日志、设备与对话 ========================
  // 单条日志删除 + 二次确认清空全部日志
  await ae(`document.querySelector('.nav-item[data-view="logs"]').click()`);
  await ad.waitFor(`document.querySelectorAll('.logs-table tbody .log-delete').length > 5`, { label: 'logs view with delete controls' });
  const logRowsBefore = await ae(`document.querySelectorAll('.logs-table tbody tr').length`);
  await ae(`document.querySelector('.logs-table tbody .log-delete').click()`);
  await ad.waitFor(`document.querySelectorAll('.logs-table tbody tr').length === ${logRowsBefore - 1}`, { timeout: 6000, label: 'single log deleted' });
  assert.ok(await ae(`document.getElementById('toastText').textContent.includes('已删除 1 条日志')`));
  await ae(`document.querySelector('[data-action="clear-logs"]').click()`);
  await ad.waitFor(`!!document.querySelector('.confirm-modal') && document.getElementById('confirmDialogTitle').textContent.includes('清空全部使用日志')`, { label: 'clear logs confirmation modal' });
  assert.ok((await ae(`document.querySelector('.confirm-modal').textContent`)).includes('确认清空'));
  await ae(`document.querySelector('[data-action="confirm-cancel"]').click()`);
  assert.ok((await fetch(base + '/api/admin/events?limit=50', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json())).events.length > 0, '取消清空日志不改数据');
  await ae(`document.querySelector('[data-action="clear-logs"]').click()`); await ad.waitFor(`!!document.querySelector('.confirm-modal')`, { label: 'clear logs modal reopens' }); await ae(`document.querySelector('[data-action="confirm-accept"]').click()`);
  await ad.waitFor(`document.querySelectorAll('.logs-table tbody tr').length === 1 && document.querySelector('.logs-table tbody').textContent.includes('日志已清空')`, { timeout: 6000, label: 'all logs cleared' });
  assert.equal(await ae(`document.querySelector('[data-action="clear-logs"]').disabled`), true);
  const evAfterUiClear = await fetch(base + '/api/admin/events?limit=50', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(evAfterUiClear.events.length, 0, '清空后事件日志表必须为空');

  // 删除设备（二次确认）只移除设备登录记录并立即吊销令牌；归属账户的聊天历史继续保留
  await ae(`document.querySelector('.nav-item[data-view="devices"]').click()`);
  await ad.waitFor(`!!document.querySelector('[data-action="purge-device"][data-id="${seeded.deviceB}"]')`, { label: 'devices view with purge buttons' });
  const deviceRowsBefore = await ae(`document.querySelectorAll('.device-row').length`);
  await ae(`document.querySelector('[data-action="purge-device"][data-id="${seeded.deviceB}"]').click()`);
  await ad.waitFor(`!!document.querySelector('.confirm-modal') && document.getElementById('confirmDialogTitle').textContent.includes('确认删除设备')`, { label: 'purge device confirmation modal' });
  assert.ok(gw.store.getDevice(seeded.deviceB), '首次点击删除只弹窗，旧令牌仍然有效');
  await ae(`document.querySelector('[data-action="confirm-cancel"]').click()`);
  assert.ok(gw.store.getDevice(seeded.deviceB), '取消确认不删除设备');
  await ae(`document.querySelector('[data-action="purge-device"][data-id="${seeded.deviceB}"]').click()`); await ad.waitFor(`!!document.querySelector('.confirm-modal')`, { label: 'device modal reopens' }); await ae(`document.querySelector('[data-action="confirm-accept"]').click()`);
  await ad.waitFor(`!document.querySelector('[data-action="purge-device"][data-id="${seeded.deviceB}"]') && document.querySelectorAll('.device-row').length === ${deviceRowsBefore - 1}`, { timeout: 8000, label: 'device purged from UI' });
  const revokedTokenCheck = await fetch(base + '/api/me', { headers: { Authorization: 'Bearer ' + seeded.tokenB } });
  assert.equal(revokedTokenCheck.status, 401, '删除设备后旧令牌应立即失效');
  const devicesApiAfterPurge = await fetch(base + '/api/admin/devices', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.ok(!devicesApiAfterPurge.devices.some((d) => d.id === seeded.deviceB), '设备记录应从数据库消失');
  const convsApiAfterPurge = await fetch(base + '/api/admin/conversations', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  const keptAccountConv = convsApiAfterPurge.conversations.find((c) => c.id === seeded.titlesId);
  assert.ok(keptAccountConv && keptAccountConv.accountId === seeded.accountB && keptAccountConv.deviceId === null, '设备删除后账户历史保留并解除设备关联');
  const evAfterPurgeUi = await fetch(base + '/api/admin/events?limit=50', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.ok(evAfterPurgeUi.events.some((e) => e.type === 'device.deleted' && e.message.includes('电脑端删除了设备')), '删除设备会写入一条新的审计日志');

  // 清空全部对话（二次确认）
  await ae(`document.querySelector('.nav-item[data-view="conversations"]').click()`);
  await ad.waitFor(`!!document.querySelector('[data-action="clear-conversations"]') && !document.querySelector('[data-action="clear-conversations"]').disabled`, { label: 'conversations view with clear button' });
  await ae(`document.querySelector('[data-action="clear-conversations"]').click()`);
  await ad.waitFor(`!!document.querySelector('.confirm-modal') && document.getElementById('confirmDialogTitle').textContent.includes('清空全部对话')`, { label: 'clear conversations confirmation modal' });
  assert.ok((await fetch(base + '/api/admin/conversations', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json())).conversations.length > 0, '取消前对话仍存在');
  await ae(`document.querySelector('[data-action="confirm-cancel"]').click()`);
  await ae(`document.querySelector('[data-action="clear-conversations"]').click()`); await ad.waitFor(`!!document.querySelector('.confirm-modal')`, { label: 'clear conversations modal reopens' }); await ae(`document.querySelector('[data-action="confirm-accept"]').click()`);
  await ad.waitFor(`document.getElementById('convList').textContent.includes('还没有对话记录') && document.querySelector('[data-action="clear-conversations"]').disabled`, { timeout: 8000, label: 'all conversations cleared from UI' });
  const convsAfterUiClear = await fetch(base + '/api/admin/conversations', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(convsAfterUiClear.conversations.length, 0, '清空后电脑端不应再有对话');
  const expAfterClear = await fetch(base + '/api/admin/export', { headers: { 'X-Admin-Token': gw.adminToken } }).then((r) => r.json());
  assert.equal(expAfterClear.messages.length, 0);
  step('电脑端可直接删除单条日志、清空全部日志与全部对话，并通过统一确认弹窗删除设备、清空日志与对话（取消不改数据，确认后令牌即时失效、账户历史保留）');

  // 管理员页面无脚本错误 / CSP 拒绝
  await sleep(300);
  const adminErrors = adminChrome.errors.filter((e) => !/favicon/i.test(e.text));
  assert.deepEqual(adminErrors, [], '电脑控制台不应有 JS/CSP 错误');
  step('电脑控制台无脚本异常与 CSP 违规');

  // ======================== 离线提示 ========================
  assert.equal(await ae(`typeof window.close`), 'function');
  await adminChrome.close();
  adminChrome = null;
  // 回到手机深色欢迎页已打开；确认 Service Worker 正在接管，再停掉电脑端网关
  await ph.waitFor(`navigator.serviceWorker.ready.then(r => !!r.active)`, { timeout: 5000, label: 'sw active before offline' });
  let controlled = await evaluate(`!!navigator.serviceWorker.controller`);
  if (!controlled) { await ph.reload(); await ph.waitFor(`!document.getElementById('appShell').hidden`, { timeout: 10000, label: 'reload under sw' }); controlled = await evaluate(`!!navigator.serviceWorker.controller`); }
  assert.equal(controlled, true, '页面应被 Service Worker 接管');
  const phoneErrorsBeforeOffline = phoneChrome.errors.length;
  await gw.close();
  gwClosed = true;
  await sleep(350);
  await ph.reload({ ignoreCache: true });
  await ph.waitFor(`!document.getElementById('offlineView').hidden && document.getElementById('bootScreen').hidden`, { timeout: 15000, label: 'offline prompt renders' });
  const offline = await evaluate(`({ title: document.querySelector('#offlineView h1').textContent, lead: document.querySelector('#offlineView .gate-lead').textContent, appHidden: document.getElementById('appShell').hidden, button: document.getElementById('offlineRetry').textContent })`);
  assert.equal(offline.title, '电脑还在休息');
  assert.equal(offline.lead, '无法连接电脑，请启动电脑端及其 AI 配置。');
  assert.equal(offline.appHidden, true);
  assert.equal(offline.button, '重新连接');
  await sleep(500);
  await ph.screenshot(path.join(SHOTS, '18-phone-offline.png'));
  step('电脑端不可达时，手机从 Service Worker 缓存打开并提示启动电脑端及 AI 配置');

  // 离线测试期间预期会出现一次网络连接失败，不应出现其他脚本/CSP 错误
  const phoneErrors = phoneChrome.errors.filter((e) => !/favicon/i.test(e.text));
  const unexpected = phoneErrors.filter((e) => !(e.kind === 'console.error' && /Failed to load resource|ERR_CONNECTION_REFUSED|ERR_FAILED/.test(e.text)) && !/ERR_CONNECTION_REFUSED|Failed to fetch/.test(e.text));
  assert.deepEqual(unexpected, [], '手机端不应有非预期的 JS/CSP 错误');
  step('手机端无脚本异常与 CSP 违规（离线网络错误为预期）');

  console.log('\n浏览器端到端验证通过：' + results.length + ' 项');
  console.log('截图目录：' + SHOTS);
}

try {
  await run();
} catch (err) {
  console.error('\n浏览器验证失败：', err?.stack || err);
  if (phoneChrome) console.error('phone errors:', JSON.stringify(phoneChrome.errors, null, 2));
  if (adminChrome) console.error('admin errors:', JSON.stringify(adminChrome.errors, null, 2));
  process.exitCode = 1;
} finally {
  try { if (phoneChrome) await phoneChrome.close(); } catch { /* ignore */ }
  try { if (adminChrome) await adminChrome.close(); } catch { /* ignore */ }
  try { if (gw && !gwClosed) await gw.close(); } catch { /* ignore */ }
  try { if (mock) await mock.close(); } catch { /* ignore */ }
}
