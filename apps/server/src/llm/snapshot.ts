import type { QueryFreshnessMetadata, QueryName, TimeRange, UnitSystem } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { formatQueryResultMarkdown, runNamedQuery } from '../query/index.js';

const SNAPSHOT_QUERIES: readonly QueryName[] = [
  'recent-training',
  'muscle-balance',
  'recovery',
  'activity-balance',
  'body-trends',
];

export interface StructuredSnapshotResult {
  markdown: string;
  queries: QueryName[];
  freshness: QueryFreshnessMetadata;
  windowRange: TimeRange;
  from: string | null;
  to: string | null;
}

/**
 * Builds a compact read-only Markdown data snapshot for Ollama models without tool calling.
 */
export function buildStructuredSnapshot(
  db: Wb2Database,
  options: { range: TimeRange; units: UnitSystem; now: Date },
): StructuredSnapshotResult {
  const blocks: string[] = [];
  let latestFreshness: QueryFreshnessMetadata | null = null;
  let from: string | null = null;
  let to: string | null = null;

  for (const name of SNAPSHOT_QUERIES) {
    const envelope = runNamedQuery(db, name, {
      range: options.range,
      units: options.units,
      limit: 10,
      now: options.now,
    });
    if (!latestFreshness) {
      latestFreshness = envelope.freshness;
    }
    const windowData = envelope.data as { window?: { from?: string | null; to?: string } };
    if (windowData.window) {
      if (from === null && windowData.window.from) {
        from = windowData.window.from;
      }
      if (to === null && windowData.window.to) {
        to = windowData.window.to;
      }
    }
    blocks.push(formatQueryResultMarkdown(envelope));
  }

  return {
    markdown: blocks.join('\n\n---\n\n'),
    queries: [...SNAPSHOT_QUERIES],
    freshness:
      latestFreshness ??
      runNamedQuery(db, 'status', { units: options.units, now: options.now }).freshness,
    windowRange: options.range,
    from,
    to,
  };
}
