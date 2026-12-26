#!/usr/bin/env node
/**
 * 离线恢复芙芙备份（先停止网关/托盘退出）。
 * 用法：node scripts/fufu-restore.mjs --data-dir=<数据目录> --backup=<备份文件> --yes
 * 本机加密备份自动使用原数据目录的 DPAPI 密钥；口令导出备份通过环境变量 FUFU_BACKUP_PASSPHRASE 提供口令（避免出现在命令历史）。
 * 恢复前自动把当前数据另存为 pre-restore-*.tar.gz；校验失败或仍在运行时不会改动当前数据。
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { restoreBackup, inspectBackup } from '../src/backup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.replace(/^--/, ''), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
try {
  const dataDir = path.resolve(args['data-dir'] || process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || path.join(ROOT, 'data'));
  if (!args.backup) throw new Error('必须指定 --backup=<备份.tar.gz 路径>');
  const archive = path.resolve(args.backup);
  const passphrase = process.env.FUFU_BACKUP_PASSPHRASE || null;
  const info = inspectBackup(archive, { passphrase });
  console.log(`待恢复备份：${path.basename(archive)} · ${info.manifest.kind} · ${info.manifest.createdAt} · appVersion=${info.manifest.appVersion} · 条目 ${info.manifest.entries.map((e) => e.name).join(', ')}`);
  if (args.yes !== '1') throw new Error('恢复会替换当前数据库/配置。请确认已停止芙芙，然后加 --yes 再执行。');
  const res = restoreBackup(dataDir, archive, { confirm: true, passphrase });
  console.log(`恢复成功：${res.restored.join(', ')} → ${dataDir}`);
  console.log(`恢复前安全快照：${res.safetyBackup || '（此前无数据）'}`);
  console.log(`加密：${res.encrypted ? (res.encryptionMode === 'passphrase' ? '口令加密 + GCM 完整性认证' : '本机 DPAPI 密钥加密 + GCM 完整性认证') : '旧版明文归档（兼容读取，建议重新备份）'}`);
  if (res.compatibility?.totpAccountsNeedingReset?.length) console.log(`⚠ 跨电脑/Windows 用户兼容性：账户 ${res.compatibility.totpAccountsNeedingReset.join('、')} 的 TOTP 密钥由旧电脑 DPAPI 保护，无法在新环境解密。请在本机新控制台重置该账户密码（会清除 TOTP 与旧会话），登录后重新绑定验证器。未自动关闭 MFA。`);
  console.log('现在可以重新启动芙芙。跨电脑恢复时：SQLite 聊天记录保留；模型 API Key 的 DPAPI 密文无法在新电脑解密，请在控制台重新填写；管理员登录密码是数据库中的 scrypt 哈希可继续使用，电脑控制台管理密钥会在新电脑重新生成。');
} catch (err) { console.error('[fufu-restore] FAILED:', err?.message || err); process.exitCode = 1; }
