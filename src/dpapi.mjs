/**
 * Windows DPAPI 本地密钥保护（CurrentUser 作用域）。
 * 密文只能由同一 Windows 用户解密；明文只通过 stdin 传给 PowerShell，不出现在命令行参数中。
 */
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const DPAPI_PREFIX = 'dpapi:v1:';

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
  return typeof value === 'string' && value.startsWith(DPAPI_PREFIX);
}

export function protectSecret(plainText) {
  const text = String(plainText ?? '');
  if (!text) return '';
  const payload = Buffer.from(text, 'utf8').toString('base64');
  return DPAPI_PREFIX + runProtected('protect', payload);
}

export function unprotectSecret(stored) {
  const value = String(stored ?? '').trim();
  if (!value) return '';
  if (!isProtectedSecret(value)) throw new Error('不是 DPAPI 加密格式');
  const plainB64 = runProtected('unprotect', value.slice(DPAPI_PREFIX.length));
  return Buffer.from(plainB64, 'base64').toString('utf8');
}
