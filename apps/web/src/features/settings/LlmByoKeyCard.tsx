import { DEFAULT_LLM_MODELS, LLM_PROVIDERS } from '@wb2/core/domain';
import type { ByoLlmProviderId, LlmProviderKeyStatus } from '@wb2/core/types';
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { keySourceLabel, type LlmFormDraft } from './llm-provider-helpers.js';

export function LlmByoKeyCard({
  activeByo,
  activeKeyStatus,
  draft,
  setDraft,
  isClearingKey,
  onClearKey,
  onClearNotices,
}: {
  activeByo: ByoLlmProviderId;
  activeKeyStatus: LlmProviderKeyStatus;
  draft: LlmFormDraft;
  setDraft: Dispatch<SetStateAction<LlmFormDraft>>;
  isClearingKey: boolean;
  onClearKey: (provider: ByoLlmProviderId) => Promise<void>;
  onClearNotices: () => void;
}) {
  return (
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
  );
}
