/** 仅 CI 的 Linux/Docker 主机冒烟辅助：通过公开 API 创建/核验可识别的普通成员账户，供停服恢复验证。 */
const base = process.env.FUFU_CI_BASE || 'http://127.0.0.1:18787';
const adminToken = process.env.FUFU_CI_ADMIN_TOKEN || '';
const mode = process.argv[2] || '';
const ownerName = process.env.FUFU_CI_OWNER_NAME || 'ci_owner';
const ownerPassword = process.env.FUFU_CI_OWNER_PASSWORD || 'Sturdy-Harbor-Lantern-2026!';
const JSON_HEADERS = { 'Content-Type': 'application/json' };
async function must(url, options = {}) {
  const r = await fetch(base + url, options); const text = await r.text(); let body = null; try { body = JSON.parse(text); } catch {}
  if (!r.ok) throw new Error(`${options.method || 'GET'} ${url} -> HTTP ${r.status}: ${text.slice(0, 300)}`);
  return body;
}
async function createMember(admin, username, password) {
  const invited = await must('/api/admin/invitations', { method: 'POST', headers: { 'X-Admin-Token': admin, ...JSON_HEADERS }, body: JSON.stringify({ ttlMinutes: 60 }) });
  const code = invited.invitation?.code; if (!code) throw new Error('邀请码响应缺少 invitation.code');
  const reg = await must('/api/auth/register', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ username, password, inviteCode: code, deviceName: 'CI restore marker' }) });
  if (reg.account?.role !== 'user') throw new Error('测试成员角色不是普通用户'); return reg.account.id;
}
async function members(admin) { const r = await must('/api/admin/accounts', { headers: { 'X-Admin-Token': admin } }); return r.accounts || []; }
if (!adminToken) throw new Error('缺少 CI 管理密钥');
const ping = await must('/api/ping'); if (!ping.ok) throw new Error('ping not ok'); console.log(`ping version=${ping.version}`);
if (mode === 'pre') {
  const login = await must('/api/auth/login', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ username: ownerName, password: ownerPassword, deviceName: 'CI browser' }) });
  if (login.account?.role !== 'admin') throw new Error('管理员密码登录未返回admin');
  const id = await createMember(adminToken, 'ci_keep_before_backup', 'CiKeepBeforeBackup-2026'); console.log(`created keep marker account id=${id}`);
} else if (mode === 'extra') {
  const id = await createMember(adminToken, 'ci_drop_after_backup', 'CiDropAfterBackup-2026'); console.log(`created post-backup marker account id=${id}`);
} else if (mode === 'post') {
  const accounts = await members(adminToken); const names = accounts.map((a) => a.username);
  if (!names.includes('ci_keep_before_backup')) throw new Error('恢复后找不到备份前成员: ' + names.join(','));
  if (names.includes('ci_drop_after_backup')) throw new Error('恢复后仍存在备份后成员，数据库未回到备份点');
  const login = await must('/api/auth/login', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ username: ownerName, password: ownerPassword, deviceName: 'CI browser after restore' }) });
  if (login.account?.role !== 'admin') throw new Error('恢复后管理员登录失败');
  console.log(`restore verified: accounts=${names.length}, keep marker present, post-backup marker gone, admin login ok`);
} else throw new Error('未知模式，应为 pre / extra / post');
