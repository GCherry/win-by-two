import { eq } from 'drizzle-orm';
import { DEFAULT_LLM_MODELS, DEFAULT_OLLAMA_BASE_URL } from '@wb2/core/domain';
import type {
  ByoLlmProviderId,
  LlmApiKeySource,
  LlmProviderId,
  LlmProviderKeyStatus,
  LlmSettingsResponse,
  UpdateLlmSettingsInput,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { llmSettings } from '../db/schema.js';
import { loadMergedEnv } from '../shared/env.js';
import { assertSafeLlmBaseUrl, UnsafeLlmUrlError } from './url-safety.js';
import type { ResolvedLlmRuntimeConfig } from './types.js';

const LLM_SETTINGS_ROW_ID = 1;
const VALID_PROVIDERS: readonly LlmProviderId[] = [
  'none',
  'ollama',
  'gemini',
  'anthropic',
  'openai',
  'openai-compatible',
];
const VALID_BYO_PROVIDERS: readonly ByoLlmProviderId[] = [
  'gemini',
  'anthropic',
  'openai',
  'openai-compatible',
];
const MAX_MODEL_LEN = 200;
const MAX_URL_LEN = 500;
const MAX_API_KEY_LEN = 1024;

export class LlmSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmSettingsValidationError';
  }
}

export interface LlmConfigOptions {
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  now?: () => Date;
}

function isTruthyEnvFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function trimToUndefined(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readMergedLlmEnv(opts?: LlmConfigOptions): Record<string, string | undefined> {
  return loadMergedEnv({ env: opts?.env, repoRoot: opts?.repoRoot });
}

export function isLanLlmUrlsAllowed(opts?: LlmConfigOptions): boolean {
  const env = readMergedLlmEnv(opts);
  return isTruthyEnvFlag(env.WB2_ALLOW_LAN_LLM_URLS);
}

function envKeyNameFor(provider: ByoLlmProviderId): string {
  switch (provider) {
    case 'gemini':
      return 'GEMINI_API_KEY';
    case 'anthropic':
      return 'ANTHROPIC_API_KEY';
    case 'openai':
      return 'OPENAI_API_KEY';
    case 'openai-compatible':
      return 'OPENAI_COMPATIBLE_API_KEY';
  }
}

function resolveKey(
  provider: ByoLlmProviderId,
  env: Record<string, string | undefined>,
  savedKey: string | null | undefined,
): { status: LlmProviderKeyStatus; rawKey?: string } {
  const envKey = trimToUndefined(env[envKeyNameFor(provider)]);
  const sqlKey = trimToUndefined(savedKey);
  const hasEnvKey = envKey !== undefined;
  const hasSavedKey = sqlKey !== undefined;
  // .env always takes precedence over SQLite-stored keys
  const source: LlmApiKeySource = hasEnvKey ? 'env' : hasSavedKey ? 'saved' : 'none';
  return {
    status: {
      provider,
      configured: source !== 'none',
      source,
      hasEnvKey,
      hasSavedKey,
    },
    rawKey: envKey ?? sqlKey,
  };
}

function parseProviderFromEnv(raw: string | undefined): LlmProviderId {
  const trimmed = raw?.trim().toLowerCase();
  if (trimmed && VALID_PROVIDERS.includes(trimmed as LlmProviderId)) {
    return trimmed as LlmProviderId;
  }
  return 'none';
}

function readOrDefaultRow(
  db: Wb2Database,
  env: Record<string, string | undefined>,
): typeof llmSettings.$inferSelect {
  const existing = db
    .select()
    .from(llmSettings)
    .where(eq(llmSettings.id, LLM_SETTINGS_ROW_ID))
    .get();
  if (existing) {
    return existing;
  }
  return {
    id: LLM_SETTINGS_ROW_ID,
    activeProvider: parseProviderFromEnv(env.WB2_LLM_PROVIDER),
    ollamaBaseUrl: trimToUndefined(env.OLLAMA_BASE_URL) ?? DEFAULT_OLLAMA_BASE_URL,
    ollamaModel: trimToUndefined(env.OLLAMA_MODEL) ?? '',
    geminiModel: trimToUndefined(env.GEMINI_MODEL) ?? DEFAULT_LLM_MODELS.gemini,
    anthropicModel: trimToUndefined(env.ANTHROPIC_MODEL) ?? DEFAULT_LLM_MODELS.anthropic,
    openaiModel: trimToUndefined(env.OPENAI_MODEL) ?? DEFAULT_LLM_MODELS.openai,
    openaiCompatibleBaseUrl: trimToUndefined(env.OPENAI_COMPATIBLE_BASE_URL) ?? '',
    openaiCompatibleModel: trimToUndefined(env.OPENAI_COMPATIBLE_MODEL) ?? '',
    geminiApiKey: null,
    anthropicApiKey: null,
    openaiApiKey: null,
    openaiCompatibleApiKey: null,
    updatedAt: '',
  };
}

function assertOptionalString(
  value: unknown,
  field: string,
  maxLen: number,
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new LlmSettingsValidationError(`${field} must be a string`);
  }
  if (value.length > maxLen) {
    throw new LlmSettingsValidationError(`${field} must be at most ${maxLen} characters`);
  }
  return value.trim();
}

function assertOptionalApiKey(value: unknown, field: string): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new LlmSettingsValidationError(`${field} must be a string or null`);
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > MAX_API_KEY_LEN) {
    throw new LlmSettingsValidationError(`${field} exceeds maximum length`);
  }
  return trimmed;
}

export function validateUpdateLlmSettingsInput(
  raw: unknown,
  options: { allowLanHttp: boolean },
): UpdateLlmSettingsInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new LlmSettingsValidationError('LLM settings payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  const result: UpdateLlmSettingsInput = {};

  if (obj.activeProvider !== undefined) {
    if (!VALID_PROVIDERS.includes(obj.activeProvider as LlmProviderId)) {
      throw new LlmSettingsValidationError(
        `activeProvider must be one of: ${VALID_PROVIDERS.join(', ')}`,
      );
    }
    result.activeProvider = obj.activeProvider as LlmProviderId;
  }

  if (obj.ollama !== undefined) {
    if (!obj.ollama || typeof obj.ollama !== 'object' || Array.isArray(obj.ollama)) {
      throw new LlmSettingsValidationError('ollama must be an object');
    }
    const o = obj.ollama as Record<string, unknown>;
    const patch: NonNullable<UpdateLlmSettingsInput['ollama']> = {};
    const rawUrl = assertOptionalString(o.baseUrl, 'ollama.baseUrl', MAX_URL_LEN);
    if (rawUrl !== undefined && rawUrl.length > 0) {
      try {
        patch.baseUrl = assertSafeLlmBaseUrl(rawUrl, {
          label: 'Ollama',
          allowLanHttp: options.allowLanHttp,
        });
      } catch (err) {
        throw new LlmSettingsValidationError(
          err instanceof UnsafeLlmUrlError ? err.message : 'Invalid Ollama base URL',
        );
      }
    }
    const model = assertOptionalString(o.model, 'ollama.model', MAX_MODEL_LEN);
    if (model !== undefined) {
      patch.model = model;
    }
    result.ollama = patch;
  }

  const parseByoSimple = (
    rawSection: unknown,
    field: 'gemini' | 'anthropic' | 'openai',
  ): { model?: string; apiKey?: string | null } | undefined => {
    if (rawSection === undefined) return undefined;
    if (!rawSection || typeof rawSection !== 'object' || Array.isArray(rawSection)) {
      throw new LlmSettingsValidationError(`${field} must be an object`);
    }
    const sec = rawSection as Record<string, unknown>;
    const patch: { model?: string; apiKey?: string | null } = {};
    const model = assertOptionalString(sec.model, `${field}.model`, MAX_MODEL_LEN);
    if (model !== undefined) patch.model = model;
    const apiKey = assertOptionalApiKey(sec.apiKey, `${field}.apiKey`);
    if (apiKey !== undefined) patch.apiKey = apiKey;
    return patch;
  };

  const gemini = parseByoSimple(obj.gemini, 'gemini');
  if (gemini) result.gemini = gemini;
  const anthropic = parseByoSimple(obj.anthropic, 'anthropic');
  if (anthropic) result.anthropic = anthropic;
  const openai = parseByoSimple(obj.openai, 'openai');
  if (openai) result.openai = openai;

  if (obj.openaiCompatible !== undefined) {
    if (
      !obj.openaiCompatible ||
      typeof obj.openaiCompatible !== 'object' ||
      Array.isArray(obj.openaiCompatible)
    ) {
      throw new LlmSettingsValidationError('openaiCompatible must be an object');
    }
    const sec = obj.openaiCompatible as Record<string, unknown>;
    const patch: NonNullable<UpdateLlmSettingsInput['openaiCompatible']> = {};
    const rawUrl = assertOptionalString(sec.baseUrl, 'openaiCompatible.baseUrl', MAX_URL_LEN);
    if (rawUrl !== undefined) {
      if (rawUrl.length === 0) {
        patch.baseUrl = '';
      } else {
        try {
          patch.baseUrl = assertSafeLlmBaseUrl(rawUrl, {
            label: 'OpenAI-compatible',
            allowLanHttp: options.allowLanHttp,
          });
        } catch (err) {
          throw new LlmSettingsValidationError(
            err instanceof UnsafeLlmUrlError ? err.message : 'Invalid OpenAI-compatible base URL',
          );
        }
      }
    }
    const model = assertOptionalString(sec.model, 'openaiCompatible.model', MAX_MODEL_LEN);
    if (model !== undefined) patch.model = model;
    const apiKey = assertOptionalApiKey(sec.apiKey, 'openaiCompatible.apiKey');
    if (apiKey !== undefined) patch.apiKey = apiKey;
    result.openaiCompatible = patch;
  }

  return result;
}

export function isValidByoProviderId(value: string): value is ByoLlmProviderId {
  return VALID_BYO_PROVIDERS.includes(value as ByoLlmProviderId);
}

/**
 * Returns public LLM settings suitable for HTTP responses. Never exposes raw API keys.
 */
export function getPublicLlmSettings(
  db: Wb2Database,
  opts?: LlmConfigOptions,
): LlmSettingsResponse {
  const env = readMergedLlmEnv(opts);
  const allowLanHttp = isTruthyEnvFlag(env.WB2_ALLOW_LAN_LLM_URLS);
  const row = readOrDefaultRow(db, env);
  const activeProvider = VALID_PROVIDERS.includes(row.activeProvider as LlmProviderId)
    ? (row.activeProvider as LlmProviderId)
    : 'none';

  const geminiKey = resolveKey('gemini', env, row.geminiApiKey).status;
  const anthropicKey = resolveKey('anthropic', env, row.anthropicApiKey).status;
  const openaiKey = resolveKey('openai', env, row.openaiApiKey).status;
  const compatKey = resolveKey('openai-compatible', env, row.openaiCompatibleApiKey).status;

  const ollamaBaseUrl = row.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL;
  const ollamaModel = row.ollamaModel || '';
  const geminiModel = row.geminiModel || DEFAULT_LLM_MODELS.gemini;
  const anthropicModel = row.anthropicModel || DEFAULT_LLM_MODELS.anthropic;
  const openaiModel = row.openaiModel || DEFAULT_LLM_MODELS.openai;
  const compatBaseUrl = row.openaiCompatibleBaseUrl || '';
  const compatModel = row.openaiCompatibleModel || '';

  let activeModel: string | null = null;
  let ready = false;
  let notReadyReason: string | null = null;

  switch (activeProvider) {
    case 'none':
      notReadyReason = 'No in-app LLM provider selected.';
      break;
    case 'ollama':
      activeModel = ollamaModel || null;
      if (!ollamaModel) {
        notReadyReason = 'Select an Ollama model in Settings.';
      } else {
        ready = true;
      }
      break;
    case 'gemini':
      activeModel = geminiModel || null;
      if (!geminiKey.configured) {
        notReadyReason = 'Add a Gemini API key in Settings or GEMINI_API_KEY in .env.';
      } else {
        ready = true;
      }
      break;
    case 'anthropic':
      activeModel = anthropicModel || null;
      if (!anthropicKey.configured) {
        notReadyReason = 'Add an Anthropic API key in Settings or ANTHROPIC_API_KEY in .env.';
      } else {
        ready = true;
      }
      break;
    case 'openai':
      activeModel = openaiModel || null;
      if (!openaiKey.configured) {
        notReadyReason = 'Add an OpenAI API key in Settings or OPENAI_API_KEY in .env.';
      } else {
        ready = true;
      }
      break;
    case 'openai-compatible':
      activeModel = compatModel || null;
      if (!compatBaseUrl) {
        notReadyReason = 'Enter an OpenAI-compatible Base URL in Settings.';
      } else if (!compatModel) {
        notReadyReason = 'Enter a model name for your OpenAI-compatible endpoint.';
      } else if (!compatKey.configured) {
        notReadyReason =
          'Add an API key in Settings or OPENAI_COMPATIBLE_API_KEY in .env.';
      } else {
        ready = true;
      }
      break;
  }

  return {
    activeProvider,
    activeModel,
    ready,
    notReadyReason,
    allowLanHttp,
    ollama: {
      baseUrl: ollamaBaseUrl,
      model: ollamaModel,
    },
    gemini: {
      model: geminiModel,
      key: geminiKey,
    },
    anthropic: {
      model: anthropicModel,
      key: anthropicKey,
    },
    openai: {
      model: openaiModel,
      key: openaiKey,
    },
    openaiCompatible: {
      baseUrl: compatBaseUrl,
      model: compatModel,
      key: compatKey,
    },
    updatedAt: row.updatedAt,
  };
}

export function updateLlmSettings(
  db: Wb2Database,
  input: UpdateLlmSettingsInput,
  opts?: LlmConfigOptions,
): LlmSettingsResponse {
  const env = readMergedLlmEnv(opts);
  const current = readOrDefaultRow(db, env);
  const nowIso = (opts?.now ? opts.now() : new Date()).toISOString();

  // Preserve omitted API keys and fields per CODING_STANDARDS.md §3
  const nextValues = {
    id: LLM_SETTINGS_ROW_ID,
    activeProvider: input.activeProvider ?? current.activeProvider,
    ollamaBaseUrl: input.ollama?.baseUrl ?? current.ollamaBaseUrl,
    ollamaModel: input.ollama?.model ?? current.ollamaModel,
    geminiModel:
      input.gemini?.model !== undefined && input.gemini.model.length > 0
        ? input.gemini.model
        : current.geminiModel,
    anthropicModel:
      input.anthropic?.model !== undefined && input.anthropic.model.length > 0
        ? input.anthropic.model
        : current.anthropicModel,
    openaiModel:
      input.openai?.model !== undefined && input.openai.model.length > 0
        ? input.openai.model
        : current.openaiModel,
    openaiCompatibleBaseUrl:
      input.openaiCompatible?.baseUrl ?? current.openaiCompatibleBaseUrl,
    openaiCompatibleModel:
      input.openaiCompatible?.model ?? current.openaiCompatibleModel,
    geminiApiKey:
      input.gemini?.apiKey !== undefined ? input.gemini.apiKey : current.geminiApiKey,
    anthropicApiKey:
      input.anthropic?.apiKey !== undefined
        ? input.anthropic.apiKey
        : current.anthropicApiKey,
    openaiApiKey:
      input.openai?.apiKey !== undefined ? input.openai.apiKey : current.openaiApiKey,
    openaiCompatibleApiKey:
      input.openaiCompatible?.apiKey !== undefined
        ? input.openaiCompatible.apiKey
        : current.openaiCompatibleApiKey,
    updatedAt: nowIso,
  };

  db.insert(llmSettings)
    .values(nextValues)
    .onConflictDoUpdate({
      target: llmSettings.id,
      set: {
        activeProvider: nextValues.activeProvider,
        ollamaBaseUrl: nextValues.ollamaBaseUrl,
        ollamaModel: nextValues.ollamaModel,
        geminiModel: nextValues.geminiModel,
        anthropicModel: nextValues.anthropicModel,
        openaiModel: nextValues.openaiModel,
        openaiCompatibleBaseUrl: nextValues.openaiCompatibleBaseUrl,
        openaiCompatibleModel: nextValues.openaiCompatibleModel,
        ...(input.gemini?.apiKey !== undefined ? { geminiApiKey: input.gemini.apiKey } : {}),
        ...(input.anthropic?.apiKey !== undefined
          ? { anthropicApiKey: input.anthropic.apiKey }
          : {}),
        ...(input.openai?.apiKey !== undefined ? { openaiApiKey: input.openai.apiKey } : {}),
        ...(input.openaiCompatible?.apiKey !== undefined
          ? { openaiCompatibleApiKey: input.openaiCompatible.apiKey }
          : {}),
        updatedAt: nowIso,
      },
    })
    .run();

  return getPublicLlmSettings(db, opts);
}

export function clearSavedLlmApiKey(
  db: Wb2Database,
  provider: ByoLlmProviderId,
  opts?: LlmConfigOptions,
): LlmSettingsResponse {
  const patch: UpdateLlmSettingsInput =
    provider === 'gemini'
      ? { gemini: { apiKey: null } }
      : provider === 'anthropic'
        ? { anthropic: { apiKey: null } }
        : provider === 'openai'
          ? { openai: { apiKey: null } }
          : { openaiCompatible: { apiKey: null } };
  return updateLlmSettings(db, patch, opts);
}

/**
 * Resolves full runtime credentials (including raw API key) strictly inside apps/server.
 */
export function resolveActiveLlmRuntimeConfig(
  db: Wb2Database,
  opts?: LlmConfigOptions & { providerOverride?: LlmProviderId },
): { ok: true; config: ResolvedLlmRuntimeConfig } | { ok: false; status: 400 | 503; error: string } {
  const env = readMergedLlmEnv(opts);
  const allowLanHttp = isTruthyEnvFlag(env.WB2_ALLOW_LAN_LLM_URLS);
  const row = readOrDefaultRow(db, env);
  const provider =
    opts?.providerOverride ??
    (VALID_PROVIDERS.includes(row.activeProvider as LlmProviderId)
      ? (row.activeProvider as LlmProviderId)
      : 'none');

  if (provider === 'none') {
    return {
      ok: false,
      status: 503,
      error: 'No in-app LLM provider is configured. Select Ollama or a BYO provider in Settings.',
    };
  }

  if (provider === 'ollama') {
    const rawUrl = row.ollamaBaseUrl || DEFAULT_OLLAMA_BASE_URL;
    let baseUrl: string;
    try {
      baseUrl = assertSafeLlmBaseUrl(rawUrl, { label: 'Ollama', allowLanHttp });
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err instanceof UnsafeLlmUrlError ? err.message : 'Invalid Ollama base URL',
      };
    }
    const model = row.ollamaModel.trim();
    if (!model) {
      return {
        ok: false,
        status: 503,
        error: 'No Ollama model selected. Choose a model in Settings.',
      };
    }
    return { ok: true, config: { provider: 'ollama', baseUrl, model, allowLanHttp } };
  }

  if (provider === 'gemini') {
    const key = resolveKey('gemini', env, row.geminiApiKey);
    if (!key.rawKey) {
      return {
        ok: false,
        status: 503,
        error: 'Gemini API key not configured. Add it in Settings or GEMINI_API_KEY in .env.',
      };
    }
    return {
      ok: true,
      config: {
        provider: 'gemini',
        byoProvider: 'gemini',
        model: row.geminiModel.trim() || DEFAULT_LLM_MODELS.gemini,
        apiKey: key.rawKey,
        keySource: key.status.source,
        allowLanHttp,
      },
    };
  }

  if (provider === 'anthropic') {
    const key = resolveKey('anthropic', env, row.anthropicApiKey);
    if (!key.rawKey) {
      return {
        ok: false,
        status: 503,
        error:
          'Anthropic API key not configured. Add it in Settings or ANTHROPIC_API_KEY in .env.',
      };
    }
    return {
      ok: true,
      config: {
        provider: 'anthropic',
        byoProvider: 'anthropic',
        model: row.anthropicModel.trim() || DEFAULT_LLM_MODELS.anthropic,
        apiKey: key.rawKey,
        keySource: key.status.source,
        allowLanHttp,
      },
    };
  }

  if (provider === 'openai') {
    const key = resolveKey('openai', env, row.openaiApiKey);
    if (!key.rawKey) {
      return {
        ok: false,
        status: 503,
        error: 'OpenAI API key not configured. Add it in Settings or OPENAI_API_KEY in .env.',
      };
    }
    return {
      ok: true,
      config: {
        provider: 'openai',
        byoProvider: 'openai',
        model: row.openaiModel.trim() || DEFAULT_LLM_MODELS.openai,
        apiKey: key.rawKey,
        keySource: key.status.source,
        allowLanHttp,
      },
    };
  }

  // openai-compatible
  const rawCompatUrl = row.openaiCompatibleBaseUrl.trim();
  if (!rawCompatUrl) {
    return {
      ok: false,
      status: 503,
      error: 'OpenAI-compatible Base URL is not configured in Settings.',
    };
  }
  let baseUrl: string;
  try {
    baseUrl = assertSafeLlmBaseUrl(rawCompatUrl, {
      label: 'OpenAI-compatible',
      allowLanHttp,
    });
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof UnsafeLlmUrlError ? err.message : 'Invalid OpenAI-compatible base URL',
    };
  }
  const model = row.openaiCompatibleModel.trim();
  if (!model) {
    return {
      ok: false,
      status: 503,
      error: 'OpenAI-compatible model name is not configured in Settings.',
    };
  }
  const key = resolveKey('openai-compatible', env, row.openaiCompatibleApiKey);
  if (!key.rawKey) {
    return {
      ok: false,
      status: 503,
      error:
        'OpenAI-compatible API key not configured. Add it in Settings or OPENAI_COMPATIBLE_API_KEY in .env.',
    };
  }
  return {
    ok: true,
    config: {
      provider: 'openai-compatible',
      byoProvider: 'openai-compatible',
      baseUrl,
      model,
      apiKey: key.rawKey,
      keySource: key.status.source,
      allowLanHttp,
    },
  };
}
