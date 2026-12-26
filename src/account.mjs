/**
 * 账户与邀请码的纯函数工具：用户名规则、scrypt 密码哈希、邀请码格式。
 * 密码/邀请码只在服务端处理，不写入日志或导出。
 */
import crypto from 'node:crypto';

// 通用发行版不绑定任何个人账户：可由部署者在首次初始化前通过环境变量指定。
export const DEFAULT_ADMIN_USERNAME = String(process.env.JINSHAN_DEFAULT_ADMIN_USERNAME || 'admin').trim() || 'admin';
export const DEFAULT_ADMIN_INITIAL_PASSWORD = String(process.env.JINSHAN_DEFAULT_ADMIN_PASSWORD || 'admin123456');
export const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export function normalizeUsername(value) {
  const username = String(value ?? '').normalize('NFKC').trim();
  if (username.length < 2 || username.length > 24) throw new Error('用户名长度应为 2–24 个字符。');
  if (!/^[\p{L}\p{N}_-]+$/u.test(username)) throw new Error('用户名只能包含中文、字母、数字、下划线或连字符。');
  return { username, usernameNorm: username.toLowerCase() };
}

export function validatePassword(password) {
  if (typeof password !== 'string') throw new Error('请输入密码。');
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`密码至少需要 ${PASSWORD_MIN_LENGTH} 个字符。`);
  if (password.length > PASSWORD_MAX_LENGTH) throw new Error(`密码不能超过 ${PASSWORD_MAX_LENGTH} 个字符。`);
  if (password.trim().length === 0) throw new Error('密码不能全是空格。');
  return password;
}

export function hashPassword(password) {
  validatePassword(password);
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export function verifyPassword(password, stored) {
  try {
    if (typeof password !== 'string' || typeof stored !== 'string') return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]), r = Number(parts[2]), p = Number(parts[3]);
    if (!Number.isInteger(N) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
    const salt = Buffer.from(parts[4], 'base64');
    const expected = Buffer.from(parts[5], 'base64');
    const actual = crypto.scryptSync(password, salt, expected.length, { N, r, p, maxmem: 128 * 1024 * 1024 });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateInviteCode() {
  const bytes = crypto.randomBytes(12);
  let raw = '';
  for (let i = 0; i < 12; i++) raw += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  return raw;
}

export function normalizeInviteCode(value) {
  return String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatInviteCode(raw) {
  const code = normalizeInviteCode(raw);
  return code.length === 12 ? `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}` : code;
}

export function publicAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    role: row.role || 'user',
    isAdmin: (row.role || 'user') === 'admin',
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
    lastLoginAt: row.last_login_at || null,
    totpEnabled: !!row.totp_enabled_at,
    disabledAt: row.disabled_at || null
  };
}
