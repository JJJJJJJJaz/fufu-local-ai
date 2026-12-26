/**
 * Windows DPAPI 本地密钥保护（CurrentUser 作用域）。
 * 密文只能由同一 Windows 用户解密；明文只通过 stdin 传给 PowerShell，不出现在命令行参数中。
 */
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

export const DPAPI_PREFIX = 'dpapi:v1:';
export const FILE_VAULT_PREFIX = 'fufu:aesgcm:v1:';
let fileVaultKey = null;

/**
 * Linux/Docker 主机的主密钥保险库：AES-256-GCM，密钥来自 Docker Secret/挂载文件，或首次启动生成于 <dataDir>/secrets/master.key（0600）。
 * Windows 默认继续使用原 DPAPI，不影响已有密文。明文不写入数据目录；主密钥不在归档/日志/网页接口中。
 */
export function configureSecretStore(dataDir, env = process.env) {
  if (process.platform === 'win32' && env.FUFU_SECRET_PROVIDER !== 'file') { fileVaultKey = null; return { provider: 'dpapi', keyFile: null }; }
  const explicit = String(env.FUFU_MASTER_KEY_FILE || '').trim();
  const keyFile = explicit ? path.resolve(explicit) : path.join(path.resolve(dataDir), 'secrets', 'master.key');
  if (fs.existsSync(keyFile)) {
    const raw = fs.readFileSync(keyFile, 'utf8').trim(); const key = /^[a-fA-F0-9]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    if (key.length !== 32) throw new Error(`主密钥文件 ${keyFile} 无效：需要32字节随机密钥（Base64或64位Hex）。`);
    fileVaultKey = key; return { provider: 'file', keyFile };
  }
  if (explicit) throw new Error(`找不到外部主密钥文件 ${keyFile}；请挂载 Docker Secret 或设置正确的 FUFU_MASTER_KEY_FILE。不会回退明文。`);
  fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
  const key = crypto.randomBytes(32);
  try { fs.writeFileSync(keyFile, key.toString('base64') + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' }); }
  catch (err) { if (err?.code === 'EEXIST') { return configureSecretStore(dataDir, env); } throw new Error(`无法创建主密钥文件 ${keyFile}: ${err?.message || err}`); }
  try { fs.chmodSync(keyFile, 0o600); } catch { /* Windows 上模拟 Linux 测试可忽略 */ }
  fileVaultKey = key; return { provider: 'file', keyFile };
}

export function secretProvider() { return fileVaultKey ? 'file' : 'dpapi'; }

function powershellPath() {
  if (process.env.SystemRoot) return path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return 'powershell.exe';
}

function runProtected(mode, payloadBase64) {
  if (process.platform !== 'win32') throw new Error('DPAPI 仅支持 Windows');
  const method = mode === 'protect' ? 'Protect' : 'Unprotect';
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName System.Security",
    '$in=[Console]::In.ReadToEnd().Trim()',
    '$bytes=[Convert]::FromBase64String($in)',
    `$out=[System.Security.Cryptography.ProtectedData]::${method}($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
    '[Console]::Out.Write([Convert]::ToBase64String($out))'
  ].join('; ');
  let stdout;
  try {
    stdout = execFileSync(powershellPath(), ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      input: payloadBase64, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024,
      stdio: ['pipe', 'pipe', 'pipe']
    });
  } catch (err) {
    const detail = String(err?.stderr || err?.message || err).replace(/\s+/g, ' ').slice(0, 240);
    throw new Error(`Windows DPAPI ${mode === 'protect' ? '加密' : '解密'}失败：${detail}`);
  }
  const result = String(stdout || '').trim();
  if (!result) throw new Error(`Windows DPAPI ${mode === 'protect' ? '加密' : '解密'}返回空结果`);
  return result;
}

export function isProtectedSecret(value) {
  return typeof value === 'string' && (value.startsWith(DPAPI_PREFIX) || value.startsWith(FILE_VAULT_PREFIX));
}

export function protectSecret(plainText) {
  const text = String(plainText ?? '');
  if (!text) return '';
  if (fileVaultKey) {
    const iv = crypto.randomBytes(12); const cipher = crypto.createCipheriv('aes-256-gcm', fileVaultKey, iv);
    cipher.setAAD(Buffer.from('fufu-host-secret-v1', 'utf8')); const ciphertext = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]); const tag = cipher.getAuthTag();
    return FILE_VAULT_PREFIX + Buffer.concat([iv, tag, ciphertext]).toString('base64');
  }
  const payload = Buffer.from(text, 'utf8').toString('base64');
  return DPAPI_PREFIX + runProtected('protect', payload);
}

export function unprotectSecret(stored) {
  const value = String(stored ?? '').trim();
  if (!value) return '';
  if (value.startsWith(FILE_VAULT_PREFIX)) {
    if (!fileVaultKey) throw new Error('主机主密钥未加载：请检查 FUFU_MASTER_KEY_FILE 或数据卷 secrets/master.key');
    try {
      const raw = Buffer.from(value.slice(FILE_VAULT_PREFIX.length), 'base64'); if (raw.length < 29) throw new Error('密文过短');
      const iv = raw.subarray(0, 12); const tag = raw.subarray(12, 28); const ciphertext = raw.subarray(28);
      const decipher = crypto.createDecipheriv('aes-256-gcm', fileVaultKey, iv); decipher.setAAD(Buffer.from('fufu-host-secret-v1', 'utf8')); decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch { throw new Error('主密钥解密失败：密钥不匹配、密文损坏或被篡改'); }
  }
  if (!value.startsWith(DPAPI_PREFIX)) throw new Error(process.platform === 'win32' && !fileVaultKey ? '不是 DPAPI 加密格式' : '不是受支持的加密格式');
  const plainB64 = runProtected('unprotect', value.slice(DPAPI_PREFIX.length));
  return Buffer.from(plainB64, 'base64').toString('utf8');
}
