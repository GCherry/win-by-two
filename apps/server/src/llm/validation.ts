import type {
  ByoLlmProviderId,
  LlmProviderId,
  UpdateLlmSettingsInput,
} from '@wb2/core/types';
import { assertSafeLlmBaseUrl, UnsafeLlmUrlError } from './url-safety.js';

export const LLM_SETTINGS_ROW_ID = 1;
export const VALID_PROVIDERS: readonly LlmProviderId[] = [
  'none',
  'ollama',
  'gemini',
  'anthropic',
  'openai',
  'openai-compatible',
];
export const VALID_BYO_PROVIDERS: readonly ByoLlmProviderId[] = [
  'gemini',
  'anthropic',
  'openai',
  'openai-compatible',
];
export const MAX_MODEL_LEN = 200;
export const MAX_URL_LEN = 500;
export const MAX_API_KEY_LEN = 1024;

export class LlmSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmSettingsValidationError';
  }
}

export interface LlmConfigOptions {
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export function isTruthyEnvFlag(value: string | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

export function trimToUndefined(value: string | undefined | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function readLlmEnv(opts?: LlmConfigOptions): NodeJS.ProcessEnv {
  return opts?.env ?? process.env;
}

export function isLanLlmUrlsAllowed(opts?: LlmConfigOptions): boolean {
  const env = readLlmEnv(opts);
  return isTruthyEnvFlag(env.WB2_ALLOW_LAN_LLM_URLS);
}

export function envKeyNameFor(provider: ByoLlmProviderId): string {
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

export function parseProviderFromEnv(raw: string | undefined): LlmProviderId {
  const trimmed = raw?.trim().toLowerCase();
  if (trimmed && VALID_PROVIDERS.includes(trimmed as LlmProviderId)) {
    return trimmed as LlmProviderId;
  }
  return 'none';
}

export function assertOptionalString(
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

export function assertOptionalApiKey(value: unknown, field: string): string | null | undefined {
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
