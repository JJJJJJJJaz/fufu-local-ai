/** 真实移动端 Chrome：助手预设真实 system prompt、搜索/置顶/重命名/归档恢复、隐私标签。临时数据+模拟上游。 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createGateway } from '../server.mjs';
import { startMockUpstream, MOCK_API_KEY } from './mock-upstream.mjs';
import { launchChrome, makeHelpers } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)); const TMP = path.join(HERE, '.tmp');
const SHOTS = process.env.JINSHAN_SCREENSHOTS_DIR ? path.resolve(process.env.JINSHAN_SCREENSHOTS_DIR) : path.join(TMP, 'screenshots');
fs.mkdirSync(SHOTS, { recursive: true });
let mock, gw, chrome, debugState = null;
const steps = []; const step = (s) => { steps.push(s); console.log('  ✓ ' + s); };
try {
  mock = await startMockUpstream(); const dataDir = path.join(TMP, `frontend-v03-${Date.now()}`);
  gw = createGateway({ dataDir, machineId: 'frontend-browser-test', env: { QWEN_API_KEY: MOCK_API_KEY, QWEN_TIMEOUT_MS: '300000', JINSHAN_DISABLE_TAILSCALE: '1' }, logger: { log() {}, warn() {}, error() {} } });
  gw.config.updateModel('local_default', { baseUrl: mock.url, model: 'local-model', contextWindow: 8192, maxTokens: 1024 });
  gw.config.addModel({ name: '演示云端', kind: 'thirdparty', baseUrl: mock.url, model: 'mock-cloud', apiKey: 'third-party-secret', contextWindow: 8192, maxTokens: 1024, enabled: true, isDefault: false });
  const addr = await gw.listen(0, '127.0.0.1'); const base = `http://127.0.0.1:${addr.port}`;
  chrome = await launchChrome({ userDataDir: path.join(TMP, `profile-frontend-v03-${Date.now()}`), width: 390, height: 844, mobile: true, dpr: 2, colorScheme: 'light' });
  const ph = makeHelpers(chrome.session); const ev = ph.evaluate;
  debugState = async () => ev(`(async () => ({ appHidden: document.getElementById('appShell').hidden, deckHidden: document.getElementById('assistantDeck').hidden, cards: document.querySelectorAll('.preset-card').length, api: await fetch('/api/assistants', { headers: { Authorization: 'Bearer ' + localStorage.getItem('jinshan.token.v1') } }).then(r => r.status + ' ' + r.statusText).catch(e => String(e)), tokenPresent: !!localStorage.getItem('jinshan.token.v1') }))()`);
  async function setInput(id, value, proto = 'HTMLInputElement') { await ev(`(() => { const el = document.getElementById(${JSON.stringify(id)}); const setter = Object.getOwnPropertyDescriptor(window.${proto}.prototype, 'value').set; setter.call(el, ${JSON.stringify(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`); }
  await ph.navigate(base + '/');
  await ph.waitFor(`!!document.getElementById('firstRunNotice')`, { label: 'notice shown' }); await ev(`document.querySelector('.first-run-accept').click()`);
  await ph.waitFor(`!document.getElementById('authView').hidden`, { label: 'login ready' });
  await setInput('authUsername', 'admin'); await setInput('authPassword', 'admin123456'); await setInput('authDeviceName', '前端升级测试手机');
  await ev(`document.getElementById('authForm').requestSubmit()`);
  await ph.waitFor(`!document.getElementById('appShell').hidden && !document.getElementById('assistantDeck').hidden && document.querySelectorAll('.preset-card').length === 7`, { timeout: 15000, label: 'welcome assistant deck loaded' });
  assert.match(await ev(`document.getElementById('privacyText').textContent`), /仅在本机处理/);
  assert.equal(await ev(`document.querySelector('.preset-card.active')?.dataset.assistant`), '', '默认自由聊天');
  await ph.screenshot(path.join(SHOTS, '40-phone-welcome-assistants.png'));
  step('欢迎页加载自由聊天 + 6 个内置助手卡片，默认不注入预设且本地模型显示仅在本机处理');

  await ev(`document.querySelector('[data-assistant="writer"]').click()`);
  await ph.waitFor(`document.querySelector('[data-assistant="writer"]').classList.contains('active') && document.getElementById('greeting').textContent.includes('写作润色') && document.getElementById('input').placeholder.includes('写作润色')`, { label: 'writer assistant selected' });
  const prompt = await ev(`document.querySelector('.assistant-suggestion').dataset.prompt`); assert.ok(prompt.length > 3);
  await ev(`document.querySelector('.assistant-suggestion').click()`); assert.equal(await ev(`document.getElementById('input').value`), prompt);
  await ev(`document.getElementById('composerForm').requestSubmit()`);
  await ph.waitFor(`!!document.querySelector('.msg.assistant .msg-action.retry') && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 16000, label: 'assistant reply done' });
  const sent = mock.state.requests.at(-1).body.messages;
  assert.equal(sent[0].role, 'system'); assert.match(sent[0].content, /中文写作编辑/); assert.ok(sent.some((m) => m.role === 'user' && m.content === prompt));
  const bubble = await ev(`(() => { const msg = document.querySelector('.msg.assistant'); const card = msg.querySelector('.assistant-card'); const ans = card.querySelector('.answer'); const meta = card.querySelector('.msg-meta'); const r = card.getBoundingClientRect(), mr = msg.getBoundingClientRect(), ar = ans.getBoundingClientRect(), tr = meta.getBoundingClientRect(); return { display: getComputedStyle(card).display, widthRatio: r.width / mr.width, answerRatio: ar.width / r.width, metaBelow: tr.top >= ar.bottom - 1, metaWidthRatio: tr.width / r.width, metaText: meta.textContent }; })()`);
  assert.equal(bubble.display, 'block', '回复气泡必须是全宽块级容器，不能继承欢迎助手横排 flex');
  assert.ok(bubble.widthRatio > 0.8, `手机回复气泡应占满除头像外可用宽度，实际比例 ${bubble.widthRatio}`);
  assert.ok(bubble.answerRatio > 0.85, '正文应占据气泡内部整行');
  assert.equal(bubble.metaBelow, true, 'token/耗时/复制/重试应位于正文下方');
  assert.ok(bubble.metaWidthRatio > 0.85 && bubble.metaText.includes('tokens') && bubble.metaText.includes('复制'), '底部元数据栏应包含 token 统计和复制操作');
  const token = await ev(`localStorage.getItem('jinshan.token.v1')`);
  let convs = await fetch(base + '/api/conversations', { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((d) => d.conversations);
  assert.equal(convs.length, 1); assert.equal(convs[0].assistantId, 'writer');
  await ph.screenshot(path.join(SHOTS, '41-phone-assistant-writer.png'));
  step('选择写作助手后显示专属开场/建议句，正文全宽不挤右栏、token/耗时/复制位于回复底部，消息实际携带服务端 system prompt 并持久保存 assistantId');

  await ev(`document.getElementById('menuBtn').click()`);
  await ph.waitFor(`document.getElementById('drawer').classList.contains('open') && document.querySelectorAll('.history-item').length === 1`, { label: 'history opens' });
  assert.ok((await ev(`document.querySelector('.history-item .assistant-mark').textContent`)).includes('✒'));
  await ev(`document.querySelector('[data-history-pin]').click()`);
  await ph.waitFor(`document.querySelector('.history-item').classList.contains('pinned')`, { label: 'pinned' });
  await ev(`window.prompt = () => '我的写作助手'; document.querySelector('[data-history-rename]').click()`);
  await ph.waitFor(`document.querySelector('.history-title').textContent.includes('我的写作助手')`, { label: 'renamed' });
  convs = await fetch(base + '/api/conversations', { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((d) => d.conversations);
  assert.ok(convs[0].pinnedAt > 0); assert.equal(convs[0].title, '我的写作助手');
  await ph.screenshot(path.join(SHOTS, '42-phone-history-manage.png'));
  await setInput('historySearch', '不存在的标题'); await ph.waitFor(`document.querySelectorAll('.history-item').length === 0 && document.getElementById('historyList').textContent.includes('没有找到')`, { label: 'search no result' });
  await setInput('historySearch', '我的写作'); await ph.waitFor(`document.querySelectorAll('.history-item').length === 1`, { label: 'search filters' });
  await setInput('historySearch', ''); await ph.waitFor(`document.querySelectorAll('.history-item').length === 1`, { label: 'search cleared' });
  step('对话可置顶、重命名并按标题搜索，助手标识与修改持久化到电脑端');

  await ev(`document.querySelector('[data-history-archive]').click()`);
  await ph.waitFor(`!document.getElementById('drawer').classList.contains('open') && !document.getElementById('welcome').hidden`, { timeout: 8000, label: 'archive current returns welcome' });
  convs = await fetch(base + '/api/conversations', { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((d) => d.conversations);
  assert.ok(convs[0].archivedAt > 0); assert.ok(convs[0].pinnedAt > 0);
  await ev(`document.getElementById('menuBtn').click()`); await ph.waitFor(`document.getElementById('drawer').classList.contains('open') && document.querySelectorAll('.history-item').length === 0`, { label: 'active list excludes archived' });
  await ev(`document.getElementById('historyArchiveToggle').click()`); await ph.waitFor(`document.querySelectorAll('.history-item').length === 1 && !!document.querySelector('[data-history-archive]') && document.getElementById('historyArchiveToggle').getAttribute('aria-pressed') === 'true'`, { label: 'archived list shown' });
  await ph.screenshot(path.join(SHOTS, '43-phone-history-archived.png'));
  await ev(`document.querySelector('[data-history-archive]').click()`); await ph.waitFor(`document.querySelectorAll('.history-item').length === 0 && document.getElementById('historyList').textContent.includes('还没有已归档')`, { timeout: 8000, label: 'restored disappears from archived tab' });
  convs = await fetch(base + '/api/conversations', { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json()).then((d) => d.conversations);
  assert.equal(convs[0].archivedAt, null);
  await ev(`document.getElementById('historyArchiveToggle').click()`); await ph.waitFor(`document.querySelectorAll('.history-item').length === 1`, { label: 'restored back in active list' });
  step('归档从活动列表隐藏并保留数据，可在“已归档”恢复且不丢失置顶/助手信息');

  await ev(`document.getElementById('drawerNewBtn').click()`);
  await ph.waitFor(`!document.getElementById('welcome').hidden && !document.getElementById('drawer').classList.contains('open') && document.querySelector('.preset-card.active')?.dataset.assistant === ''`, { label: 'new chat resets preset' });
  await ev(`document.getElementById('modelChip').click()`); await ph.waitFor(`!document.getElementById('modelSheet').hidden && document.querySelectorAll('#modelList .model-item').length === 2`, { label: 'models listed' });
  await ev(`document.querySelector('#modelList [data-model-id]:not(.selected)').click()`);
  await ph.waitFor(`document.getElementById('privacyText').textContent === '消息将发送至第三方' && document.getElementById('privacyNote').classList.contains('third-party')`, { timeout: 8000, label: 'thirdparty privacy label' });
  await ev(`document.querySelector('[data-assistant="translator"]').click()`); await ph.waitFor(`document.getElementById('greeting').textContent.includes('翻译搭子')`, { label: 'translator selected' });
  await setInput('input', '把“你好”翻译成英文', 'HTMLTextAreaElement'); await ev(`document.getElementById('composerForm').requestSubmit()`);
  await ph.waitFor(`document.querySelectorAll('.msg.assistant .msg-action.retry').length >= 1 && !document.getElementById('sendBtn').classList.contains('streaming')`, { timeout: 16000, label: 'translator reply done' });
  const third = mock.state.requests.at(-1);
  assert.equal(third.auth, 'Bearer third-party-secret'); assert.equal(third.body.messages[0].role, 'system'); assert.match(third.body.messages[0].content, /专业翻译/);
  step('新对话重置为自由聊天；切第三方模型明确显示消息将发送至第三方，翻译助手仍携带对应预设调用该模型');
  await ph.screenshot(path.join(SHOTS, '44-phone-thirdparty-translator.png'));
  assert.deepEqual(chrome.errors, [], '前端升级流程不应有脚本/CSP 错误');
  console.log('\n前端升级浏览器验证通过：' + steps.length + ' 项');
} catch (err) {
  console.error('\n前端升级浏览器验证失败：', err?.stack || err); if (chrome) console.error(JSON.stringify(chrome.errors, null, 2)); if (debugState) { try { console.error(JSON.stringify(await debugState(), null, 2)); } catch {} } process.exitCode = 1;
} finally { try { if (chrome) await chrome.close(); } catch {} try { if (gw) await gw.close(); } catch {} try { if (mock) await mock.close(); } catch {} }
