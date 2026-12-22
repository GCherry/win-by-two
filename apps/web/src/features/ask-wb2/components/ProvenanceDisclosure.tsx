import type { ConversationMessageProvenance } from '@wb2/core/types';
import { ChevronRight, Database } from 'lucide-react';

export interface ProvenanceDisclosureProps {
  metadata: ConversationMessageProvenance | null;
}

export function ProvenanceDisclosure({ metadata }: ProvenanceDisclosureProps) {
  if (!metadata) {
    return null;
  }

  const queries = metadata.queries ?? [];
  const sourceEntries = metadata.sources
    ? (['fitbod', 'google-health'] as const)
        .filter((k) => metadata.sources?.[k] !== undefined)
        .map((k) => ({ id: k, entry: metadata.sources![k]! }))
    : [];

  const hasContent =
    queries.length > 0 ||
    metadata.windowRange !== undefined ||
    sourceEntries.length > 0 ||
    Boolean(metadata.provider) ||
    metadata.mode === 'snapshot-fallback' ||
    Boolean(metadata.partialSource);

  if (!hasContent) {
    return null;
  }

  return (
    <details
      data-testid="provenance-disclosure"
      className="group rounded-lg border border-line bg-bg/70 text-[11px] text-muted"
    >
      <summary className="cursor-pointer list-none px-2.5 py-1.5 flex flex-wrap items-center gap-1.5 select-none hover:text-ink transition">
        <ChevronRight
          className="w-3.5 h-3.5 shrink-0 transition-transform group-open:rotate-90"
          aria-hidden="true"
        />
        <Database className="w-3 h-3 shrink-0 text-accent" aria-hidden="true" />
        <span className="font-bold text-ink">Data used</span>
        {queries.length > 0 && (
          <span className="px-1.5 py-0.5 rounded-md bg-surface-2 text-ink num">
            {queries.length} {queries.length === 1 ? 'query' : 'queries'}
          </span>
        )}
        {metadata.windowRange && (
          <span className="px-1.5 py-0.5 rounded-md bg-surface-2 text-ink num">
            {metadata.windowRange}
          </span>
        )}
        {metadata.partialSource && (
          <span className="px-1.5 py-0.5 rounded-md bg-danger-soft text-danger font-semibold">
            Partial source
          </span>
        )}
        {metadata.mode === 'snapshot-fallback' && (
          <span className="px-1.5 py-0.5 rounded-md bg-accent-2-soft text-accent-2 font-semibold">
            Snapshot fallback
          </span>
        )}
      </summary>

      <div className="px-3 pb-2.5 pt-1.5 border-t border-line space-y-1.5 leading-relaxed">
        {queries.length > 0 && (
          <div>
            <span className="font-semibold text-ink">Queries: </span>
            <span className="font-mono text-[10px]">{queries.join(', ')}</span>
          </div>
        )}

        {(metadata.windowRange || metadata.from || metadata.to) && (
          <div className="num">
            <span className="font-semibold text-ink">Window: </span>
            <span>
              {metadata.windowRange ?? 'Custom'}
              {metadata.from || metadata.to
                ? ` (${(metadata.from ?? 'start').slice(0, 10)} → ${(metadata.to ?? 'now').slice(0, 10)})`
                : ''}
            </span>
          </div>
        )}

        {sourceEntries.length > 0 && (
          <div className="space-y-0.5">
            <span className="font-semibold text-ink">Sources:</span>
            <ul className="pl-3 space-y-0.5">
              {sourceEntries.map(({ id, entry }) => (
                <li key={id} className="num">
                  <span className="font-medium text-ink">
                    {id === 'fitbod' ? 'Fitbod MCP' : 'Google Health'}:
                  </span>{' '}
                  {entry.state}
                  {entry.freshnessLabel ? ` (${entry.freshnessLabel})` : ''}
                </li>
              ))}
            </ul>
          </div>
        )}

        {(metadata.provider || metadata.model) && (
          <div>
            <span className="font-semibold text-ink">Model: </span>
            <span>{[metadata.provider, metadata.model].filter(Boolean).join(' / ')}</span>
          </div>
        )}

        {metadata.mode === 'snapshot-fallback' && metadata.fallbackReason && (
          <div className="text-accent-2">
            <span className="font-semibold">Fallback: </span>
            <span>{metadata.fallbackReason}</span>
          </div>
        )}
      </div>
    </details>
  );
}
