#!/usr/bin/env node
/** 离线创建芙芙备份（也可在电脑控制台点击创建）。用法：node scripts/fufu-backup.mjs --data-dir=<数据目录> */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBackup, listBackups, backupDir } from '../src/backup.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).map((a) => { const i = a.indexOf('='); return i < 0 ? [a.replace(/^--/, ''), '1'] : [a.slice(2, i), a.slice(i + 1)]; }));
try {
  const dataDir = path.resolve(args['data-dir'] || process.env.FUFU_DATA_DIR || process.env.JINSHAN_DATA_DIR || path.join(ROOT, 'data'));
  if (args.list === '1') {
    const rows = listBackups(dataDir); console.log(`备份目录：${backupDir(dataDir)}，共 ${rows.length} 个`);
    for (const r of rows) console.log(`  ${r.name}  ${r.size} bytes  ${new Date(r.modifiedAt).toISOString()}  [${r.kind}]`);
  } else {
    const b = createBackup(dataDir, { kind: 'manual', label: args.label || '' });
    console.log(`已创建一致性备份：${b.name}`); console.log(`  大小：${b.size} bytes`); console.log(`  SHA-256：${b.sha256}`); console.log(`  位置：${backupDir(dataDir)}`); console.log('  ⚠ 备份含聊天数据库明文与 DPAPI 密文，不上传、不加密，请放在受保护的位置。');
  }
} catch (err) { console.error('[fufu-backup] FAILED:', err?.message || err); process.exitCode = 1; }
