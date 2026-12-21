import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ASK_WB2_BENCHMARK_QUESTIONS,
  formatSyncFreshness,
  isSourceStale,
} from '@wb2/core/domain';
import {
  healthQueryOptions,
  triggerParallelSyncMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { BenchmarkQuestionChip, SyncSourceStatus } from '@wb2/core/types';
import { Check, Copy, RefreshCw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { wb2Client } from '../../../app/providers.js';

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

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below if clipboard API is unavailable or blocked
  }
  return false;
}

function getSourceBadgeClass(source: SyncSourceStatus): string {
  if (source.state === 'needs-reconnect' || source.state === 'error') {
    return 'bg-danger-soft text-danger';
  }
  if (source.state === 'connected' && !isSourceStale(source.lastSyncedAt)) {
    return 'bg-ok-soft text-ok';
  }
  return 'bg-surface-2 text-muted';
}

export interface NoLlmPanelProps {
  compact?: boolean;
  onSavePrompt?: (chip: BenchmarkQuestionChip) => void;
}

export function NoLlmPanel({ compact = false, onSavePrompt }: NoLlmPanelProps) {
  const queryClient = useQueryClient();
  const healthQuery = useQuery(healthQueryOptions(wb2Client));
  const sources = healthQuery.data?.sources ?? FALLBACK_SOURCES;
  const [copiedChipId, setCopiedChipId] = useState<string | null>(null);

  const syncMutation = useMutation({
    ...triggerParallelSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: wb2Keys.health() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
      ]);
    },
  });

  const isSyncing =
    syncMutation.isPending || sources.some((source) => source.state === 'syncing');

  const handleCopyChip = async (chip: BenchmarkQuestionChip) => {
    await copyText(chip.prompt);
    setCopiedChipId(chip.id);
  };

  return (
    <section
      aria-label="No-LLM Mode and Benchmark Questions"
      className="rounded-[18px] border border-line bg-surface p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft text-accent px-2.5 py-0.5 text-xs font-bold">
              <Sparkles className="w-3 h-3" aria-hidden="true" />
              No-LLM Mode
            </span>
            <span className="text-xs text-muted">Zero API cost</span>
          </div>
          {!compact && (
            <p className="text-xs text-muted">
              No Ollama or BYO API key configured. Copy any benchmark prompt into your Local IDE /
              Antigravity chat (using <code className="text-ink">ask-wb2</code>) or another AI.
            </p>
          )}
        </div>

        <button
          type="button"
          disabled={isSyncing}
          onClick={() => syncMutation.mutate(undefined)}
          className="min-h-8 px-3 py-1 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{isSyncing ? 'Refreshing…' : 'Refresh / Sync'}</span>
        </button>
      </div>

      {/* Per-source freshness */}
      <div
        aria-label="Ask WB2 source freshness"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
      >
        {sources.map((source) => {
          const freshness = formatSyncFreshness(source.lastSyncedAt);
          const stale = source.state === 'connected' && isSourceStale(source.lastSyncedAt);
          const statusLabel =
            source.state === 'needs-reconnect'
              ? 'Needs reconnect'
              : source.state === 'error'
                ? 'Sync error'
                : source.state === 'disconnected'
                  ? 'Disconnected'
                  : stale
                    ? `Stale (${freshness})`
                    : freshness;

          return (
            <div
              key={source.source}
              data-testid={`ask-wb2-freshness-${source.source}`}
              className="rounded-xl border border-line bg-surface-2 px-3 py-2 flex items-center justify-between gap-2"
            >
              <span className="text-xs font-bold text-ink truncate">{source.label}</span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full num whitespace-nowrap ${getSourceBadgeClass(source)}`}
              >
                {statusLabel}
              </span>
            </div>
          );
        })}
      </div>

      {/* 6 one-click copy benchmark question chips */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-muted">
            Benchmark Questions (1-Click Copy)
          </h3>
          <span aria-live="polite" className="text-[11px] font-semibold text-accent">
            {copiedChipId ? 'Copied to clipboard' : ''}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {ASK_WB2_BENCHMARK_QUESTIONS.map((chip) => {
            const isCopied = copiedChipId === chip.id;
            return (
              <div
                key={chip.id}
                className="rounded-xl border border-line bg-bg p-2.5 flex items-start justify-between gap-2"
              >
                <button
                  type="button"
                  onClick={() => void handleCopyChip(chip)}
                  className="flex-1 text-left min-w-0 group"
                  aria-label={`Copy prompt: ${chip.label}`}
                >
                  <div className="text-xs font-bold text-ink group-hover:text-accent transition flex items-center gap-1.5">
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-ok shrink-0" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{chip.label}</span>
                  </div>
                  <p className="text-[11px] text-muted mt-1 line-clamp-2">{chip.prompt}</p>
                </button>
                {onSavePrompt && (
                  <button
                    type="button"
                    onClick={() => onSavePrompt(chip)}
                    className="shrink-0 min-h-7 px-2 py-1 rounded-lg border border-line-strong bg-surface text-[11px] font-semibold text-ink hover:bg-surface-2 transition"
                    aria-label={`Save prompt to Conversation: ${chip.label}`}
                  >
                    Save
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
