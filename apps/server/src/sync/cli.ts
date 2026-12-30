import type {
  DataSourceId,
  ParallelSyncResponse,
  ParallelSyncSourceOutcome,
  PelotonParallelSyncOutcome,
  SyncStateSource,
} from '@wb2/core/types';
import { maybeRunPostSyncAutoBackup } from '../backup/engine.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import type { FitbodMcpClient } from '../fitbod/client.js';
import { loadFitbodOAuthConfig, type FitbodOAuthConfig } from '../fitbod/config.js';
import { loadGoogleOAuthConfig, type GoogleOAuthConfig } from '../google/config.js';
import { loadPelotonConfig, type PelotonConfig } from '../peloton/config.js';
import { classifyPelotonError } from '../peloton/errors.js';
import { getPelotonConnectionStatus } from '../peloton/oauth.js';
import { syncPeloton } from '../peloton/sync.js';
import type { ServerFetch } from '../shared/oauth-common.js';
import { runParallelSync, type ParallelSyncOptions } from './orchestrator.js';

export interface SyncCliDependencies {
  dbHandle?: Wb2DbHandle;
  env?: NodeJS.ProcessEnv;
  googleOAuthConfig?: GoogleOAuthConfig | null;
  fitbodOAuthConfig?: FitbodOAuthConfig;
  pelotonConfig?: PelotonConfig;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  runSyncFn?: (
    db: Wb2DbHandle['db'],
    options: ParallelSyncOptions,
  ) => Promise<ParallelSyncResponse>;
}

export interface SyncCliParsedArgs {
  flags: Map<string, string[]>;
  booleans: Set<string>;
  format: 'json' | 'markdown';
  dbPath?: string;
}

const VALID_CORE_SOURCES: readonly DataSourceId[] = ['fitbod', 'google-health'];
const VALID_CLI_SOURCES: readonly SyncStateSource[] = ['fitbod', 'google-health', 'peloton'];

export function formatSyncHelp(): string {
  return [
    'Usage: wb2 sync [options]',
    '',
    'Options:',
    '  --source <fitbod|google-health|peloton>  Sync specific source (repeatable or comma-separated)',
    '  --peloton                                Sync Peloton Enrichment Sidecar only',
    '  --full                                   Run full-history backfill (with --peloton)',
    '  --only-stale                             Skip sources synced within the last hour',
    '  --format <json|markdown>                 Output format (default: json)',
    '  --markdown                               Shorthand for --format markdown',
    '  --db <path>                              Override SQLite DB path',
  ].join('\n');
}

type AnyOutcome = ParallelSyncSourceOutcome | PelotonParallelSyncOutcome;

function formatSyncOutcomeLine(outcome: AnyOutcome): string {
  if (outcome.outcome === 'synced') {
    const counts = outcome.result?.counts;
    const summary = counts
      ? Object.entries(counts)
          .filter(([, v]) => typeof v === 'number' && v > 0)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')
      : '';
    return `- **${outcome.status.label} (${outcome.source}):** synced (${outcome.result?.mode ?? 'incremental'})${summary ? ` [${summary}]` : ''}`;
  }
  if (outcome.outcome === 'error') {
    const code = outcome.errorCode ?? outcome.status.errorCode ?? 'unknown_error';
    const msg = outcome.errorMessage ?? outcome.status.detail ?? 'Sync failed';
    return `- **${outcome.status.label} (${outcome.source}):** ERROR [${code}] ${msg}`;
  }
  const reason = outcome.reason ?? 'skipped';
  const detail = outcome.status.detail ? ` — ${outcome.status.detail}` : '';
  const code = outcome.status.errorCode ? ` [${outcome.status.errorCode}]` : '';
  return `- **${outcome.status.label} (${outcome.source}):** skipped (${reason})${code}${detail}`;
}

function isOutcomeFailure(outcome: AnyOutcome, treatDisconnectedAsFailure: boolean): boolean {
  if (outcome.outcome === 'error') return true;
  if (outcome.outcome === 'skipped') {
    if (outcome.reason === 'needs-reconnect') return true;
    if (outcome.reason === 'disconnected' && treatDisconnectedAsFailure) return true;
  }
  return false;
}

function formatSyncFailureSummary(
  outcomes: readonly AnyOutcome[],
  treatDisconnectedAsFailure: boolean,
): string {
  return outcomes
    .filter((o) => isOutcomeFailure(o, treatDisconnectedAsFailure))
    .map((o) => {
      if (o.outcome === 'error') {
        return `${o.source}: [${o.errorCode ?? 'error'}] ${o.errorMessage ?? o.status.detail ?? 'Sync failed'}`;
      }
      const code = o.status.errorCode ?? o.reason ?? 'skipped';
      return `${o.source}: [${code}] ${o.status.detail ?? o.reason ?? 'Reconnect required'}`;
    })
    .join('\n');
}

async function runExplicitPelotonOnly(
  dbHandle: Wb2DbHandle,
  deps: SyncCliDependencies,
  options: { full: boolean; format: 'json' | 'markdown' },
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const getNow = () => (deps.now ? deps.now() : new Date());
  const nowDate = getNow();
  const initialStatus = getPelotonConnectionStatus(dbHandle.db, { nowMs: nowDate.getTime() });
  let pelotonOutcome: PelotonParallelSyncOutcome;

  if (initialStatus.state === 'disconnected' || initialStatus.state === 'needs-reconnect') {
    pelotonOutcome = {
      source: 'peloton',
      outcome: 'skipped',
      reason: initialStatus.state,
      status: initialStatus,
    };
  } else {
    try {
      const result = await syncPeloton(dbHandle.db, deps.pelotonConfig ?? loadPelotonConfig(), {
        mode: options.full ? 'full' : 'default',
        fetchFn: deps.fetchFn,
        now: getNow,
        sleep: deps.sleep,
      });
      await maybeRunPostSyncAutoBackup(dbHandle, { env: deps.env, now: getNow });
      pelotonOutcome = {
        source: 'peloton',
        outcome: 'synced',
        result,
        status: result.status,
      };
    } catch (err) {
      const classified = classifyPelotonError(err);
      pelotonOutcome = {
        source: 'peloton',
        outcome: 'error',
        errorCode: classified.code,
        errorMessage: classified.userMessage,
        status: getPelotonConnectionStatus(dbHandle.db, { nowMs: getNow().getTime() }),
      };
    }
  }

  const hasFailure = isOutcomeFailure(pelotonOutcome, true);
  const stdout =
    options.format === 'markdown'
      ? [
          '## WB2 Sync',
          '',
          `- **Triggered at:** ${nowDate.toISOString()}`,
          `- **Full backfill:** ${options.full}`,
          '',
          formatSyncOutcomeLine(pelotonOutcome),
        ].join('\n')
      : JSON.stringify(pelotonOutcome, null, 2);

  return {
    exitCode: hasFailure ? 1 : 0,
    stdout,
    stderr: hasFailure ? formatSyncFailureSummary([pelotonOutcome], true) : '',
  };
}

export async function handleSyncCommand(
  parsed: SyncCliParsedArgs,
  deps: SyncCliDependencies,
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatSyncHelp(), stderr: '' };
  }

  const rawSources = parsed.flags.get('source') ?? [];
  const requestedCore: DataSourceId[] = [];
  let explicitPeloton = parsed.booleans.has('peloton');
  const full = parsed.booleans.has('full');

  for (const item of rawSources) {
    for (const part of item.split(',')) {
      const trimmed = part.trim() as SyncStateSource;
      if (!trimmed) continue;
      if (!VALID_CLI_SOURCES.includes(trimmed)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `Invalid --source "${trimmed}". Expected "fitbod", "google-health", or "peloton".`,
        };
      }
      if (trimmed === 'peloton') {
        explicitPeloton = true;
      } else if (!requestedCore.includes(trimmed)) {
        requestedCore.push(trimmed);
      }
    }
  }

  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(parsed.dbPath);

  try {
    if (explicitPeloton && requestedCore.length === 0) {
      return await runExplicitPelotonOnly(dbHandle, deps, { full, format: parsed.format });
    }

    const googleOAuthConfig =
      deps.googleOAuthConfig !== undefined ? deps.googleOAuthConfig : loadGoogleOAuthConfig();
    const fitbodOAuthConfig = deps.fitbodOAuthConfig ?? loadFitbodOAuthConfig();
    const pelotonConfig = deps.pelotonConfig ?? loadPelotonConfig();
    const syncRunner = deps.runSyncFn ?? runParallelSync;

    const explicitSelection = requestedCore.length > 0 || explicitPeloton;
    const includePeloton = explicitPeloton || requestedCore.length === 0;

    const result = await syncRunner(dbHandle.db, {
      sources: requestedCore.length > 0 ? requestedCore : undefined,
      includePeloton,
      onlyStale: parsed.booleans.has('only-stale'),
      googleOAuthConfig,
      fitbodOAuthConfig,
      pelotonConfig,
      fetchFn: deps.fetchFn,
      now: deps.now,
      sleep: deps.sleep,
      fitbodMcpClientFactory: deps.fitbodMcpClientFactory,
    });

    if (
      Object.values(result.results).some((r) => r.outcome === 'synced') ||
      result.peloton?.outcome === 'synced'
    ) {
      await maybeRunPostSyncAutoBackup(dbHandle, { env: deps.env, now: deps.now });
    }

    const targetCoreSources: DataSourceId[] =
      requestedCore.length > 0 ? requestedCore : [...VALID_CORE_SOURCES];
    const coreOutcomes = targetCoreSources.map((src) => result.results[src]);
    const displayOutcomes: AnyOutcome[] =
      result.peloton && (explicitPeloton || !explicitSelection)
        ? [...coreOutcomes, result.peloton]
        : coreOutcomes;
    const strictFailureOutcomes: AnyOutcome[] = explicitPeloton && result.peloton
      ? [...coreOutcomes, result.peloton]
      : coreOutcomes;

    const allTargetDisconnected =
      coreOutcomes.length > 0 &&
      coreOutcomes.every((o) => o.outcome === 'skipped' && o.reason === 'disconnected');
    const treatDisconnectedAsFailure = explicitSelection || allTargetDisconnected;
    const hasFailure = strictFailureOutcomes.some((o) =>
      isOutcomeFailure(o, treatDisconnectedAsFailure),
    );

    const stdout =
      parsed.format === 'markdown'
        ? [
            '## WB2 Sync',
            '',
            `- **Triggered at:** ${result.triggeredAt}`,
            `- **Only stale:** ${result.onlyStale}`,
            '',
            ...displayOutcomes.map(formatSyncOutcomeLine),
          ].join('\n')
        : JSON.stringify(result, null, 2);

    const stderr = hasFailure
      ? formatSyncFailureSummary(strictFailureOutcomes, treatDisconnectedAsFailure)
      : '';
    return {
      exitCode: hasFailure ? 1 : 0,
      stdout,
      stderr,
    };
  } finally {
    if (ownsDb) {
      dbHandle.close();
    }
  }
}
