import { DEFAULT_LLM_MODELS, DEFAULT_OLLAMA_BASE_URL } from '@wb2/core/domain';
import type {
  ByoLlmProviderId,
  LlmProviderId,
  LlmProviderKeyStatus,
  LlmSettingsResponse,
} from '@wb2/core/types';

export const FALLBACK_KEY_STATUS = (provider: ByoLlmProviderId): LlmProviderKeyStatus => ({
  provider,
  configured: false,
  source: 'none',
  hasEnvKey: false,
  hasSavedKey: false,
});

export const FALLBACK_LLM_SETTINGS: LlmSettingsResponse = {
  activeProvider: 'none',
  activeModel: null,
  ready: false,
  notReadyReason: 'No in-app LLM provider selected.',
  allowLanHttp: false,
  ollama: {
    baseUrl: DEFAULT_OLLAMA_BASE_URL,
    model: '',
  },
  gemini: { model: DEFAULT_LLM_MODELS.gemini, key: FALLBACK_KEY_STATUS('gemini') },
  anthropic: { model: DEFAULT_LLM_MODELS.anthropic, key: FALLBACK_KEY_STATUS('anthropic') },
  openai: { model: DEFAULT_LLM_MODELS.openai, key: FALLBACK_KEY_STATUS('openai') },
  openaiCompatible: {
    baseUrl: '',
    model: '',
    key: FALLBACK_KEY_STATUS('openai-compatible'),
  },
  updatedAt: '',
};

export function normalizeKeyStatus(
  provider: ByoLlmProviderId,
  candidate?: Partial<LlmProviderKeyStatus> | null,
): LlmProviderKeyStatus {
  const fallback = FALLBACK_KEY_STATUS(provider);
  if (!candidate || typeof candidate !== 'object') {
    return fallback;
  }
  return {
    provider,
    configured: Boolean(candidate.configured),
    source:
      candidate.source === 'env' || candidate.source === 'saved' || candidate.source === 'none'
        ? candidate.source
        : fallback.source,
    hasEnvKey: Boolean(candidate.hasEnvKey),
    hasSavedKey: Boolean(candidate.hasSavedKey),
  };
}

export function normalizeLlmSettings(
  candidate?: Partial<LlmSettingsResponse> | null,
): LlmSettingsResponse {
  if (!candidate || typeof candidate !== 'object' || !candidate.ollama) {
    return FALLBACK_LLM_SETTINGS;
  }
  return {
    activeProvider: candidate.activeProvider ?? FALLBACK_LLM_SETTINGS.activeProvider,
    activeModel: candidate.activeModel ?? null,
    ready: Boolean(candidate.ready),
    notReadyReason: candidate.notReadyReason ?? null,
    allowLanHttp: Boolean(candidate.allowLanHttp),
    ollama: {
      baseUrl: candidate.ollama.baseUrl || DEFAULT_OLLAMA_BASE_URL,
      model: candidate.ollama.model ?? '',
    },
    gemini: {
      model: candidate.gemini?.model || DEFAULT_LLM_MODELS.gemini,
      key: normalizeKeyStatus('gemini', candidate.gemini?.key),
    },
    anthropic: {
      model: candidate.anthropic?.model || DEFAULT_LLM_MODELS.anthropic,
      key: normalizeKeyStatus('anthropic', candidate.anthropic?.key),
    },
    openai: {
      model: candidate.openai?.model || DEFAULT_LLM_MODELS.openai,
      key: normalizeKeyStatus('openai', candidate.openai?.key),
    },
    openaiCompatible: {
      baseUrl: candidate.openaiCompatible?.baseUrl ?? '',
      model: candidate.openaiCompatible?.model ?? '',
      key: normalizeKeyStatus('openai-compatible', candidate.openaiCompatible?.key),
    },
    updatedAt: candidate.updatedAt ?? '',
  };
}

export interface LlmFormDraft {
  activeProvider: LlmProviderId;
  ollamaBaseUrl: string;
  ollamaModel: string;
  geminiModel: string;
  anthropicModel: string;
  openaiModel: string;
  compatBaseUrl: string;
  compatModel: string;
  apiKeyDraft: string;
}

export function buildLlmDraft(settings: LlmSettingsResponse): LlmFormDraft {
  return {
    activeProvider: settings.activeProvider,
    ollamaBaseUrl: settings.ollama.baseUrl || DEFAULT_OLLAMA_BASE_URL,
    ollamaModel: settings.ollama.model,
    geminiModel: settings.gemini.model || DEFAULT_LLM_MODELS.gemini,
    anthropicModel: settings.anthropic.model || DEFAULT_LLM_MODELS.anthropic,
    openaiModel: settings.openai.model || DEFAULT_LLM_MODELS.openai,
    compatBaseUrl: settings.openaiCompatible.baseUrl,
    compatModel: settings.openaiCompatible.model,
    apiKeyDraft: '',
  };
}

export function keySourceLabel(status: LlmProviderKeyStatus): { text: string; className: string } {
  if (status.source === 'env') {
    return {
      text: 'Configured via .env (takes precedence)',
      className: 'bg-ok-soft text-ok',
    };
  }
  if (status.source === 'saved') {
    return {
      text: 'Saved locally in SQLite (write-only)',
      className: 'bg-accent-soft text-accent',
    };
  }
  return {
    text: 'No API key configured',
    className: 'bg-surface-2 text-muted',
  };
}

export function isByoProvider(provider: LlmProviderId): provider is ByoLlmProviderId {
  return (
    provider === 'gemini' ||
    provider === 'anthropic' ||
    provider === 'openai' ||
    provider === 'openai-compatible'
  );
}

export function getKeyStatus(
  settings: LlmSettingsResponse,
  provider: ByoLlmProviderId,
): LlmProviderKeyStatus {
  switch (provider) {
    case 'gemini':
      return settings.gemini.key;
    case 'anthropic':
      return settings.anthropic.key;
    case 'openai':
      return settings.openai.key;
    case 'openai-compatible':
      return settings.openaiCompatible.key;
  }
}
