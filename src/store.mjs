import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { hashPassword, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_INITIAL_PASSWORD } from './account.mjs';

function parseJson(value) {
  if (!value) return null;
  try { return JSON.parse(value); } catch { return null; }
}

export const SUPPORTED_SCHEMA_VERSION = 7;
export class Store {
  constructor(dataDir, options = {}) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.file = path.join(dataDir, 'jinshan.db');
    this.db = new DatabaseSync(this.file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    // 降级保护：读取数据库实际版本与迁移历史的最大值；旧程序写回较小的 user_version 也不会抹掉迁移历史。
    const rawUserVersion = Number(Object.values(this.db.prepare('PRAGMA user_version').get() || {})[0] || 0);
    let migrationMax = 0; const hasMigrations = this.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    if (Number(hasMigrations?.n || 0) > 0) migrationMax = Number(this.db.prepare('SELECT COALESCE(MAX(version),0) AS n FROM schema_migrations').get()?.n || 0);
    const observedVersion = Math.max(rawUserVersion, migrationMax);
    if (observedVersion > SUPPORTED_SCHEMA_VERSION) { try { this.db.close(); } catch { /* ignore */ } const err = new Error(`数据库 schema 版本 ${observedVersion} 高于当前程序支持的 ${SUPPORTED_SCHEMA_VERSION}；请使用更新版本，或停止主机并恢复升级前的加密备份。`); err.code = 'schema_too_new'; throw err; }
    // v0.7 认证限速持久化：只存带域哈希的键，跨重启累计；不含原始 IP/用户名。
    this.db.exec(`CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);`);
    // v0.11 生成任务持久化：部分文本节流快照，进程重启后由启动恢复标记中断，避免已生成内容全部丢失。
    this.db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS generation_jobs (
        id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, account_id TEXT NOT NULL, model_id TEXT NOT NULL,
        status TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', reasoning TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER,
        finish_reason TEXT, error_code TEXT, error_message TEXT, message_id INTEGER
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_generation_one_running ON generation_jobs(conversation_id) WHERE status = 'running';
      CREATE TABLE IF NOT EXISTS generation_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, kind TEXT NOT NULL, delta_text TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_generation_chunks_job ON generation_chunks(job_id, id);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (1, strftime('%s','now') * 1000);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (2, strftime('%s','now') * 1000);
      CREATE TABLE IF NOT EXISTS usage_daily (account_id TEXT NOT NULL, day TEXT NOT NULL, tokens INTEGER NOT NULL DEFAULT 0, reserved INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, estimated_tokens INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(account_id, day));
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (3, strftime('%s','now') * 1000);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (4, strftime('%s','now') * 1000);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (5, strftime('%s','now') * 1000);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (6, strftime('%s','now') * 1000);
      INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (7, strftime('%s','now') * 1000);
      PRAGMA user_version = 7;`);
    // v0.12 本地工作树 schema3 已存在 usage_daily；补充“估算用量”列，不丢已有账本。
    if (!this.db.prepare('PRAGMA table_info(usage_daily)').all().some((c) => c.name === 'estimated_tokens')) this.db.exec('ALTER TABLE usage_daily ADD COLUMN estimated_tokens INTEGER NOT NULL DEFAULT 0');
    const jobCols = new Set(this.db.prepare('PRAGMA table_info(generation_jobs)').all().map((c) => c.name));
    if (!jobCols.has('owner_instance_id')) this.db.exec('ALTER TABLE generation_jobs ADD COLUMN owner_instance_id TEXT');
    if (!jobCols.has('lease_until')) this.db.exec('ALTER TABLE generation_jobs ADD COLUMN lease_until INTEGER');
    // v0.8 管理员可信设备：仅存公钥与一次性挑战，绝无私钥/生物识别数据。设备删除随账户级联。
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS admin_trusted_credentials (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        public_key_spki TEXT NOT NULL,
        algorithm TEXT NOT NULL DEFAULT 'ECDSA-P256-SHA256',
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        revoked_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_admin_cred_account ON admin_trusted_credentials(account_id, revoked_at);
      CREATE TABLE IF NOT EXISTS admin_device_challenges (
        id TEXT PRIMARY KEY,
        credential_id TEXT NOT NULL REFERENCES admin_trusted_credentials(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL,
        nonce TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_admin_challenge_expiry ON admin_device_challenges(expires_at);
      CREATE TABLE IF NOT EXISTS admin_device_pairings (
        code_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        name_hint TEXT NOT NULL DEFAULT '',
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL);
    `);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_norm TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_login_at INTEGER,
        password_changed_at INTEGER,
        disabled_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS invitations (
        code TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        created_by_type TEXT NOT NULL,
        created_by_account_id TEXT,
        created_by_name TEXT NOT NULL DEFAULT '',
        machine_id TEXT NOT NULL DEFAULT '',
        used_at INTEGER,
        used_by_account_id TEXT,
        revoked_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS devices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER,
        account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL
      );
      CREATE TABLE IF NOT EXISTS pair_codes (
        code TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        used_by TEXT
      );
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        device_id TEXT,
        conversation_id TEXT,
        type TEXT NOT NULL,
        level TEXT NOT NULL DEFAULT 'info',
        message TEXT NOT NULL DEFAULT '',
        data_json TEXT
      );
    `);

    const tableNames = new Set(this.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name));
    const hadConversations = tableNames.has('conversations');
    let existing = hadConversations ? new Set(this.db.prepare('PRAGMA table_info(conversations)').all().map((c) => c.name)) : new Set();
    const summaryMigrations = [
      ['summary', "TEXT NOT NULL DEFAULT ''"],
      ['summary_until_id', 'INTEGER NOT NULL DEFAULT 0'],
      ['summary_updated_at', 'INTEGER'],
      ['summary_tokens', 'INTEGER NOT NULL DEFAULT 0'],
      ['compressed_count', 'INTEGER NOT NULL DEFAULT 0'],
      ['compression_calls', 'INTEGER NOT NULL DEFAULT 0'],
      ['compression_prompt_tokens', 'INTEGER NOT NULL DEFAULT 0'],
      ['compression_completion_tokens', 'INTEGER NOT NULL DEFAULT 0'],
      ['compression_total_tokens', 'INTEGER NOT NULL DEFAULT 0'],
      ['compression_cached_tokens', 'INTEGER NOT NULL DEFAULT 0']
    ];
    // 先把自动压缩旧列补齐，后续账户化重建时可原样复制全部原始对话。
    if (hadConversations) {
      for (const [name, type] of summaryMigrations) {
        if (!existing.has(name)) { this.db.exec(`ALTER TABLE conversations ADD COLUMN ${name} ${type}`); existing.add(name); }
      }
    }

    const deviceAuthCols = new Set(this.db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name));
    if (!deviceAuthCols.has('admin_credential_id')) this.db.exec('ALTER TABLE devices ADD COLUMN admin_credential_id TEXT');
    if (!deviceAuthCols.has('expires_at')) this.db.exec('ALTER TABLE devices ADD COLUMN expires_at INTEGER');
    const deviceCols = new Set(this.db.prepare('PRAGMA table_info(devices)').all().map((c) => c.name));
    if (!deviceCols.has('account_id')) this.db.exec('ALTER TABLE devices ADD COLUMN account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL');
    const inviteCols = new Set(this.db.prepare('PRAGMA table_info(invitations)').all().map((c) => c.name));
    if (!inviteCols.has('machine_id')) this.db.exec("ALTER TABLE invitations ADD COLUMN machine_id TEXT NOT NULL DEFAULT ''");

    // 默认管理员：仅在首次初始化（还没有任何账户）时按配置创建，密码只保存 scrypt 哈希。
    const accountCount = Number(this.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n);
    let defaultAdmin = this.db.prepare('SELECT * FROM accounts WHERE username_norm = ?').get(String(DEFAULT_ADMIN_USERNAME).toLowerCase()) || null;
    // v0.10：生产新库不再预置任何管理员凭据，必须由首次初始化接口创建。仅旧的自动化测试夹具显式 seedLegacyAdmin。
    // 直接 new Store 的历史迁移测试保留旧行为；生产 createGateway 始终显式传 seedLegacyAdmin:false（或自动化夹具 true）。
    if (accountCount === 0 && !defaultAdmin && options.seedLegacyAdmin !== false) {
      const now = Date.now();
      const adminId = `acct_${crypto.randomBytes(6).toString('hex')}`;
      this.db.prepare(`INSERT INTO accounts (id, username, username_norm, password_hash, role, created_at, updated_at, password_changed_at)
        VALUES (?, ?, ?, ?, 'admin', ?, ?, ?)`).run(adminId, DEFAULT_ADMIN_USERNAME, DEFAULT_ADMIN_USERNAME.toLowerCase(), hashPassword(DEFAULT_ADMIN_INITIAL_PASSWORD), now, now, now);
      defaultAdmin = this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(adminId);
    }

    if (!hadConversations) {
      this.#createConversationsTable('conversations');
    } else if (!existing.has('account_id')) {
      // 旧库没有账户维度：历史设备与历史对话无损归属默认管理员，不删除任何原始消息。
      // 同时把 device_id 改为可空 + ON DELETE SET NULL，使删除某台设备不再连带删除账户历史。
      if (defaultAdmin) this.db.prepare('UPDATE devices SET account_id = ? WHERE account_id IS NULL').run(defaultAdmin.id);
      const fallbackAccount = defaultAdmin?.id || null;
      this.db.exec('PRAGMA foreign_keys = OFF');
      this.db.exec('BEGIN IMMEDIATE');
      try {
        this.#createConversationsTable('conversations_account_migration');
        this.db.prepare(`
          INSERT INTO conversations_account_migration (
            id, account_id, device_id, title, model_id, created_at, updated_at, summary, summary_until_id, summary_updated_at, summary_tokens, compressed_count,
            compression_calls, compression_prompt_tokens, compression_completion_tokens, compression_total_tokens, compression_cached_tokens
          )
          SELECT c.id, COALESCE(d.account_id, ?), c.device_id, c.title, c.model_id, c.created_at, c.updated_at, c.summary, c.summary_until_id, c.summary_updated_at, c.summary_tokens, c.compressed_count,
            c.compression_calls, c.compression_prompt_tokens, c.compression_completion_tokens, c.compression_total_tokens, c.compression_cached_tokens
          FROM conversations c LEFT JOIN devices d ON d.id = c.device_id
        `).run(fallbackAccount);
        this.db.exec('DROP TABLE conversations');
        this.db.exec('ALTER TABLE conversations_account_migration RENAME TO conversations');
        this.db.exec('COMMIT');
      } catch (err) {
        try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
        this.db.exec('PRAGMA foreign_keys = ON');
        throw err;
      }
      this.db.exec('PRAGMA foreign_keys = ON');
    }

    if (defaultAdmin) {
      this.db.prepare('UPDATE devices SET account_id = ? WHERE account_id IS NULL').run(defaultAdmin.id);
      this.db.prepare('UPDATE conversations SET account_id = ? WHERE account_id IS NULL').run(defaultAdmin.id);
    }
    // v0.5 TOTP 两步验证：秘密仅存 DPAPI 密文，恢复码仅存 SHA-256；旧库无损补列。
    const accountSecurityCols = new Set(this.db.prepare('PRAGMA table_info(accounts)').all().map((c) => c.name));
    for (const [name, type] of [['totp_secret_enc', "TEXT NOT NULL DEFAULT ''"], ['totp_recovery_json', "TEXT NOT NULL DEFAULT '[]'"], ['totp_enabled_at', 'INTEGER'], ['totp_last_counter', 'INTEGER NOT NULL DEFAULT -1']]) {
      if (!accountSecurityCols.has(name)) this.db.exec(`ALTER TABLE accounts ADD COLUMN ${name} ${type}`);
    }
    // v0.3 前端会话管理：置顶、归档与助手预设。旧数据库无损补列。
    const managedConvCols = new Set(this.db.prepare('PRAGMA table_info(conversations)').all().map((c) => c.name));
    if (!managedConvCols.has('memory_revision')) this.db.exec('ALTER TABLE conversations ADD COLUMN memory_revision INTEGER NOT NULL DEFAULT 0');
    for (const [name, type] of [['pinned_at', 'INTEGER'], ['archived_at', 'INTEGER'], ['assistant_id', "TEXT NOT NULL DEFAULT ''"]]) {
      if (!managedConvCols.has(name)) this.db.exec(`ALTER TABLE conversations ADD COLUMN ${name} ${type}`);
    }
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        reasoning TEXT NOT NULL DEFAULT '',
        model_id TEXT,
        created_at INTEGER NOT NULL,
        elapsed_ms INTEGER,
        ttft_ms INTEGER,
        finish_reason TEXT,
        aborted INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        error_message TEXT,
        prompt_tokens INTEGER,
        completion_tokens INTEGER,
        total_tokens INTEGER,
        cached_tokens INTEGER,
        reasoning_tokens INTEGER,
        usage_json TEXT,
        images_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE INDEX IF NOT EXISTS idx_conversations_account ON conversations(account_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_conversations_device ON conversations(device_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, id);
      CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts DESC);
      CREATE INDEX IF NOT EXISTS idx_devices_account ON devices(account_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_invitations_created ON invitations(created_at DESC);
    `);
    const messageCols = new Set(this.db.prepare('PRAGMA table_info(messages)').all().map((c) => c.name));
    if (!messageCols.has('images_json')) this.db.exec("ALTER TABLE messages ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]'");
    this.db.exec(`CREATE TABLE IF NOT EXISTS image_tasks (id TEXT PRIMARY KEY, job_id TEXT, conversation_id TEXT NOT NULL, account_id TEXT NOT NULL, status TEXT NOT NULL, prompt TEXT NOT NULL DEFAULT '', negative_prompt TEXT NOT NULL DEFAULT '', aspect TEXT, seed INTEGER, width INTEGER, height INTEGER, comfy_prompt_id TEXT, file TEXT, mime TEXT, sha256 TEXT, bytes INTEGER, error_code TEXT, error_message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER); CREATE INDEX IF NOT EXISTS idx_image_tasks_job ON image_tasks(job_id, created_at);`);
  }

  #createConversationsTable(name) {
    this.db.exec(`
      CREATE TABLE ${name} (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        device_id TEXT REFERENCES devices(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        model_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        summary_until_id INTEGER NOT NULL DEFAULT 0,
        summary_updated_at INTEGER,
        summary_tokens INTEGER NOT NULL DEFAULT 0,
        compressed_count INTEGER NOT NULL DEFAULT 0,
        compression_calls INTEGER NOT NULL DEFAULT 0,
        compression_prompt_tokens INTEGER NOT NULL DEFAULT 0,
        compression_completion_tokens INTEGER NOT NULL DEFAULT 0,
        compression_total_tokens INTEGER NOT NULL DEFAULT 0,
        compression_cached_tokens INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  checkpoint() { try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA optimize;'); } catch { /* 退出收尾尽力而为 */ } }
  /** 只增用量账本，不受重新生成/删除消息影响；reserved 是并发准入预留，结算释放并累加实际用量。 */
  static usageDayKey(now = Date.now()) { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  getDailyUsage(accountId, day) { return this.db.prepare('SELECT tokens, reserved, estimated_tokens FROM usage_daily WHERE account_id = ? AND day = ?').get(accountId, day) || { tokens: 0, reserved: 0, estimated_tokens: 0 }; }
  reserveDailyUsage(accountId, day, amount, now = Date.now()) { this.db.prepare('INSERT INTO usage_daily(account_id,day,tokens,reserved,updated_at) VALUES (?,?,0,?,?) ON CONFLICT(account_id,day) DO UPDATE SET reserved = reserved + excluded.reserved, updated_at = excluded.updated_at').run(accountId, day, amount, now); }
  settleDailyUsage(accountId, day, reserved, actualTokens, now = Date.now(), estimatedTokens = 0) {
    const actual = Math.max(0, Math.floor(Number(actualTokens) || 0));
    // 兼容旧调用 true：表示整笔为估算；生产路径传具体估算部分tokens，真实usage与估算部分可混合结算。
    const estimated = typeof estimatedTokens === 'boolean' ? (estimatedTokens ? actual : 0) : Math.max(0, Math.min(actual, Math.floor(Number(estimatedTokens) || 0)));
    this.db.prepare('UPDATE usage_daily SET reserved = MAX(0, reserved - ?), tokens = tokens + ?, estimated_tokens = estimated_tokens + ?, updated_at = ? WHERE account_id = ? AND day = ?').run(reserved, actual, estimated, now, accountId, day);
  }
  /** 仅在新主机进程启动、确认无本进程活跃任务时调用：崩溃遗留的并发预留清零，已结算 tokens 不返还。 */
  releaseStaleUsageReservations(now = Date.now()) { return Number(this.db.prepare('UPDATE usage_daily SET reserved = 0, updated_at = ? WHERE reserved <> 0').run(now).changes || 0); }
  close() { try { this.checkpoint(); } catch { /* ignore */ } this.db.close(); }

  startGenerationJob({ id, conversationId, accountId, modelId, now, ownerId = null, leaseUntil = null }) {
    try { this.db.prepare("INSERT INTO generation_jobs(id,conversation_id,account_id,model_id,status,created_at,updated_at,owner_instance_id,lease_until) VALUES (?,?,?,?, 'running', ?, ?, ?, ?)").run(id, conversationId, accountId, modelId, now, now, ownerId, leaseUntil); return true; }
    catch (err) { if (/UNIQUE|constraint/i.test(String(err?.message || err))) return false; throw err; }
  }
  updateGenerationJob(id, { content, reasoning, now = Date.now() }) {
    this.db.prepare("UPDATE generation_jobs SET content = ?, reasoning = ?, updated_at = ? WHERE id = ? AND status = 'running'").run(content, reasoning, now, id);
  }
  appendGenerationChunk(jobId, kind, text, now = Date.now()) {
    if (!text) return false;
    this.db.prepare('INSERT INTO generation_chunks(job_id, kind, delta_text, created_at) VALUES (?, ?, ?, ?)').run(jobId, kind, text, now);
    this.db.prepare('UPDATE generation_jobs SET updated_at = ? WHERE id = ?').run(now, jobId); return true;
  }
  /** 独立于正文输出的租约续期：即使上游长时间思考无 chunk，活着的主机任务也不会被误回收。 */
  renewGenerationLeases(ownerId, now, leaseUntil) { return Number(this.db.prepare("UPDATE generation_jobs SET lease_until = ?, updated_at = ? WHERE status = 'running' AND owner_instance_id = ?").run(leaseUntil, now, ownerId).changes || 0); }
  getExpiredForeignJobs(ownerId, now) { return this.db.prepare("SELECT id FROM generation_jobs WHERE status = 'running' AND owner_instance_id IS NOT NULL AND owner_instance_id <> ? AND (lease_until IS NULL OR lease_until < ?)").all(ownerId, now); }
  getGenerationSnapshot(job) {
    const chunks = this.db.prepare('SELECT kind, delta_text FROM generation_chunks WHERE job_id = ? ORDER BY id').all(job.id);
    let content = ''; let reasoning = ''; for (const c of chunks) { if (c.kind === 'content') content += c.delta_text; else if (c.kind === 'reasoning') reasoning += c.delta_text; }
    // 兼容 v0.11.0 初版整段快照任务。
    if (!chunks.length) { content = job.content || ''; reasoning = job.reasoning || ''; }
    return { content, reasoning };
  }
  /** 运行中增量快照：仅返回 id > afterId 的新增块；nextCursor 是该任务已见最大块id。 */
  getGenerationDelta(job, afterId = 0) {
    const rows = this.db.prepare('SELECT id, kind, delta_text FROM generation_chunks WHERE job_id = ? AND id > ? ORDER BY id').all(job.id, afterId);
    let content = ''; let reasoning = ''; let nextCursor = afterId;
    for (const row of rows) { nextCursor = Math.max(nextCursor, Number(row.id)); if (row.kind === 'content') content += row.delta_text; else if (row.kind === 'reasoning') reasoning += row.delta_text; }
    return { content, reasoning, nextCursor, chunkCount: rows.length };
  }
  getGenerationCursor(job) { const row = this.db.prepare('SELECT COALESCE(MAX(id),0) AS cursor FROM generation_chunks WHERE job_id = ?').get(job.id); return Number(row?.cursor || 0); }
  finishGenerationJob(id, { status, finishReason = null, errorCode = null, errorMessage = null, messageId = null, now = Date.now(), ownerId = null }) {
    // 终态不再保留第二份回答正文：最终消息（或恢复占位）已经落库，chunks 同时清除。
    const result = ownerId ? this.db.prepare("UPDATE generation_jobs SET status = ?, finish_reason = ?, error_code = ?, error_message = ?, message_id = ?, updated_at = ?, completed_at = ?, content = '', reasoning = '' WHERE id = ? AND status = 'running' AND owner_instance_id = ?").run(status, finishReason, errorCode, errorMessage, messageId, now, now, id, ownerId) : this.db.prepare("UPDATE generation_jobs SET status = ?, finish_reason = ?, error_code = ?, error_message = ?, message_id = ?, updated_at = ?, completed_at = ?, content = '', reasoning = '' WHERE id = ? AND status = 'running'").run(status, finishReason, errorCode, errorMessage, messageId, now, now, id);
    const changed = Number(result.changes || 0);
    if (changed > 0) this.db.prepare('DELETE FROM generation_chunks WHERE job_id = ?').run(id);
    return changed;
  }
  ownsRunningGenerationJob(id, ownerId) { return !!this.db.prepare("SELECT 1 AS owned FROM generation_jobs WHERE id = ? AND status = 'running' AND owner_instance_id = ?").get(id, ownerId); }
  pruneGenerationJobs({ now = Date.now(), retentionMs = 7 * 24 * 60 * 60_000 } = {}) {
    const cutoff = now - Math.max(60_000, retentionMs);
    // 所有已登记终态都按 completed_at 过期清理，包括首次快照前中断、没有 message_id 的 interrupted/failed 行；running 永不清理。
    const old = this.db.prepare("SELECT id FROM generation_jobs WHERE status <> 'running' AND completed_at IS NOT NULL AND completed_at < ?").all(cutoff);
    if (!old.length) return 0;
    const delChunks = this.db.prepare('DELETE FROM generation_chunks WHERE job_id = ?'); const delJob = this.db.prepare("DELETE FROM generation_jobs WHERE id = ? AND status <> 'running'");
    this.db.exec('BEGIN IMMEDIATE'); try { for (const j of old) { delChunks.run(j.id); delJob.run(j.id); } this.db.exec('COMMIT'); } catch (err) { try { this.db.exec('ROLLBACK'); } catch {} throw err; } return old.length;
  }
  maintenance() {
    try { this.db.exec('PRAGMA optimize;'); const r = this.db.prepare('PRAGMA wal_checkpoint(PASSIVE)').get(); return r || true; } catch { return null; }
  }
  /** 仅在新进程启动时调用：将 last known partial 转成可显示的中断助手消息；已完成/已停任务不动。 */
  recoverInterruptedGenerations(now = Date.now(), expireForeignOwnerId = null) {
    if (!expireForeignOwnerId) this.releaseStaleUsageReservations(now);
    // 启动恢复(ownerId=null)：回收全部上一进程running；运行时看门狗：只回收明确属于其他owner且租约已过期的任务，当前实例即使暂时无输出也不会被误伤。
    const rows = expireForeignOwnerId ? this.db.prepare("SELECT * FROM generation_jobs WHERE status = 'running' AND owner_instance_id IS NOT NULL AND owner_instance_id <> ? AND (lease_until IS NULL OR lease_until < ?)").all(expireForeignOwnerId, now) : this.db.prepare("SELECT * FROM generation_jobs WHERE status = 'running'").all(); const recovered = [];
    for (const job of rows) {
      const existing = this.db.prepare('SELECT id FROM messages WHERE conversation_id = ? AND role = ? AND created_at >= ? ORDER BY id DESC LIMIT 1').get(job.conversation_id, 'assistant', job.created_at);
      const snapshot = this.getGenerationSnapshot(job); let messageId = existing?.id || null;
      // 首次快照前中断：仅记录 interrupted 元数据，不制造空白正常助手气泡；前端由 generation 快照接口显示中断状态。
      if (!messageId && (snapshot.content || snapshot.reasoning)) {
        const conv = this.getConversation(job.conversation_id);
        if (conv) {
          messageId = this.addMessage({ conversationId: job.conversation_id, role: 'assistant', content: snapshot.content, reasoning: snapshot.reasoning, modelId: job.model_id, now, elapsedMs: Math.max(0, now - job.created_at), finishReason: 'interrupted', aborted: true, errorCode: expireForeignOwnerId ? 'owner_lease_expired' : 'host_restarted', errorMessage: expireForeignOwnerId ? '生成任务所有者失联且租约已过期，已保留部分回答；可重新生成。' : '主机停止或重启，已保留中断前保存的部分回答；可重新生成。' });
          this.updateConversation(job.conversation_id, { updatedAt: now }, now);
        }
      }
      this.finishGenerationJob(job.id, { status: 'interrupted', finishReason: 'interrupted', errorCode: expireForeignOwnerId ? 'owner_lease_expired' : 'host_restarted', errorMessage: expireForeignOwnerId ? '生成任务所有者失联且租约已过期' : '主机停止或重启导致生成中断', messageId, now }); recovered.push(job.id);
    }
    return recovered;
  }

  // ---------- accounts / invitations / sessions ----------
  getDefaultAdmin() {
    return this.db.prepare('SELECT * FROM accounts WHERE username_norm = ?').get(String(DEFAULT_ADMIN_USERNAME).toLowerCase()) || this.db.prepare("SELECT * FROM accounts WHERE role = 'admin' ORDER BY created_at LIMIT 1").get() || null;
  }

  getAccount(id) {
    return this.db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) || null;
  }

  getAccountByUsernameNorm(usernameNorm) {
    return this.db.prepare('SELECT * FROM accounts WHERE username_norm = ?').get(String(usernameNorm || '').toLowerCase()) || null;
  }

  createAccount({ id, username, usernameNorm, passwordHash, role = 'user', now }) {
    this.db.prepare(`INSERT INTO accounts (id, username, username_norm, password_hash, role, created_at, updated_at, password_changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, username, String(usernameNorm || username).toLowerCase(), passwordHash, role, now, now, now);
    return this.getAccount(id);
  }

  listAccounts() {
    return this.db.prepare(`
      SELECT a.*,
        (SELECT COUNT(*) FROM devices d WHERE d.account_id = a.id AND d.revoked_at IS NULL) AS active_device_count,
        (SELECT COUNT(*) FROM devices d WHERE d.account_id = a.id) AS device_count,
        (SELECT COUNT(*) FROM conversations c WHERE c.account_id = a.id) AS conversation_count,
        (SELECT COALESCE(SUM(m.total_tokens), 0) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = a.id) AS total_tokens
      FROM accounts a ORDER BY CASE WHEN a.role = 'admin' THEN 0 ELSE 1 END, a.created_at ASC
    `).all();
  }
  countAccounts() { return Number(this.db.prepare('SELECT COUNT(*) AS n FROM accounts').get().n); }

  countActiveAdmins(excludeId = '') {
    return Number(this.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE role = 'admin' AND disabled_at IS NULL AND id <> ?").get(excludeId).n);
  }

  setAccountLastLogin(id, now) {
    this.db.prepare('UPDATE accounts SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, id);
  }

  updateAccountPassword(id, passwordHash, now) {
    const result = this.db.prepare('UPDATE accounts SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?').run(passwordHash, now, now, id);
    return result.changes > 0;
  }

  setTotpPending(id, { secretEnc, recoveryHashes, now }) {
    this.db.prepare("UPDATE accounts SET totp_secret_enc = ?, totp_recovery_json = ?, totp_enabled_at = NULL, totp_last_counter = -1, updated_at = ? WHERE id = ?").run(secretEnc, JSON.stringify(recoveryHashes), now, id);
    return this.getAccount(id);
  }

  checkRateLimit(key, limit, now = Date.now()) {
    const row = this.db.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?').get(key);
    if (!row || row.reset_at <= now) return { blocked: false, count: 0, retryAfterMs: 0 };
    return { blocked: Number(row.count) >= limit, count: Number(row.count), retryAfterMs: Math.max(0, Number(row.reset_at) - now) };
  }

  /** 原子累加一个固定窗口计数；供失败计数或需要计每次调用的资源使用。返回最新计数，不在此决定是否拒绝。 */
  recordRateLimit(key, windowMs, now = Date.now()) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?').get(key);
      let count, resetAt;
      if (!row || row.reset_at <= now) { count = 1; resetAt = now + windowMs; this.db.prepare('INSERT INTO rate_limits(key, count, reset_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at').run(key, count, resetAt); }
      else { count = Number(row.count) + 1; resetAt = Number(row.reset_at); this.db.prepare('UPDATE rate_limits SET count = ? WHERE key = ?').run(count, key); }
      if (Math.random() < 0.08) this.db.prepare('DELETE FROM rate_limits WHERE reset_at <= ?').run(now);
      this.db.exec('COMMIT');
      return { count, resetAt, retryAfterMs: Math.max(0, resetAt - now) };
    } catch (err) { try { this.db.exec('ROLLBACK'); } catch { /* ignore */ } throw err; }
  }

  clearRateLimit(key) { this.db.prepare('DELETE FROM rate_limits WHERE key = ?').run(key); }

  createAdminTrustedCredential({ id, accountId, name, publicKeySpki, algorithm = 'ECDSA-P256-SHA256', now }) {
    this.db.prepare('INSERT INTO admin_trusted_credentials(id, account_id, name, public_key_spki, algorithm, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, accountId, name, publicKeySpki, algorithm, now);
    return this.getAdminTrustedCredential(id);
  }

  getAdminTrustedCredential(id) { return this.db.prepare('SELECT * FROM admin_trusted_credentials WHERE id = ?').get(id) || null; }
  listAdminTrustedCredentials(accountId) { return this.db.prepare('SELECT id, account_id, name, algorithm, created_at, last_used_at, revoked_at FROM admin_trusted_credentials WHERE account_id = ? ORDER BY created_at DESC').all(accountId); }
  countActiveAdminTrustedCredentials(accountId) { return Number(this.db.prepare('SELECT COUNT(*) AS n FROM admin_trusted_credentials WHERE account_id = ? AND revoked_at IS NULL').get(accountId).n); }
  revokeAdminTrustedCredential(id, accountId, now) { return this.db.prepare('UPDATE admin_trusted_credentials SET revoked_at = ? WHERE id = ? AND account_id = ? AND revoked_at IS NULL').run(now, id, accountId).changes > 0; }
  touchAdminTrustedCredential(id, now) { this.db.prepare('UPDATE admin_trusted_credentials SET last_used_at = ? WHERE id = ?').run(now, id); }
  createAdminChallenge({ id, credentialId, accountId, nonce, expiresAt, now }) { this.db.prepare('INSERT INTO admin_device_challenges(id, credential_id, account_id, nonce, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, credentialId, accountId, nonce, expiresAt, now); return this.getAdminChallenge(id); }
  getAdminChallenge(id) { return this.db.prepare('SELECT * FROM admin_device_challenges WHERE id = ?').get(id) || null; }
  /** 原子消费：只有 used_at 为空且未过期的挑战可由一个请求成功标记。 */
  consumeAdminChallenge(id, now) { return this.db.prepare('UPDATE admin_device_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at >= ?').run(now, id, now).changes === 1; }
  pruneAdminChallenges(now) { this.db.prepare('DELETE FROM admin_device_challenges WHERE expires_at < ?').run(now); }
  createAdminPairing({ codeHash, accountId, nameHint = '', expiresAt, now }) { this.db.prepare('INSERT INTO admin_device_pairings(code_hash, account_id, name_hint, expires_at, created_at) VALUES (?, ?, ?, ?, ?)').run(codeHash, accountId, nameHint, expiresAt, now); }
  getAdminPairing(codeHash) { return this.db.prepare('SELECT * FROM admin_device_pairings WHERE code_hash = ?').get(codeHash) || null; }
  /** 原子消费一次性配对码：只有未用过且未过期才成功；并发/重放只能一个成功。 */
  consumeAdminPairing(codeHash, now) { return this.db.prepare('UPDATE admin_device_pairings SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at >= ?').run(now, codeHash, now).changes === 1; }
  revokeSessionsForAdminCredential(credentialId, now) { return this.db.prepare('UPDATE devices SET revoked_at = ? WHERE admin_credential_id = ? AND revoked_at IS NULL').run(now, credentialId).changes; }
  getSetting(key) { return this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? null; }
  setSetting(key, value, now = Date.now()) { this.db.prepare('INSERT INTO settings(key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').run(key, String(value), now); }

  enableTotp(id, { counter, now }) {
    const r = this.db.prepare('UPDATE accounts SET totp_enabled_at = ?, totp_last_counter = ?, updated_at = ? WHERE id = ? AND totp_secret_enc <> ?').run(now, counter, now, id, '');
    return r.changes > 0;
  }

  setTotpCounter(id, counter, now = Date.now()) {
    this.db.prepare('UPDATE accounts SET totp_last_counter = ?, updated_at = ? WHERE id = ?').run(counter, now, id);
  }

  setTotpRecoveryHashes(id, recoveryHashes, now = Date.now()) {
    this.db.prepare('UPDATE accounts SET totp_recovery_json = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(recoveryHashes), now, id);
  }

  disableTotp(id, now = Date.now()) {
    this.db.prepare("UPDATE accounts SET totp_secret_enc = '', totp_recovery_json = '[]', totp_enabled_at = NULL, totp_last_counter = -1, updated_at = ? WHERE id = ?").run(now, id);
  }

  updateAccountProfile(id, { username, usernameNorm, role, now }) {
    const sets = [];
    const params = [];
    if (username !== undefined) { sets.push('username = ?', 'username_norm = ?'); params.push(username, String(usernameNorm || username).toLowerCase()); }
    if (role !== undefined) { sets.push('role = ?'); params.push(role); }
    if (!sets.length) return this.getAccount(id);
    sets.push('updated_at = ?'); params.push(now ?? Date.now(), id);
    this.db.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`).run(...params);
    return this.getAccount(id);
  }

  /**
   * 永久删除账户及其私有数据（事务原子执行，不做软删除）。
   * - 该账户全部设备令牌立即消失，不能再通过旧 Bearer 访问；
   * - 该账户的对话、消息（含摘要/思考/部分回答）随外键级联删除；
   * - 该账户未使用的邀请码直接删除，已使用邀请码保留历史但抹去该账户关联；
   * - 与该账户设备/对话/accountId 关联的旧日志一并清除，仅保留调用方之后写入的脱敏删除审计。
   * 是否会删除最后一个管理员、手机管理员是否越权等策略由 API 层在调用前判定。
   */
  deleteAccount(accountId) {
    const account = this.getAccount(accountId);
    if (!account) return null;
    const one = (sql, ...params) => this.db.prepare(sql).get(...params);
    const counts = {
      devices: Number(one('SELECT COUNT(*) AS n FROM devices WHERE account_id = ?', accountId).n),
      activeDevices: Number(one('SELECT COUNT(*) AS n FROM devices WHERE account_id = ? AND revoked_at IS NULL', accountId).n),
      conversations: Number(one('SELECT COUNT(*) AS n FROM conversations WHERE account_id = ?', accountId).n),
      messages: Number(one('SELECT COUNT(*) AS n FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = ?', accountId).n)
    };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const tiedDevices = 'SELECT id FROM devices WHERE account_id = ?';
      const tiedConversations = 'SELECT id FROM conversations WHERE account_id = ?';
      const eventKey = `%"accountId":"${accountId}"%`;
      const inviteKey = `%"createdByAccountId":"${accountId}"%`;
      const eventsDeleted = this.db.prepare(`
        DELETE FROM events WHERE
          device_id IN (${tiedDevices}) OR conversation_id IN (${tiedConversations}) OR
          (data_json IS NOT NULL AND (data_json LIKE ? OR data_json LIKE ?))
      `).run(accountId, accountId, eventKey, inviteKey).changes;
      const removedInvites = this.db.prepare('DELETE FROM invitations WHERE created_by_account_id = ? AND used_by_account_id IS NULL').run(accountId).changes;
      const scrubbedCreator = this.db.prepare("UPDATE invitations SET created_by_account_id = NULL, created_by_name = '已删除账户' WHERE created_by_account_id = ?").run(accountId).changes;
      const scrubbedUser = this.db.prepare('UPDATE invitations SET used_by_account_id = NULL WHERE used_by_account_id = ?').run(accountId).changes;
      this.db.prepare(`DELETE FROM pair_codes WHERE used_by IN (${tiedDevices})`).run(accountId);
      const deletedChunks = this.db.prepare('DELETE FROM generation_chunks WHERE job_id IN (SELECT id FROM generation_jobs WHERE account_id = ?)').run(accountId).changes;
      const deletedJobs = this.db.prepare('DELETE FROM generation_jobs WHERE account_id = ?').run(accountId).changes;
      this.db.prepare('DELETE FROM usage_daily WHERE account_id = ?').run(accountId);
      const deletedDevices = this.db.prepare('DELETE FROM devices WHERE account_id = ?').run(accountId).changes;
      const deletedAccounts = this.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId).changes;
      if (deletedAccounts !== 1) throw new Error('account_delete_failed');
      this.db.exec('COMMIT');
      return {
        account,
        counts: {
          ...counts,
          devices: Number(deletedDevices),
          events: Number(eventsDeleted),
          unusedInvitations: Number(removedInvites),
          invitationReferences: Number(scrubbedCreator + scrubbedUser),
          generationJobs: Number(deletedJobs), generationChunks: Number(deletedChunks)
        }
      };
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  }

  createInvitation({ code, now, ttlMs, createdByType, createdByAccountId = null, createdByName = '', machineId = '' }) {
    this.db.prepare(`INSERT INTO invitations (code, created_at, expires_at, created_by_type, created_by_account_id, created_by_name, machine_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(code, now, now + ttlMs, createdByType, createdByAccountId, String(createdByName || '').slice(0, 80), machineId);
    return this.getInvitation(code);
  }

  getInvitation(code) {
    return this.db.prepare(`
      SELECT i.*, a.username AS used_by_username FROM invitations i LEFT JOIN accounts a ON a.id = i.used_by_account_id WHERE i.code = ?
    `).get(code) || null;
  }

  listInvitations(limit = 100) {
    const n = Math.min(500, Math.max(1, Number(limit) || 100));
    return this.db.prepare(`
      SELECT i.*, a.username AS used_by_username FROM invitations i LEFT JOIN accounts a ON a.id = i.used_by_account_id ORDER BY i.created_at DESC LIMIT ?
    `).all(n);
  }

  markInvitationUsed(code, accountId, now) {
    const result = this.db.prepare('UPDATE invitations SET used_at = ?, used_by_account_id = ? WHERE code = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at >= ?').run(now, accountId, code, now);
    return result.changes > 0;
  }

  revokeInvitation(code, now) {
    const result = this.db.prepare('UPDATE invitations SET revoked_at = ? WHERE code = ? AND used_at IS NULL AND revoked_at IS NULL').run(now, code);
    return result.changes > 0;
  }

  // ---------- pairing & devices ----------
  createPairCode(code, now, ttlMs) {
    this.db.prepare('DELETE FROM pair_codes WHERE expires_at < ? OR used_at IS NOT NULL').run(now - 60_000);
    this.db.prepare('INSERT INTO pair_codes (code, created_at, expires_at) VALUES (?, ?, ?)').run(code, now, now + ttlMs);
  }

  invalidateOpenPairCodes(now) {
    // 生成新二维码时让旧的未使用配对码立即失效，避免同时留下多张可用邀请。
    this.db.prepare('UPDATE pair_codes SET expires_at = ? WHERE used_at IS NULL AND expires_at > ?').run(now - 1, now);
  }

  getPairCode(code) {
    return this.db.prepare('SELECT * FROM pair_codes WHERE code = ?').get(code) || null;
  }

  markPairCodeUsed(code, deviceId, now) {
    this.db.prepare('UPDATE pair_codes SET used_at = ?, used_by = ? WHERE code = ?').run(now, deviceId, code);
  }

  createDevice({ id, name, tokenHash, now, accountId = null, adminCredentialId = null, expiresAt = null }) {
    this.db.prepare('INSERT INTO devices (id, name, token_hash, created_at, last_seen_at, account_id, admin_credential_id, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, name, tokenHash, now, now, accountId, adminCredentialId, expiresAt);
  }

  getDeviceByTokenHash(hash) {
    return this.db.prepare('SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL').get(hash) || null;
  }

  getSessionByTokenHash(hash) {
    return this.db.prepare(`
      SELECT d.id, d.name AS device_name, d.created_at AS device_created_at, d.last_seen_at AS device_last_seen_at, d.admin_credential_id, d.expires_at AS device_expires_at,
             a.id AS account_id, a.username AS account_username, a.role AS account_role, a.created_at AS account_created_at,
             a.last_login_at AS account_last_login_at, a.disabled_at AS account_disabled_at
      FROM devices d JOIN accounts a ON a.id = d.account_id
      WHERE d.token_hash = ? AND d.revoked_at IS NULL AND a.disabled_at IS NULL
    `).get(hash) || null;
  }

  getDevice(id) {
    return this.db.prepare('SELECT * FROM devices WHERE id = ?').get(id) || null;
  }

  touchDevice(id, now) {
    this.db.prepare('UPDATE devices SET last_seen_at = ? WHERE id = ?').run(now, id);
  }

  revokeDevice(id, now) {
    const result = this.db.prepare('UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(now, id);
    return result.changes > 0;
  }

  revokeDevicesForAccount(accountId, now) {
    return this.db.prepare('UPDATE devices SET revoked_at = ? WHERE account_id = ? AND revoked_at IS NULL').run(now, accountId).changes;
  }

  /** 彻底删除设备的登录会话记录；对话与记忆归账户所有，不随设备删除。 */
  deleteDevicePermanently(id) {
    const device = this.getDevice(id);
    if (!device) return null;
    const preservedConversations = Number(this.db.prepare('SELECT COUNT(*) AS n FROM conversations WHERE device_id = ?').get(id).n);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM devices WHERE id = ?').run(id);
      this.db.prepare('UPDATE events SET device_id = NULL WHERE device_id = ?').run(id);
      this.db.prepare('DELETE FROM pair_codes WHERE used_by = ?').run(id);
      this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
    return { device, deletedConversations: 0, deletedMessages: 0, preservedConversations };
  }

  listDevices() {
    return this.db.prepare(`
      SELECT d.id, d.name, d.created_at, d.last_seen_at, d.revoked_at, d.account_id,
             a.username AS account_username, a.role AS account_role,
             (SELECT COUNT(*) FROM conversations c WHERE c.account_id = d.account_id) AS conversation_count,
             (SELECT COALESCE(SUM(m.total_tokens), 0) FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE c.account_id = d.account_id) AS total_tokens
      FROM devices d LEFT JOIN accounts a ON a.id = d.account_id ORDER BY d.created_at DESC
    `).all();
  }

  // ---------- conversations ----------
  createConversation({ id, accountId, deviceId = null, title, modelId, assistantId = '', now }) {
    this.db.prepare('INSERT INTO conversations (id, account_id, device_id, title, model_id, assistant_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, accountId, deviceId, title, modelId, assistantId || '', now, now);
    return this.getConversation(id);
  }

  getConversation(id) {
    return this.db.prepare('SELECT * FROM conversations WHERE id = ?').get(id) || null;
  }

  getOwnedConversation(id, accountId) {
    return this.db.prepare('SELECT * FROM conversations WHERE id = ? AND account_id = ?').get(id, accountId) || null;
  }

  updateConversation(id, patch, now) {
    const sets = [];
    const params = [];
    if (patch.title !== undefined) { sets.push('title = ?'); params.push(patch.title); }
    if (patch.modelId !== undefined) { sets.push('model_id = ?'); params.push(patch.modelId); }
    if (patch.pinnedAt !== undefined) { sets.push('pinned_at = ?'); params.push(patch.pinnedAt); }
    if (patch.archivedAt !== undefined) { sets.push('archived_at = ?'); params.push(patch.archivedAt); }
    if (now !== undefined) { sets.push('updated_at = ?'); params.push(now); }
    if (!sets.length) return;
    params.push(id);
    this.db.prepare(`UPDATE conversations SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  updateConversationSummary(id, { summary, untilId, summaryTokens, compressedDelta, usage = null, now }) {
    this.db.prepare(`
      UPDATE conversations SET
        summary = ?, summary_until_id = ?, summary_updated_at = ?, summary_tokens = ?,
        compressed_count = compressed_count + ?, memory_revision = memory_revision + 1,
        compression_calls = compression_calls + 1,
        compression_prompt_tokens = compression_prompt_tokens + ?,
        compression_completion_tokens = compression_completion_tokens + ?,
        compression_total_tokens = compression_total_tokens + ?,
        compression_cached_tokens = compression_cached_tokens + ?,
        updated_at = ?
      WHERE id = ?
    `).run(
      summary, untilId, now, summaryTokens, compressedDelta,
      usage?.promptTokens ?? 0, usage?.completionTokens ?? 0, usage?.totalTokens ?? 0, usage?.cachedTokens ?? 0,
      now, id
    );
  }
  /** 管理员编辑当前会话记忆：只改摘要背景，原始消息与累计压缩统计不动。 */
  setConversationMemory(id, { summary, summaryTokens, now, expectedRevision = null }) {
    if (expectedRevision === null || expectedRevision === undefined) return this.db.prepare('UPDATE conversations SET summary = ?, summary_tokens = ?, summary_updated_at = ?, updated_at = ?, memory_revision = memory_revision + 1 WHERE id = ?').run(summary, summaryTokens, now, now, id).changes > 0;
    return this.db.prepare('UPDATE conversations SET summary = ?, summary_tokens = ?, summary_updated_at = ?, updated_at = ?, memory_revision = memory_revision + 1 WHERE id = ? AND memory_revision = ?').run(summary, summaryTokens, now, now, id, Number(expectedRevision)).changes > 0;
  }
  /** 清除摘要后 until_id 归零，下一轮重新使用全部原始消息；达到压缩阈值时再自动整理。 */
  clearConversationMemory(id, { now, expectedRevision = null }) {
    if (expectedRevision === null || expectedRevision === undefined) return this.db.prepare("UPDATE conversations SET summary = '', summary_until_id = 0, summary_tokens = 0, summary_updated_at = ?, compressed_count = 0, updated_at = ?, memory_revision = memory_revision + 1 WHERE id = ?").run(now, now, id).changes > 0;
    return this.db.prepare("UPDATE conversations SET summary = '', summary_until_id = 0, summary_tokens = 0, summary_updated_at = ?, compressed_count = 0, updated_at = ?, memory_revision = memory_revision + 1 WHERE id = ? AND memory_revision = ?").run(now, now, id, Number(expectedRevision)).changes > 0;
  }

  deleteConversation(id) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM generation_chunks WHERE job_id IN (SELECT id FROM generation_jobs WHERE conversation_id = ?)').run(id);
      this.db.prepare('DELETE FROM generation_jobs WHERE conversation_id = ?').run(id);
      const result = this.db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
      this.db.exec('COMMIT'); return result.changes > 0;
    } catch (err) { try { this.db.exec('ROLLBACK'); } catch { /* ignore */ } throw err; }
  }

  clearAllConversations() {
    const count = Number(this.db.prepare('SELECT COUNT(*) AS n FROM conversations').get().n);
    this.db.exec('BEGIN IMMEDIATE'); try { this.db.prepare('DELETE FROM generation_chunks').run(); this.db.prepare('DELETE FROM generation_jobs').run(); this.db.prepare('DELETE FROM conversations').run(); this.db.exec('COMMIT'); } catch (err) { try { this.db.exec('ROLLBACK'); } catch { /* ignore */ } throw err; }
    return count;
  }

  listConversations(accountId) {
    return this.db.prepare(`
      SELECT c.*,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT COALESCE(SUM(m.total_tokens), 0) FROM messages m WHERE m.conversation_id = c.id) AS total_tokens,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_preview
      FROM conversations c WHERE c.account_id = ? ORDER BY c.updated_at DESC
    `).all(accountId);
  }

  listAllConversations(query = '') {
    const q = `%${String(query).replace(/[%_]/g, '')}%`;
    return this.db.prepare(`
      SELECT c.*, a.username AS account_username, d.name AS device_name, d.revoked_at AS device_revoked_at,
        (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
        (SELECT COALESCE(SUM(m.total_tokens), 0) FROM messages m WHERE m.conversation_id = c.id) AS total_tokens,
        (SELECT COALESCE(SUM(m.cached_tokens), 0) FROM messages m WHERE m.conversation_id = c.id) AS cached_tokens,
        (SELECT m.content FROM messages m WHERE m.conversation_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_preview
      FROM conversations c LEFT JOIN devices d ON d.id = c.device_id LEFT JOIN accounts a ON a.id = c.account_id
      WHERE (? = '' OR c.title LIKE ? OR d.name LIKE ? OR a.username LIKE ? OR EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = c.id AND m.content LIKE ?))
      ORDER BY c.updated_at DESC LIMIT 300
    `).all(query, q, q, q, q);
  }

  // ---------- messages ----------
  addMessage({ conversationId, role, content = '', reasoning = '', modelId = null, now, elapsedMs = null, ttftMs = null, finishReason = null, aborted = false, errorCode = null, errorMessage = null, usage = null, images = [] }) {
    const result = this.db.prepare(`
      INSERT INTO messages (conversation_id, role, content, reasoning, model_id, created_at, elapsed_ms, ttft_ms, finish_reason, aborted, error_code, error_message,
        prompt_tokens, completion_tokens, total_tokens, cached_tokens, reasoning_tokens, usage_json, images_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      conversationId, role, content, reasoning, modelId, now, elapsedMs, ttftMs, finishReason, aborted ? 1 : 0, errorCode, errorMessage,
      usage?.promptTokens ?? null, usage?.completionTokens ?? null, usage?.totalTokens ?? null, usage?.cachedTokens ?? null, usage?.reasoningTokens ?? null,
      usage ? JSON.stringify(usage) : null, JSON.stringify(images || [])
    );
    return Number(result.lastInsertRowid);
  }

  getMessage(id) {
    return this.db.prepare('SELECT * FROM messages WHERE id = ?').get(id) || null;
  }

  getMessages(conversationId) {
    return this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id ASC').all(conversationId);
  }

  getMessagesAfter(conversationId, afterId = 0) {
    return this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND id > ? ORDER BY id ASC').all(conversationId, Number(afterId) || 0);
  }

  getLastMessage(conversationId) {
    return this.db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT 1').get(conversationId) || null;
  }

  deleteMessage(id) {
    this.db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  }

  // ---------- events / analytics ----------
  addEvent({ ts = Date.now(), deviceId = null, conversationId = null, type, level = 'info', message = '', data = null }) {
    this.db.prepare('INSERT INTO events (ts, device_id, conversation_id, type, level, message, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)').run(ts, deviceId, conversationId, type, level, String(message).slice(0, 2000), data ? JSON.stringify(data) : null);
  }

  listEvents(limit = 200) {
    const n = Math.min(1000, Math.max(1, Number(limit) || 200));
    return this.db.prepare(`
      SELECT e.*, d.name AS device_name FROM events e LEFT JOIN devices d ON d.id = e.device_id ORDER BY e.id DESC LIMIT ?
    `).all(n);
  }

  deleteEvent(id) {
    const result = this.db.prepare('DELETE FROM events WHERE id = ?').run(Number(id));
    return result.changes > 0;
  }

  clearEvents() {
    const count = Number(this.db.prepare('SELECT COUNT(*) AS n FROM events').get().n);
    this.db.prepare('DELETE FROM events').run();
    return count;
  }

  getOverview() {
    const one = (sql, ...params) => this.db.prepare(sql).get(...params);
    const accounts = one('SELECT COUNT(*) AS n FROM accounts').n;
    const devices = one('SELECT COUNT(*) AS n FROM devices WHERE revoked_at IS NULL').n;
    const revoked = one('SELECT COUNT(*) AS n FROM devices WHERE revoked_at IS NOT NULL').n;
    const conversations = one('SELECT COUNT(*) AS n FROM conversations').n;
    const messages = one("SELECT COUNT(*) AS n FROM messages WHERE role = 'user'").n;
    const usage = one(`
      SELECT COUNT(*) AS replies, COALESCE(SUM(prompt_tokens),0) AS prompt, COALESCE(SUM(completion_tokens),0) AS completion,
             COALESCE(SUM(total_tokens),0) AS total, COALESCE(SUM(cached_tokens),0) AS cached,
             COALESCE(SUM(reasoning_tokens),0) AS reasoning,
             COALESCE(AVG(CASE WHEN elapsed_ms > 0 THEN elapsed_ms END),0) AS avg_ms,
             COALESCE(AVG(CASE WHEN ttft_ms IS NOT NULL THEN ttft_ms END),0) AS avg_ttft
      FROM messages WHERE role = 'assistant' AND error_code IS NULL AND prompt_tokens IS NOT NULL
    `);
    const last = one("SELECT ts FROM events ORDER BY id DESC LIMIT 1");
    return { accounts, devices, revoked, conversations, messages, usage, lastActivityAt: last?.ts || null };
  }

  exportAll() {
    const accounts = this.db.prepare('SELECT id, username, role, created_at, updated_at, last_login_at, disabled_at FROM accounts ORDER BY created_at').all();
    const devices = this.db.prepare('SELECT id, name, account_id, created_at, last_seen_at, revoked_at FROM devices ORDER BY created_at').all();
    const conversations = this.db.prepare('SELECT * FROM conversations ORDER BY updated_at DESC').all();
    const messages = this.db.prepare('SELECT id, conversation_id, role, content, reasoning, model_id, created_at, elapsed_ms, ttft_ms, finish_reason, aborted, error_code, error_message, prompt_tokens, completion_tokens, total_tokens, cached_tokens, reasoning_tokens, usage_json FROM messages ORDER BY id').all();
    const events = this.db.prepare('SELECT * FROM events ORDER BY id').all();
    return { exportedAt: new Date().toISOString(), accounts, devices, conversations, messages, events };
  }
  createImageTask({ id, jobId = null, conversationId, accountId, prompt = '', negativePrompt = '', aspect = null, seed = null, width = null, height = null, now = Date.now() }) {
    this.db.prepare('INSERT INTO image_tasks(id,job_id,conversation_id,account_id,status,prompt,negative_prompt,aspect,seed,width,height,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, jobId, conversationId, accountId, 'submitting', prompt, negativePrompt, aspect, seed, width, height, now, now);
    return this.getImageTask(id);
  }
  getImageTask(id) { return this.db.prepare('SELECT * FROM image_tasks WHERE id = ?').get(id) || null; }
  updateImageTask(id, patch = {}) {
    const allowed = ['status', 'prompt', 'negative_prompt', 'aspect', 'seed', 'width', 'height', 'comfy_prompt_id', 'file', 'mime', 'sha256', 'bytes', 'error_code', 'error_message', 'completed_at'];
    const keys = Object.keys(patch).filter((k) => allowed.includes(k)); if (!keys.length) return this.getImageTask(id);
    const now = Date.now(); this.db.prepare(`UPDATE image_tasks SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => patch[k]), now, id); return this.getImageTask(id);
  }
}

export function publicMessage(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    conversationId: row.conversation_id,
    role: row.role,
    content: row.content || '',
    reasoning: row.reasoning || '',
    modelId: row.model_id || null,
    createdAt: row.created_at,
    elapsedMs: row.elapsed_ms,
    ttftMs: row.ttft_ms,
    finishReason: row.finish_reason,
    aborted: !!row.aborted,
    errorCode: row.error_code || null,
    errorMessage: row.error_message || null,
    usage: parseJson(row.usage_json),
    images: parseJson(row.images_json) || []
  };
}

export function publicConversation(row) {
  if (!row) return null;
  const compression = {
    calls: Number(row.compression_calls || 0),
    promptTokens: Number(row.compression_prompt_tokens || 0),
    completionTokens: Number(row.compression_completion_tokens || 0),
    totalTokens: Number(row.compression_total_tokens || 0),
    cachedTokens: Number(row.compression_cached_tokens || 0)
  };
  const memory = row.summary ? {
    summary: row.summary,
    untilId: Number(row.summary_until_id || 0),
    updatedAt: row.summary_updated_at || null,
    tokens: Number(row.summary_tokens || 0),
    compressedCount: Number(row.compressed_count || 0),
    compression
  } : {
    summary: '',
    untilId: 0,
    updatedAt: null,
    tokens: 0,
    compressedCount: Number(row.compressed_count || 0),
    compression
  };
  memory.revision = Number(row.memory_revision || 0);
  return {
    id: row.id,
    accountId: row.account_id || null,
    deviceId: row.device_id,
    title: row.title,
    modelId: row.model_id,
    assistantId: row.assistant_id || '',
    pinnedAt: row.pinned_at || null,
    archivedAt: row.archived_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    messageCount: row.message_count !== undefined ? Number(row.message_count) : undefined,
    totalTokens: row.total_tokens !== undefined ? Number(row.total_tokens) : undefined,
    cachedTokens: row.cached_tokens !== undefined ? Number(row.cached_tokens) : undefined,
    lastPreview: row.last_preview || '',
    memory
  };
}
