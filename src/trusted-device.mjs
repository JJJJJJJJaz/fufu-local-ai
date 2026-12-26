/**
 * 管理员可信设备密码学基础（v0.8）。
 * 手机在 Android Keystore 生成不可导出 P-256 私钥，只上传 SPKI 公钥；
 * 登录时服务器发一次性短期挑战，手机以 SHA256withECDSA(DER) 签名，服务器只验公钥。
 * 本模块不保存/传输任何私钥，也不是硬件认证或第三方审计的替代。
 */
import crypto from 'node:crypto';
export const DEVICE_CHALLENGE_VERSION = 1;
export const DEVICE_CHALLENGE_TTL_MS = 2 * 60_000;
export const DEVICE_CLOCK_SKEW_MS = 30_000;

export function generateChallengeNonce() { return crypto.randomBytes(32).toString('base64url'); }
export function generateCredentialId() { return 'cred_' + crypto.randomBytes(12).toString('hex'); }

/** 只接受未压缩/SPKI DER 的 EC P-256 公钥；拒绝 RSA、Ed25519、私钥材料与畸形 DER。 */
export function validateDevicePublicKey(spkiBase64) {
  const text = String(spkiBase64 || '').replace(/\s+/g, '');
  if (!text || text.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) throw new Error('设备公钥必须是有效 Base64 SPKI');
  const der = Buffer.from(text, 'base64');
  if (der.length < 80 || der.length > 1024) throw new Error('设备公钥 DER 长度无效');
  let key;
  try { key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' }); } catch { throw new Error('设备公钥不是有效 X.509 SPKI'); }
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error('设备公钥只支持 EC P-256 (prime256v1)');
  const canonical = key.export({ type: 'spki', format: 'der' });
  if (!canonical.equals(der)) throw new Error('设备公钥 SPKI 编码不是规范 DER');
  return { base64: canonical.toString('base64'), sha256: crypto.createHash('sha256').update(canonical).digest('hex'), bytes: canonical.length };
}

/** 挑战载荷域分隔、绑定账户与凭证，避免把登录签名挪用于其他用途/账户。 */
export function deviceChallengePayload({ challengeId, nonce, accountId, credentialId, expiresAt }) {
  return Buffer.from(JSON.stringify({ v: DEVICE_CHALLENGE_VERSION, purpose: 'fufu-admin-device-login', challengeId, nonce, accountId, credentialId, expiresAt }), 'utf8');
}

/** 验证 Android Keystore SHA256withECDSA 输出（Node 默认接受 DER 签名）。 */
export function verifyDeviceSignature(spkiBase64, payload, signatureBase64) {
  const keyDer = Buffer.from(validateDevicePublicKey(spkiBase64).base64, 'base64');
  if (typeof signatureBase64 !== 'string' || signatureBase64.length > 2048) return false;
  let sig;
  try { sig = Buffer.from(signatureBase64.replace(/\s+/g, ''), 'base64'); } catch { return false; }
  if (sig.length < 64 || sig.length > 80) return false; // P-256 DER ECDSA 通常 70–72 字节，留编码余量。
  try { return crypto.verify('sha256', Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8'), crypto.createPublicKey({ key: keyDer, format: 'der', type: 'spki' }), sig); } catch { return false; }
}

/** 仅测试或 Node 模拟客户端使用；真实管理员私钥在手机 Keystore，不调用此函数进入服务端路径。 */
export function createSoftwareDeviceKeyPairForTest() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { spkiBase64: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), sign: (payload) => crypto.sign('sha256', Buffer.from(payload), privateKey).toString('base64') };
}
