import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ASK_WB2_BENCHMARK_QUESTIONS,
  formatSyncFreshness,
  isSourceStale,
} from '@wb2/core/domain';
import {
  conversationsQueryOptions,
  healthQueryOptions,
  llmSettingsQueryOptions,
  triggerParallelSyncMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { BenchmarkQuestionChip, SyncSourceStatus } from '@wb2/core/types';
import { Check, Copy, Maximize2, MessageSquare, RefreshCw, Send } from 'lucide-react';
import { useState } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';

const FALLBACK_SOURCES: readonly SyncSourceStatus[] = [
  {
    source: 'fitbod',
    label: 'Fitbod MCP',
    state: 'disconnected',
    lastSyncedAt: null,
    detail: 'Not connected yet',
  },
  {
    source: 'google-health',
    label: 'Google Health',
    state: 'disconnected',
    lastSyncedAt: null,
    detail: 'Not connected yet',
  },
];

async function copyPrompt(prompt: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(prompt);
    }
  } catch {
    // Ignore clipboard rejection in restricted environments
  }
}

export function AskWb2RightRailWidget() {
  const { openAskDrawer, setActiveNav, submitQuickAsk } = useShellPreferences();
  const queryClient = useQueryClient();
  const healthQuery = useQuery(healthQueryOptions(wb2Client));
  const conversationsQuery = useQuery(conversationsQueryOptions(wb2Client));
  const llmQuery = useQuery(llmSettingsQueryOptions(wb2Client));
  const llmSettings = llmQuery.data;
  const isLlmReady = Boolean(llmSettings?.ready && llmSettings.activeProvider !== 'none');

  const [copiedId, setCopiedId] = useState<string | null>(null);

  const syncMutation = useMutation({
    ...triggerParallelSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: wb2Keys.health() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
      ]);
    },
  });

  const sources = healthQuery.data?.sources ?? FALLBACK_SOURCES;
  const conversationsCount = conversationsQuery.data?.conversations?.length ?? 0;
  const isSyncing =
    syncMutation.isPending || sources.some((source) => source.state === 'syncing');

  const handleCopy = async (chip: BenchmarkQuestionChip) => {
    await copyPrompt(chip.prompt);
    setCopiedId(chip.id);
  };

  return (
    <section
      aria-label="Ask WB2 Right Rail Widget"
      data-testid="ask-wb2-right-rail"
      className="rounded-[18px] border border-line bg-surface p-4 space-y-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-black text-ink">Ask WB2</h2>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                isLlmReady ? 'bg-ok-soft text-ok' : 'bg-accent-soft text-accent'
              }`}
            >
              {isLlmReady ? llmSettings?.activeProvider : 'No-LLM'}
            </span>
          </div>
          <p className="text-[11px] text-muted mt-0.5">
            {isLlmReady
              ? 'Ask a benchmark question or open your Conversation drawer.'
              : 'Copy benchmark prompts or open local Conversation history.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => openAskDrawer()}
          aria-label="Expand Ask WB2 Conversation drawer"
          className="min-h-8 px-2.5 py-1 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1 hover:opacity-90 transition shrink-0"
        >
          <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Expand</span>
        </button>
      </div>

      {/* Per-source freshness + Refresh / Sync CTA */}
      <div className="space-y-1.5">
        {sources.map((source) => {
          const freshness = formatSyncFreshness(source.lastSyncedAt);
          const stale = source.state === 'connected' && isSourceStale(source.lastSyncedAt);
          const label =
            source.state === 'needs-reconnect'
              ? 'Reconnect'
              : source.state === 'disconnected'
                ? 'Disconnected'
                : stale
                  ? `Stale (${freshness})`
                  : freshness;
          return (
            <div
              key={source.source}
              className="flex items-center justify-between text-[11px] px-2.5 py-1 rounded-lg bg-surface-2"
            >
              <span className="font-semibold text-ink">{source.label}</span>
              <span className="text-muted num">{label}</span>
            </div>
          );
        })}

        <button
          type="button"
          disabled={isSyncing}
          onClick={() => syncMutation.mutate(undefined)}
          className="w-full min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-bg text-ink text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:bg-surface-2 transition disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{isSyncing ? 'Refreshing…' : 'Refresh / Sync'}</span>
        </button>
      </div>

      {/* 6 benchmark question chips */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
            Benchmark Chips
          </span>
          <span aria-live="polite" className="text-[10px] font-semibold text-accent">
            {copiedId ? 'Copied' : ''}
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {ASK_WB2_BENCHMARK_QUESTIONS.map((chip) => {
            const isCopied = copiedId === chip.id;
            return isLlmReady ? (
              <div
                key={chip.id}
                className="inline-flex items-center rounded-lg border border-line bg-bg overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => submitQuickAsk(chip.prompt)}
                  aria-label={`Ask benchmark question: ${chip.label}`}
                  className="min-h-7 px-2 py-1 text-[11px] font-semibold text-ink inline-flex items-center gap-1 hover:bg-surface-2 hover:text-accent transition text-left"
                >
                  <Send className="w-3 h-3 text-accent shrink-0" aria-hidden="true" />
                  <span>{chip.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy(chip)}
                  aria-label={`Copy benchmark question: ${chip.label}`}
                  className="min-h-7 px-1.5 py-1 border-l border-line text-muted hover:text-ink hover:bg-surface-2 transition"
                >
                  {isCopied ? (
                    <Check className="w-3 h-3 text-ok" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3 h-3" aria-hidden="true" />
                  )}
                </button>
              </div>
            ) : (
              <button
                key={chip.id}
                type="button"
                onClick={() => void handleCopy(chip)}
                aria-label={`Copy benchmark question: ${chip.label}`}
                className="min-h-7 px-2.5 py-1 rounded-lg border border-line bg-bg text-[11px] font-semibold text-ink inline-flex items-center gap-1 hover:border-accent hover:text-accent transition text-left"
              >
                {isCopied ? (
                  <Check className="w-3 h-3 text-ok shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="w-3 h-3 text-muted shrink-0" aria-hidden="true" />
                )}
                <span>{chip.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Drawer / Full view footer */}
      <div className="pt-1 border-t border-line flex items-center justify-between gap-2 text-[11px]">
        <button
          type="button"
          onClick={() => openAskDrawer()}
          className="font-semibold text-ink hover:text-accent inline-flex items-center gap-1 transition"
        >
          <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="num">
            {conversationsCount} saved {conversationsCount === 1 ? 'Conversation' : 'Conversations'}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveNav('ask-wb2')}
          className="font-bold text-accent hover:underline"
        >
          Full view →
        </button>
      </div>
    </section>
  );
}
