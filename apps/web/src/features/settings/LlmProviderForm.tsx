import { useQuery } from '@tanstack/react-query';
import {
  DEFAULT_LLM_MODELS,
  DEFAULT_OLLAMA_BASE_URL,
  LLM_PROVIDERS,
} from '@wb2/core/domain';
import { ollamaModelsQueryOptions } from '@wb2/core/hooks';
import type {
  ByoLlmProviderId,
  LlmConnectionTestResponse,
  LlmProviderId,
  LlmSettingsResponse,
  UpdateLlmSettingsInput,
} from '@wb2/core/types';
import { CheckCircle2, RefreshCw, Sparkles, XCircle } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { wb2Client } from '../../app/providers.js';
import { LlmByoKeyCard } from './LlmByoKeyCard.js';
import {
  buildLlmDraft,
  getKeyStatus,
  isByoProvider,
  type LlmFormDraft,
} from './llm-provider-helpers.js';

export function LlmProviderForm({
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
  const [draft, setDraft] = useState<LlmFormDraft>(() => buildLlmDraft(settings));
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
        <LlmByoKeyCard
          activeByo={activeByo}
          activeKeyStatus={activeKeyStatus}
          draft={draft}
          setDraft={setDraft}
          isClearingKey={isClearingKey}
          onClearKey={onClearKey}
          onClearNotices={onClearNotices}
        />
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
