import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { protectSecret, unprotectSecret, configureSecretStore } from './dpapi.mjs';

export const APP_NAME = '芙芙';
export const APP_ID = 'fufu-local-ai';
export const VERSION = '0.12.10';
export const DEFAULT_LOCAL_MODEL = 'local-model';
export const DEFAULT_LOCAL_BASE = 'http://127.0.0.1:8080/v1';

export function randomId(prefix, bytes = 6) {
  return `${prefix}_${crypto.randomBytes(bytes).toString('hex')}`;
}

export function defaultConfig() {
  return {
    version: 1,
    serverName: '芙芙主机',
    publicUrl: '',
    onboarding: { version: 1, completedAt: null },
    models: [
      {
        id: 'local_default',
        name: '本地模型',
        kind: 'local',
        baseUrl: DEFAULT_LOCAL_BASE,
        apiKey: '',
        model: DEFAULT_LOCAL_MODEL,
        contextWindow: 32768,
        maxTokens: 8192,
        temperature: 0.7,
        topP: 0.8,
        enabled: true,
        isDefault: true,
        reasoning: true,
        autoCompress: true,
        compressThreshold: 0.65,
        compressRecentTokens: 12288,
        summaryMaxTokens: 2048,
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
    ]
  };
}

function cleanString(v, max = 300) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function clampNumber(v, fallback, min, max) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeBaseUrl(value) {
  const raw = cleanString(value, 500);
  if (!raw) throw new Error('模型地址不能为空');
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('模型地址不是有效的 URL');
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('模型地址只支持 http:// 或 https://');
  if (!u.pathname.endsWith('/')) u.pathname += '/';
  return u.toString();
}

export class ConfigStore {
  constructor(dataDir, env = process.env) {
    this.dataDir = dataDir;
    this.env = env;
    configureSecretStore(dataDir, env);
    this.file = path.join(dataDir, 'config.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.config = this.#load();
  }

  #load() {
    if (!fs.existsSync(this.file)) {
      const fresh = defaultConfig();
      this.config = fresh;
      this.save();
      return fresh;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const fresh = defaultConfig();
      const hadOnboarding = !!(parsed.onboarding && typeof parsed.onboarding === 'object');
      const merged = { ...fresh, ...parsed, onboarding: hadOnboarding ? { ...fresh.onboarding, ...parsed.onboarding } : { version: 1, completedAt: Date.now() } };
      let migrated = !hadOnboarding;
      if (Array.isArray(parsed.models)) {
        merged.models = parsed.models.map((raw) => {
          const m = {
            autoCompress: true, compressThreshold: 0.65, compressRecentTokens: 12288, summaryMaxTokens: 2048, ...raw
          };
          const encrypted = raw.apiKeyEnc;
          delete m.apiKeyEnc;
          delete m.apiKeyError;
          if (typeof encrypted === 'string' && encrypted) {
            try {
              m.apiKey = unprotectSecret(encrypted);
            } catch (err) {
              m.apiKey = '';
              m.apiKeyError = `密钥解密失败：${err?.message || '请确认主密钥文件/原 Windows 用户可用'}；请在主机控制台重新填写密钥`;
            }
          } else if (typeof raw.apiKey === 'string' && raw.apiKey) {
            // 旧版明文密钥：加载到内存后立刻用 DPAPI 重写磁盘文件，明文不落新文件。
            m.apiKey = raw.apiKey;
            migrated = true;
          } else {
            m.apiKey = '';
          }
          return m;
        });
      }
      this.config = merged;
      if (migrated) this.save();
      return merged;
    } catch (err) {
      throw new Error(`无法读取配置文件 ${this.file}: ${err.message}`);
    }
  }

  save() {
    // 落盘前把内存中的明文 API Key 换成 DPAPI 密文；内存对象保留明文供本进程调用模型。
    const disk = {
      ...this.config,
      models: this.config.models.map((m) => {
        const out = { ...m };
        delete out.apiKey;
        delete out.apiKeyEnc;
        delete out.apiKeyError;
        if (m.apiKey) out.apiKeyEnc = protectSecret(m.apiKey);
        return out;
      })
    };
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(disk, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  get serverName() {
    return this.config.serverName || '芙芙主机';
  }

  get publicUrl() {
    return this.config.publicUrl || '';
  }

  get onboardingCompletedAt() {
    return this.config.onboarding?.completedAt || null;
  }

  completeOnboarding(now = Date.now()) {
    if (!this.config.onboarding || typeof this.config.onboarding !== 'object') this.config.onboarding = { version: 1 };
    if (!this.config.onboarding.completedAt) this.config.onboarding.completedAt = now;
    this.save();
    return this.onboardingCompletedAt;
  }

  updateSettings(input) {
    if (input.serverName !== undefined) {
      const name = cleanString(input.serverName, 40);
      if (!name) throw new Error('主机名称不能为空');
      this.config.serverName = name;
    }
    if (input.publicUrl !== undefined) {
      const raw = cleanString(input.publicUrl, 500).replace(/\/+$/, '');
      if (raw) {
        let u;
        try {
          u = new URL(raw);
        } catch {
          throw new Error('手机访问地址不是有效的 URL');
        }
        if (!['http:', 'https:'].includes(u.protocol)) throw new Error('手机访问地址只支持 http:// 或 https://');
        if (u.search || u.hash) throw new Error('手机访问地址不要包含 ? 或 # 参数');
        this.config.publicUrl = u.origin + (u.pathname === '/' ? '' : u.pathname.replace(/\/+$/, ''));
      } else {
        this.config.publicUrl = '';
      }
    }
    this.save();
  }

  listModels() {
    return this.config.models;
  }

  getModel(id) {
    return this.config.models.find((m) => m.id === id) || null;
  }

  getEnabledModel(id) {
    const model = id ? this.getModel(id) : null;
    if (model && model.enabled) return model;
    if (id) return null;
    return this.config.models.find((m) => m.enabled && m.isDefault) || this.config.models.find((m) => m.enabled) || null;
  }

  resolveApiKey(model) {
    if (model.apiKey) return model.apiKey;
    if (model.kind === 'local') return this.env.QWEN_API_KEY || this.env.LOCAL_MODEL_API_KEY || '';
    if (model.apiKeyEnv) return this.env[model.apiKeyEnv] || '';
    return '';
  }

  toPublic(model) {
    return {
      id: model.id,
      name: model.name,
      kind: model.kind || 'thirdparty',
      model: model.model,
      contextWindow: Number(model.contextWindow) || 32768,
      maxTokens: Number(model.maxTokens) || 16384,
      reasoning: model.reasoning !== false,
      thinkingControl: model.thinkingControl || '',
      autoCompress: model.autoCompress !== false,
      compressThreshold: Number(model.compressThreshold) || 0.65,
      isDefault: !!model.isDefault,
      enabled: !!model.enabled
    };
  }

  toPublicList() {
    return this.config.models.filter((m) => m.enabled).map((m) => this.toPublic(m));
  }

  toAdmin(model) {
    const { apiKey, ...rest } = model;
    return { ...rest, hasApiKey: !!this.resolveApiKey(model), apiKeySource: apiKey ? 'stored' : (this.resolveApiKey(model) ? 'env' : 'none') };
  }

  toAdminList() {
    return this.config.models.map((m) => this.toAdmin(m));
  }

  #validateInput(input, existing = null) {
    const name = cleanString(input.name ?? existing?.name, 60);
    if (!name) throw new Error('模型显示名称不能为空');
    const baseUrl = normalizeBaseUrl(input.baseUrl ?? existing?.baseUrl);
    const modelName = cleanString(input.model ?? existing?.model, 200);
    if (!modelName) throw new Error('上游模型 ID 不能为空');
    const kind = input.kind === 'thirdparty' || input.kind === 'local' ? input.kind : (existing?.kind || 'thirdparty');
    const contextWindow = Math.round(clampNumber(input.contextWindow ?? existing?.contextWindow, 32768, 512, 10_000_000));
    const maxTokens = Math.round(clampNumber(input.maxTokens ?? existing?.maxTokens, 16384, 1, Math.min(contextWindow, 1_000_000)));
    const temperature = clampNumber(input.temperature ?? existing?.temperature, 0.7, 0, 2);
    const topP = clampNumber(input.topP ?? existing?.topP, 0.8, 0, 1);
    const enabled = input.enabled === undefined ? (existing ? !!existing.enabled : true) : !!input.enabled;
    const isDefault = input.isDefault === undefined ? (existing ? !!existing.isDefault : false) : !!input.isDefault;
    const reasoning = input.reasoning === undefined ? (existing ? existing.reasoning !== false : true) : !!input.reasoning;
    const thinkingControl = input.thinkingControl === undefined ? (existing?.thinkingControl || '') : String(input.thinkingControl || ''); if (!['', 'enable_thinking', 'reasoning_effort'].includes(thinkingControl)) throw new Error('thinkingControl 仅支持空、enable_thinking 或 reasoning_effort');
    const streamOptions = input.streamOptions === undefined ? (existing ? existing.streamOptions !== false : true) : !!input.streamOptions;
    const autoCompress = input.autoCompress === undefined ? (existing ? existing.autoCompress !== false : true) : !!input.autoCompress;
    const compressThreshold = clampNumber(input.compressThreshold ?? existing?.compressThreshold, 0.65, 0.3, 0.9);
    const compressRecentTokens = Math.round(clampNumber(input.compressRecentTokens ?? existing?.compressRecentTokens, 12288, 256, 1_000_000));
    const summaryMaxTokens = Math.round(clampNumber(input.summaryMaxTokens ?? existing?.summaryMaxTokens, 2048, 256, 8192));
    const apiKeyEnv = cleanString(input.apiKeyEnv ?? existing?.apiKeyEnv, 80).replace(/[^A-Za-z0-9_]/g, '');
    let apiKey = existing?.apiKey || '';
    if (typeof input.apiKey === 'string' && input.apiKey.trim()) apiKey = input.apiKey.trim();
    if (input.clearApiKey === true) apiKey = '';
    return { name, baseUrl, model: modelName, kind, contextWindow, maxTokens, temperature, topP, enabled, isDefault, reasoning, thinkingControl, streamOptions, autoCompress, compressThreshold, compressRecentTokens, summaryMaxTokens, apiKeyEnv, apiKey };
  }

  addModel(input) {
    const data = this.#validateInput(input);
    const now = Date.now();
    const model = { id: randomId('m', 5), ...data, createdAt: now, updatedAt: now };
    if (this.config.models.length === 0) model.isDefault = true;
    if (model.isDefault) this.config.models.forEach((m) => { m.isDefault = false; });
    this.config.models.push(model);
    this.save();
    return model;
  }

  updateModel(id, input) {
    const existing = this.getModel(id);
    if (!existing) return null;
    const data = this.#validateInput(input, existing);
    Object.assign(existing, data, { updatedAt: Date.now() });
    if (existing.isDefault) this.config.models.forEach((m) => { if (m.id !== existing.id) m.isDefault = false; });
    if (!this.config.models.some((m) => m.isDefault)) {
      const first = this.config.models.find((m) => m.enabled) || this.config.models[0];
      if (first) first.isDefault = true;
    }
    this.save();
    return existing;
  }

  deleteModel(id) {
    const idx = this.config.models.findIndex((m) => m.id === id);
    if (idx === -1) return false;
    const wasDefault = this.config.models[idx].isDefault;
    this.config.models.splice(idx, 1);
    if (wasDefault) {
      const next = this.config.models.find((m) => m.enabled) || this.config.models[0];
      if (next) next.isDefault = true;
    }
    this.save();
    return true;
  }
}
