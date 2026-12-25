import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  clearLlmApiKeyMutationOptions,
  llmSettingsQueryOptions,
  testLlmConnectionMutationOptions,
  updateLlmSettingsMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { LlmConnectionTestResponse } from '@wb2/core/types';
import { useState } from 'react';
import { wb2Client } from '../../app/providers.js';
import { LlmProviderForm } from './LlmProviderForm.js';
import { normalizeLlmSettings } from './llm-provider-helpers.js';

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
