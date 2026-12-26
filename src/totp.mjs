/** RFC 4226/6238 TOTP（HMAC-SHA1、30 秒、6 位）与高熵一次性恢复码。纯 Node，无第三方依赖。 */
import crypto from 'node:crypto';
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD = 30;
export const TOTP_DIGITS = 6;
export const TOTP_WINDOW = 1;

export function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) { value = (value << 8) | byte; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(text) {
  const s = String(text || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!s || !/^[A-Z2-7]+$/.test(s)) throw new Error('Base32 密钥无效');
  let bits = 0, value = 0; const out = [];
  for (const ch of s) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
export function hotp(secret, counter, digits = TOTP_DIGITS) {
  const key = typeof secret === 'string' ? base32Decode(secret) : secret;
  if (!Buffer.isBuffer(key) || !key.length) throw new Error('TOTP 密钥不能为空');
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', key).update(msg).digest();
  const off = mac[mac.length - 1] & 0x0f;
  const binary = ((mac[off] & 0x7f) << 24) | ((mac[off + 1] & 0xff) << 16) | ((mac[off + 2] & 0xff) << 8) | (mac[off + 3] & 0xff);
  return String(binary % (10 ** digits)).padStart(digits, '0');
}
export function totpAt(secret, now = Date.now()) { return hotp(secret, Math.floor(now / 1000 / TOTP_PERIOD)); }
/** 校验 +/-1 个时间步，并要求 counter 严格大于 lastCounter 防同码重放。 */
export function verifyTotp(secret, token, { now = Date.now(), lastCounter = -1, window = TOTP_WINDOW } = {}) {
  const code = String(token ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: 'format' };
  const current = Math.floor(now / 1000 / TOTP_PERIOD);
  for (let delta = -window; delta <= window; delta++) {
    const counter = current + delta;
    if (counter <= lastCounter) continue;
    const expected = hotp(secret, counter);
    if (crypto.timingSafeEqual(Buffer.from(code), Buffer.from(expected))) return { ok: true, counter, delta };
  }
  return { ok: false, reason: 'mismatch_or_replayed' };
}
export function otpauthUri({ secret, username, issuer = 'Fufu' }) {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(username)}`;
  return `otpauth://totp/${label}?secret=${encodeURIComponent(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD}`;
}
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const RECOVERY_CODE_LENGTH = 20;
export function normalizeRecoveryCode(text) { return String(text || '').normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function recoveryCode() {
  // 20 个字母表字符（每字符 32 种取值）≈ 100 位 CSPRNG 熵；用于抵御数据库泄露后的离线猜测。
  const bytes = crypto.randomBytes(RECOVERY_CODE_LENGTH); let s = '';
  for (const b of bytes) s += RECOVERY_ALPHABET[b & 31];
  return s.match(/.{1,4}/g).join('-');
}
const RECOVERY_V2_PREFIX = 'hmac-sha256:v1:';
/** 旧版 v0.5.x 的 12 字符/60 位恢复码快速哈希，只用于兼容验证一次性消费；新生成一律使用 v2。 */
export function legacyRecoveryHash(code) { return crypto.createHash('sha256').update(`fufu-recovery-v1:${normalizeRecoveryCode(code)}`).digest('hex'); }
export function recoveryHash(code, pepper) {
  if (!Buffer.isBuffer(pepper) || pepper.length < 32) throw new Error('恢复码 HMAC 密钥必须是至少 256 位的 Buffer');
  return RECOVERY_V2_PREFIX + crypto.createHmac('sha256', pepper).update(`fufu-recovery-v2:${normalizeRecoveryCode(code)}`).digest('hex');
}
export function generateRecoveryCodes(count = 10) { return Array.from({ length: count }, recoveryCode); }
export function hashRecoveryCodes(codes, pepper) { return codes.map((code) => recoveryHash(code, pepper)); }
export function recoveryHashFormat(hashes) {
  if (!Array.isArray(hashes) || !hashes.length) return 'none';
  const v2 = hashes.filter((h) => typeof h === 'string' && h.startsWith(RECOVERY_V2_PREFIX)).length;
  return v2 === hashes.length ? 'v2' : v2 === 0 ? 'legacy' : 'mixed';
}
export function verifyRecoveryCode(input, hashes, { pepper = null } = {}) {
  const norm = normalizeRecoveryCode(input);
  if (norm.length !== 12 && norm.length !== RECOVERY_CODE_LENGTH) return { ok: false, remaining: null };
  if (!Array.isArray(hashes) || !hashes.length) return { ok: false, remaining: null };
  const candidateV2 = norm.length === RECOVERY_CODE_LENGTH && Buffer.isBuffer(pepper) && pepper.length >= 32 ? recoveryHash(input, pepper) : null;
  const candidateLegacy = norm.length === 12 ? legacyRecoveryHash(input) : null;
  let index = -1;
  for (let i = 0; i < hashes.length; i++) {
    const stored = hashes[i];
    if (typeof stored !== 'string') continue;
    if (candidateV2 && stored.length === candidateV2.length && crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(candidateV2))) { index = i; break; }
    if (candidateLegacy && stored === candidateLegacy) { index = i; break; }
  }
  if (index < 0) return { ok: false, remaining: null };
  return { ok: true, remaining: hashes.filter((_, i) => i !== index) };
}
