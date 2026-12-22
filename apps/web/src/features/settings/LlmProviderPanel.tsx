import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DEFAULT_LLM_MODELS,
  DEFAULT_OLLAMA_BASE_URL,
  LLM_PROVIDERS,
} from '@wb2/core/domain';
import {
  clearLlmApiKeyMutationOptions,
  llmSettingsQueryOptions,
  ollamaModelsQueryOptions,
  testLlmConnectionMutationOptions,
  updateLlmSettingsMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type {
  ByoLlmProviderId,
  LlmConnectionTestResponse,
  LlmProviderId,
  LlmProviderKeyStatus,
  LlmSettingsResponse,
  UpdateLlmSettingsInput,
} from '@wb2/core/types';
import {
  CheckCircle2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { wb2Client } from '../../app/providers.js';

const FALLBACK_KEY_STATUS = (provider: ByoLlmProviderId): LlmProviderKeyStatus => ({
  provider,
  configured: false,
  source: 'none',
  hasEnvKey: false,
  hasSavedKey: false,
});

const FALLBACK_LLM_SETTINGS: LlmSettingsResponse = {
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

function normalizeKeyStatus(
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

function normalizeLlmSettings(candidate?: Partial<LlmSettingsResponse> | null): LlmSettingsResponse {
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

interface LlmFormDraft {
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

function buildDraft(settings: LlmSettingsResponse): LlmFormDraft {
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

function keySourceLabel(status: LlmProviderKeyStatus): { text: string; className: string } {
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

function isByoProvider(provider: LlmProviderId): provider is ByoLlmProviderId {
  return (
    provider === 'gemini' ||
    provider === 'anthropic' ||
    provider === 'openai' ||
    provider === 'openai-compatible'
  );
}

function getKeyStatus(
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

function LlmProviderForm({
  settings,
  isSaving,
  isClearingKey,
  isTesting,
  onSave,
  onClearKey,
  onTest,
  savedNotice,
  errorNotice,
  testResult,
  onClearNotices,
}: {
  settings: LlmSettingsResponse;
  isSaving: boolean;
  isClearingKey: boolean;
  isTesting: boolean;
  onSave: (patch: UpdateLlmSettingsInput) => Promise<void>;
  onClearKey: (provider: ByoLlmProviderId) => Promise<void>;
  onTest: (provider: LlmProviderId) => Promise<void>;
  savedNotice: string | null;
  errorNotice: string | null;
  testResult: LlmConnectionTestResponse | null;
  onClearNotices: () => void;
}) {
  const [draft, setDraft] = useState<LlmFormDraft>(() => buildDraft(settings));
  const [discoveryBaseUrl, setDiscoveryBaseUrl] = useState<string>(
    settings.ollama.baseUrl || DEFAULT_OLLAMA_BASE_URL,
  );
  const [ollamaDiscoveryEnabled, setOllamaDiscoveryEnabled] = useState(
    settings.activeProvider === 'ollama',
  );

  const ollamaQuery = useQuery(
    ollamaModelsQueryOptions(wb2Client, {
      baseUrl: discoveryBaseUrl,
      enabled: draft.activeProvider === 'ollama' && ollamaDiscoveryEnabled,
    }),
  );

  const discoveredModels = ollamaQuery.data?.models ?? [];
  const hasSelectedInList =
    draft.ollamaModel.trim().length > 0 &&
    discoveredModels.some((m) => m.name === draft.ollamaModel.trim());

  const activeByo: ByoLlmProviderId | null = isByoProvider(draft.activeProvider)
    ? draft.activeProvider
    : null;
  const activeKeyStatus = activeByo ? getKeyStatus(settings, activeByo) : null;

  const isDirty =
    draft.activeProvider !== settings.activeProvider ||
    draft.ollamaBaseUrl.trim() !== settings.ollama.baseUrl ||
    draft.ollamaModel.trim() !== settings.ollama.model ||
    draft.geminiModel.trim() !== settings.gemini.model ||
    draft.anthropicModel.trim() !== settings.anthropic.model ||
    draft.openaiModel.trim() !== settings.openai.model ||
    draft.compatBaseUrl.trim() !== settings.openaiCompatible.baseUrl ||
    draft.compatModel.trim() !== settings.openaiCompatible.model ||
    draft.apiKeyDraft.trim().length > 0;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onClearNotices();

    const patch: UpdateLlmSettingsInput = {
      activeProvider: draft.activeProvider,
    };

    if (draft.activeProvider === 'ollama') {
      patch.ollama = {
        baseUrl: draft.ollamaBaseUrl.trim() || DEFAULT_OLLAMA_BASE_URL,
        model: draft.ollamaModel.trim(),
      };
    } else if (draft.activeProvider === 'gemini') {
      patch.gemini = {
        model: draft.geminiModel.trim() || DEFAULT_LLM_MODELS.gemini,
        ...(draft.apiKeyDraft.trim() ? { apiKey: draft.apiKeyDraft.trim() } : {}),
      };
    } else if (draft.activeProvider === 'anthropic') {
      patch.anthropic = {
        model: draft.anthropicModel.trim() || DEFAULT_LLM_MODELS.anthropic,
        ...(draft.apiKeyDraft.trim() ? { apiKey: draft.apiKeyDraft.trim() } : {}),
      };
    } else if (draft.activeProvider === 'openai') {
      patch.openai = {
        model: draft.openaiModel.trim() || DEFAULT_LLM_MODELS.openai,
        ...(draft.apiKeyDraft.trim() ? { apiKey: draft.apiKeyDraft.trim() } : {}),
      };
    } else if (draft.activeProvider === 'openai-compatible') {
      patch.openaiCompatible = {
        baseUrl: draft.compatBaseUrl.trim(),
        model: draft.compatModel.trim(),
        ...(draft.apiKeyDraft.trim() ? { apiKey: draft.apiKeyDraft.trim() } : {}),
      };
    }

    try {
      await onSave(patch);
      setDraft((prev) => ({ ...prev, apiKeyDraft: '' }));
    } catch {
      // Error notice is populated by the mutation's onError handler.
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5" noValidate>
      {/* Provider Selector */}
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-muted">
          Active Provider
        </div>
        <div
          role="group"
          aria-label="Ask WB2 AI provider"
          className="flex flex-wrap gap-2"
        >
          {LLM_PROVIDERS.map((p) => {
            const isSelected = draft.activeProvider === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => {
                  onClearNotices();
                  setDraft((prev) => ({
                    ...prev,
                    activeProvider: p.id,
                    apiKeyDraft: '',
                  }));
                  if (p.id === 'ollama') {
                    setDiscoveryBaseUrl(draft.ollamaBaseUrl.trim() || DEFAULT_OLLAMA_BASE_URL);
                    setOllamaDiscoveryEnabled(true);
                  }
                }}
                className={`min-h-9 px-3 py-1.5 rounded-xl border text-xs transition ${
                  isSelected
                    ? 'border-accent bg-accent text-accent-ink font-bold'
                    : 'border-line-strong bg-bg text-ink hover:bg-surface-2 font-medium'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Ollama Configuration */}
      {draft.activeProvider === 'ollama' && (
        <div className="rounded-xl border border-line bg-bg p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-ink">Local Ollama</h3>
              <p className="text-xs text-muted">
                Runs locally with zero API cost. Models without tool calling automatically fall
                back to a structured read-only data snapshot.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const nextUrl = draft.ollamaBaseUrl.trim() || DEFAULT_OLLAMA_BASE_URL;
                setDiscoveryBaseUrl(nextUrl);
                setOllamaDiscoveryEnabled(true);
                if (nextUrl === discoveryBaseUrl && ollamaDiscoveryEnabled) {
                  void ollamaQuery.refetch();
                }
              }}
              disabled={ollamaQuery.isFetching}
              className="min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-surface text-xs font-bold text-ink inline-flex items-center gap-1.5 hover:bg-surface-2 transition disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${ollamaQuery.isFetching ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{ollamaQuery.isFetching ? 'Checking…' : 'Refresh Models'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Ollama Base URL
              </span>
              <input
                type="url"
                value={draft.ollamaBaseUrl}
                onChange={(e) => {
                  onClearNotices();
                  setDraft((prev) => ({ ...prev, ollamaBaseUrl: e.target.value }));
                }}
                onBlur={() => {
                  const nextUrl = draft.ollamaBaseUrl.trim() || DEFAULT_OLLAMA_BASE_URL;
                  setDiscoveryBaseUrl(nextUrl);
                }}
                placeholder={DEFAULT_OLLAMA_BASE_URL}
                className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
              <span className="text-[11px] text-muted">
                {settings.allowLanHttp
                  ? 'Loopback, HTTPS, and private LAN HTTP allowed (WB2_ALLOW_LAN_LLM_URLS enabled).'
                  : 'HTTPS and loopback HTTP allowed. Set WB2_ALLOW_LAN_LLM_URLS=1 in .env for LAN hosts.'}
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Installed Model
              </span>
              <select
                aria-label="Ollama model"
                value={draft.ollamaModel}
                onChange={(e) => {
                  onClearNotices();
                  setDraft((prev) => ({ ...prev, ollamaModel: e.target.value }));
                }}
                className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              >
                <option value="">Select a model…</option>
                {draft.ollamaModel.trim().length > 0 && !hasSelectedInList && (
                  <option value={draft.ollamaModel.trim()}>
                    {draft.ollamaModel.trim()} (saved)
                  </option>
                )}
                {discoveredModels.map((m) => (
                  <option key={m.name} value={m.name}>
                    {m.name}
                    {m.parameterSize ? ` (${m.parameterSize})` : ''}
                  </option>
                ))}
              </select>
              <input
                type="text"
                aria-label="Custom Ollama model name"
                value={draft.ollamaModel}
                onChange={(e) => {
                  onClearNotices();
                  setDraft((prev) => ({ ...prev, ollamaModel: e.target.value }));
                }}
                placeholder="Or type model tag (e.g. qwen2.5:7b, llama3.2)"
                className="rounded-xl border border-line bg-surface px-3 py-1.5 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </label>
          </div>

          {ollamaQuery.data && !ollamaQuery.data.reachable && ollamaQuery.data.error && (
            <p role="alert" className="text-xs text-danger">
              {ollamaQuery.data.error}
            </p>
          )}
        </div>
      )}

      {/* BYO API Key Configuration */}
      {activeByo && activeKeyStatus && (
        <div className="rounded-xl border border-line bg-bg p-4 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-bold text-ink">
                  {LLM_PROVIDERS.find((p) => p.id === activeByo)?.label}
                </h3>
                <span
                  className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${keySourceLabel(activeKeyStatus).className}`}
                >
                  {keySourceLabel(activeKeyStatus).text}
                </span>
              </div>
              <p className="text-xs text-muted flex items-start gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Privacy notice: only scoped read-only query results (never OAuth tokens or
                  unrequested tables) are sent to this provider. API keys remain strictly on the
                  local server and are never returned to the browser.
                </span>
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {activeByo === 'openai-compatible' && (
              <label className="flex flex-col gap-1.5 md:col-span-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                  OpenAI-Compatible Base URL
                </span>
                <input
                  type="url"
                  value={draft.compatBaseUrl}
                  onChange={(e) => {
                    onClearNotices();
                    setDraft((prev) => ({ ...prev, compatBaseUrl: e.target.value }));
                  }}
                  placeholder="https://api.example.com/v1 or http://localhost:8000/v1"
                  className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </label>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted">
                Model Name
              </span>
              <input
                type="text"
                aria-label="Model name"
                value={
                  activeByo === 'gemini'
                    ? draft.geminiModel
                    : activeByo === 'anthropic'
                      ? draft.anthropicModel
                      : activeByo === 'openai'
                        ? draft.openaiModel
                        : draft.compatModel
                }
                onChange={(e) => {
                  onClearNotices();
                  const val = e.target.value;
                  setDraft((prev) =>
                    activeByo === 'gemini'
                      ? { ...prev, geminiModel: val }
                      : activeByo === 'anthropic'
                        ? { ...prev, anthropicModel: val }
                        : activeByo === 'openai'
                          ? { ...prev, openaiModel: val }
                          : { ...prev, compatModel: val },
                  );
                }}
                placeholder={
                  activeByo === 'openai-compatible'
                    ? 'e.g. llama-3.3-70b-versatile'
                    : DEFAULT_LLM_MODELS[activeByo]
                }
                className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted inline-flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
                API Key (Write-Only)
              </span>
              <input
                type="password"
                autoComplete="new-password"
                aria-label="API key"
                value={draft.apiKeyDraft}
                onChange={(e) => {
                  onClearNotices();
                  setDraft((prev) => ({ ...prev, apiKeyDraft: e.target.value }));
                }}
                placeholder={
                  activeKeyStatus.configured
                    ? 'Leave blank to keep existing key'
                    : 'Paste API key (stored server-side only)'
                }
                className="rounded-xl border border-line-strong bg-surface px-3 py-2 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </label>
          </div>

          {activeKeyStatus.hasSavedKey && (
            <div>
              <button
                type="button"
                disabled={isClearingKey}
                onClick={() => void onClearKey(activeByo)}
                className="min-h-8 px-3 py-1 rounded-xl border border-line-strong text-xs font-bold text-danger inline-flex items-center gap-1.5 hover:bg-danger-soft transition disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isClearingKey ? 'Clearing…' : 'Clear Saved Key'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {errorNotice && (
        <p role="alert" className="text-sm font-medium text-danger">
          {errorNotice}
        </p>
      )}

      {testResult && (
        <p
          role="status"
          className={`text-xs font-semibold flex items-center gap-1.5 ${
            testResult.ok ? 'text-ok' : 'text-danger'
          }`}
        >
          {testResult.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          )}
          <span>
            {testResult.message} ({testResult.latencyMs}ms)
          </span>
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="submit"
          disabled={isSaving}
          className="min-h-10 px-4 py-2 rounded-xl bg-accent text-accent-ink text-sm font-bold inline-flex items-center gap-2 transition hover:opacity-90 disabled:opacity-50"
        >
          <Sparkles className="w-4 h-4" aria-hidden="true" />
          <span>{isSaving ? 'Saving…' : 'Save AI Settings'}</span>
        </button>

        {draft.activeProvider !== 'none' && (
          <>
            <button
              type="button"
              disabled={isTesting || isSaving}
              onClick={() => void onTest(draft.activeProvider)}
              className="min-h-10 px-4 py-2 rounded-xl border border-line-strong bg-surface text-ink text-sm font-bold inline-flex items-center gap-2 transition hover:bg-surface-2 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${isTesting ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{isTesting ? 'Testing…' : 'Test Connection'}</span>
            </button>
            {isDirty && (
              <span className="text-[11px] text-muted">
                Tests saved config — save changes first to test edits.
              </span>
            )}
          </>
        )}

        {savedNotice && (
          <span role="status" className="text-sm font-semibold text-ok">
            {savedNotice}
          </span>
        )}
      </div>
    </form>
  );
}

export function LlmProviderPanel() {
  const queryClient = useQueryClient();
  const llmQuery = useQuery(llmSettingsQueryOptions(wb2Client));
  const settings = normalizeLlmSettings(llmQuery.data);

  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<LlmConnectionTestResponse | null>(null);

  const updateMutation = useMutation({
    ...updateLlmSettingsMutationOptions(wb2Client),
    onSuccess: (updated) => {
      queryClient.setQueryData(wb2Keys.llmSettings(), updated);
      setSavedNotice('AI provider settings saved');
      setErrorNotice(null);
    },
    onError: (err) => {
      setErrorNotice(err instanceof Error ? err.message : 'Failed to save AI provider settings.');
    },
  });

  const clearKeyMutation = useMutation({
    ...clearLlmApiKeyMutationOptions(wb2Client),
    onSuccess: (updated) => {
      queryClient.setQueryData(wb2Keys.llmSettings(), updated);
      setSavedNotice('Saved API key removed from SQLite');
      setErrorNotice(null);
    },
    onError: (err) => {
      setErrorNotice(err instanceof Error ? err.message : 'Failed to clear API key.');
    },
  });

  const testMutation = useMutation({
    ...testLlmConnectionMutationOptions(wb2Client),
    onSuccess: (res) => {
      setTestResult(res);
      setErrorNotice(null);
    },
    onError: (err) => {
      setTestResult(null);
      setErrorNotice(err instanceof Error ? err.message : 'Connection test failed.');
    },
  });

  const clearNotices = () => {
    setSavedNotice(null);
    setErrorNotice(null);
    setTestResult(null);
  };

  // Key form on server-authoritative updatedAt per CODING_STANDARDS.md §5
  const formKey = `${settings.updatedAt}:${settings.activeProvider}`;

  return (
    <section
      aria-labelledby="ask-wb2-ai-heading"
      data-testid="llm-provider-panel"
      className="rounded-[18px] border border-line bg-surface p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="ask-wb2-ai-heading" className="display-type text-xl text-ink">
            Ask WB2 AI Provider
          </h2>
          <p className="text-xs text-muted mt-1">
            Use No-LLM mode (default), local Ollama, or a BYO API key. Keys are stored strictly
            server-side via <code>.env</code> or write-only SQLite.
          </p>
        </div>
        <span
          className={`text-xs font-semibold px-3 py-1 rounded-full ${
            settings.ready ? 'bg-ok-soft text-ok' : 'bg-surface-2 text-muted'
          }`}
        >
          {settings.ready && settings.activeModel
            ? `Active: ${settings.activeProvider} (${settings.activeModel})`
            : settings.activeProvider === 'none'
              ? 'No-LLM Mode'
              : 'Setup Incomplete'}
        </span>
      </div>

      <LlmProviderForm
        key={formKey}
        settings={settings}
        isSaving={updateMutation.isPending}
        isClearingKey={clearKeyMutation.isPending}
        isTesting={testMutation.isPending}
        savedNotice={savedNotice}
        errorNotice={errorNotice}
        testResult={testResult}
        onClearNotices={clearNotices}
        onSave={async (patch) => {
          await updateMutation.mutateAsync(patch);
        }}
        onClearKey={async (provider) => {
          try {
            await clearKeyMutation.mutateAsync(provider);
          } catch {
            // Handled by clearKeyMutation.onError
          }
        }}
        onTest={async (provider) => {
          try {
            await testMutation.mutateAsync({ provider });
          } catch {
            // Handled by testMutation.onError
          }
        }}
      />
    </section>
  );
}
