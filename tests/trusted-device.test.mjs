import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateDevicePublicKey, deviceChallengePayload, verifyDeviceSignature, createSoftwareDeviceKeyPairForTest, generateChallengeNonce } from '../src/trusted-device.mjs';
import { Store } from '../src/store.mjs';

const TMP = path.join(os.tmpdir(), `fufu-trusted-device-${Date.now()}-${process.pid}`);
fs.mkdirSync(TMP, { recursive: true });
test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ } });

test('可信设备密码学基础：只接受规范 EC P-256 SPKI 公钥；签名绑定用途/账户/凭证/挑战/nonce/过期时间，篡改任一字段或错误密钥失败', () => {
  const phone = createSoftwareDeviceKeyPairForTest(); const other = createSoftwareDeviceKeyPairForTest();
  const key = validateDevicePublicKey(phone.spkiBase64); assert.equal(key.bytes, 91); assert.match(key.sha256, /^[a-f0-9]{64}$/);
  const fields = { challengeId: 'ch_1', nonce: generateChallengeNonce(), accountId: 'acct_admin', credentialId: 'cred_phone', expiresAt: Date.now() + 120000 };
  const payload = deviceChallengePayload(fields); const signature = phone.sign(payload);
  assert.equal(verifyDeviceSignature(phone.spkiBase64, payload, signature), true);
  assert.equal(verifyDeviceSignature(other.spkiBase64, payload, signature), false, '别的设备私钥不能冒用公钥');
  for (const [k, v] of [['accountId', 'acct_other'], ['credentialId', 'cred_other'], ['nonce', 'changed'], ['expiresAt', fields.expiresAt + 1]]) assert.equal(verifyDeviceSignature(phone.spkiBase64, deviceChallengePayload({ ...fields, [k]: v }), signature), false, `篡改 ${k} 必须失败`);
  assert.equal(verifyDeviceSignature(phone.spkiBase64, Buffer.from(JSON.stringify({ ...JSON.parse(payload.toString('utf8')), purpose: 'other' }), 'utf8'), signature), false, '篡改 purpose 必须失败');
  const raw = Buffer.from(payload.toString('utf8')).toString('base64');
  assert.equal(verifyDeviceSignature(phone.spkiBase64, raw, signature), false, '签名不覆盖原文时不能通过');
  assert.equal(verifyDeviceSignature(phone.spkiBase64, payload, 'AAAA'), false);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' });
  assert.throws(() => validateDevicePublicKey(rsa.toString('base64')), /只支持 EC P-256/);
  assert.throws(() => validateDevicePublicKey('not-base64!!'), /有效 Base64/);
  const der = Buffer.from(phone.spkiBase64, 'base64'); der[der.length - 1] ^= 1; assert.throws(() => validateDevicePublicKey(der.toString('base64')), /EC P-256|规范|SPKI|DER/);
  assert.throws(() => validateDevicePublicKey(''), /SPKI/);
});

test('可信设备存储：只持久化公钥元数据；一次性挑战可原子消费一次；撤销设备不删除审计行并阻止新挑战，账户级联删除凭证', () => {
  const store = new Store(path.join(TMP, 'data'));
  try {
    const admin = store.getDefaultAdmin(); const now = Date.now(); const phone = createSoftwareDeviceKeyPairForTest();
    const cred = store.createAdminTrustedCredential({ id: 'cred_test', accountId: admin.id, name: '我的手机', publicKeySpki: validateDevicePublicKey(phone.spkiBase64).base64, now });
    assert.equal(cred.algorithm, 'ECDSA-P256-SHA256'); assert.equal(cred.revoked_at, null);
    const cols = store.db.prepare('PRAGMA table_info(admin_trusted_credentials)').all().map((c) => c.name); assert.ok(!cols.some((c) => /private|secret|password|biometric/i.test(c)), '凭证表无私有材料字段');
    const rawRow = JSON.stringify(store.db.prepare('SELECT * FROM admin_trusted_credentials').all()); assert.ok(!rawRow.includes('PRIVATE KEY'));
    assert.equal(store.countActiveAdminTrustedCredentials(admin.id), 1);
    const expiresAt = now + 120000; store.createAdminChallenge({ id: 'ch_test', credentialId: cred.id, accountId: admin.id, nonce: generateChallengeNonce(), expiresAt, now });
    assert.equal(store.consumeAdminChallenge('ch_test', now + 10), true); assert.equal(store.consumeAdminChallenge('ch_test', now + 11), false, '重放挑战不可再次消费');
    store.createAdminChallenge({ id: 'ch_expired', credentialId: cred.id, accountId: admin.id, nonce: generateChallengeNonce(), expiresAt: now - 1, now: now - 1000 }); assert.equal(store.consumeAdminChallenge('ch_expired', now), false, '过期挑战不可消费');
    assert.equal(store.revokeAdminTrustedCredential(cred.id, 'acct_wrong', now), false, '其他账户不能撤销管理员设备'); assert.equal(store.getAdminTrustedCredential(cred.id).revoked_at, null);
    assert.equal(store.revokeAdminTrustedCredential(cred.id, admin.id, now), true); assert.equal(store.countActiveAdminTrustedCredentials(admin.id), 0); assert.equal(store.revokeAdminTrustedCredential(cred.id, admin.id, now), false);
    assert.ok(store.getAdminTrustedCredential(cred.id).revoked_at, '撤销保留审计记录');
    store.touchAdminTrustedCredential(cred.id, now + 99); assert.equal(store.getAdminTrustedCredential(cred.id).last_used_at, now + 99);
    const second = store.createAdminTrustedCredential({ id: 'cred_delete_me', accountId: admin.id, name: '备用手机', publicKeySpki: validateDevicePublicKey(createSoftwareDeviceKeyPairForTest().spkiBase64).base64, now });
    store.createAdminChallenge({ id: 'ch_cascade', credentialId: second.id, accountId: admin.id, nonce: generateChallengeNonce(), expiresAt, now });
    store.deleteAccount(admin.id); assert.equal(store.getAdminTrustedCredential(second.id), null); assert.equal(store.getAdminChallenge('ch_cascade'), null, '账户删除级联清除设备与挑战，不保留可用密钥');
  } finally { store.close(); }
});
