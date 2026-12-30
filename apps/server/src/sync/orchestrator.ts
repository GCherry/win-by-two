import { isSourceStale } from '@wb2/core/domain';
import type {
  DataSourceId,
  ParallelSyncResponse,
  ParallelSyncSourceOutcome,
  PelotonParallelSyncOutcome,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import type { FitbodMcpClient } from '../fitbod/client.js';
import type { FitbodOAuthConfig } from '../fitbod/config.js';
import { classifyFitbodError } from '../fitbod/errors.js';
import { syncFitbod } from '../fitbod/sync.js';
import type { GoogleOAuthConfig } from '../google/config.js';
import { classifyGoogleError } from '../google/errors.js';
import { syncGoogleHealth } from '../google/sync.js';
import { loadPelotonConfig, type PelotonConfig } from '../peloton/config.js';
import { classifyPelotonError } from '../peloton/errors.js';
import { getPelotonConnectionStatus } from '../peloton/oauth.js';
import { syncPeloton } from '../peloton/sync.js';
import type { ServerFetch } from '../shared/oauth-common.js';

export interface ParallelSyncOptions {
  sources?: readonly DataSourceId[];
  onlyStale?: boolean;
  includePeloton?: boolean;
  googleOAuthConfig: GoogleOAuthConfig | null;
  fitbodOAuthConfig: FitbodOAuthConfig;
  pelotonConfig?: PelotonConfig;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
}

const ALL_SOURCES: readonly DataSourceId[] = ['fitbod', 'google-health'];

export async function runParallelSync(
  db: Wb2Database,
  options: ParallelSyncOptions,
): Promise<ParallelSyncResponse> {
  const getNow = () => (options.now ? options.now() : new Date());
  const nowDate = getNow();
  const nowMs = nowDate.getTime();
  const onlyStale = options.onlyStale ?? false;
  const requestedSet = new Set<DataSourceId>(
    options.sources && options.sources.length > 0 ? options.sources : ALL_SOURCES,
  );
  const includePeloton =
    options.includePeloton ?? !(options.sources && options.sources.length > 0);

  const initialStatuses = getSyncSourceStatuses(db, {
    nowMs,
    googleOAuthConfigured: options.googleOAuthConfig !== null,
    fitbodOAuthConfigured: true,
  });
  const statusBySource = new Map(initialStatuses.map((s) => [s.source, s]));

  const outcomes = new Map<DataSourceId, ParallelSyncSourceOutcome>();

  const runForSource = async (source: DataSourceId): Promise<ParallelSyncSourceOutcome> => {
    const currentStatus = statusBySource.get(source)!;

    if (!requestedSet.has(source)) {
      return {
        source,
        outcome: 'skipped',
        reason: 'not_requested',
        status: currentStatus,
      };
    }

    if (currentStatus.state === 'disconnected' || currentStatus.state === 'needs-reconnect') {
      return {
        source,
        outcome: 'skipped',
        reason: currentStatus.state,
        status: currentStatus,
      };
    }

    if (onlyStale && !isSourceStale(currentStatus.lastSyncedAt, nowMs)) {
      return {
        source,
        outcome: 'skipped',
        reason: 'fresh',
        status: currentStatus,
      };
    }

    try {
      if (source === 'fitbod') {
        const result = await syncFitbod(db, options.fitbodOAuthConfig, {
          fetchFn: options.fetchFn,
          now: getNow,
          sleep: options.sleep,
          mcpClientFactory: options.fitbodMcpClientFactory,
        });
        return {
          source,
          outcome: 'synced',
          result,
          status: result.status,
        };
      }

      const result = await syncGoogleHealth(db, options.googleOAuthConfig, {
        fetchFn: options.fetchFn,
        now: getNow,
        sleep: options.sleep,
      });
      return {
        source,
        outcome: 'synced',
        result,
        status: result.status,
      };
    } catch (err) {
      const classified =
        source === 'fitbod' ? classifyFitbodError(err) : classifyGoogleError(err);
      const refreshedStatuses = getSyncSourceStatuses(db, {
        nowMs: getNow().getTime(),
        googleOAuthConfigured: options.googleOAuthConfig !== null,
        fitbodOAuthConfigured: true,
      });
      return {
        source,
        outcome: 'error',
        errorCode: classified.code,
        errorMessage: classified.userMessage,
        status: refreshedStatuses.find((s) => s.source === source)!,
      };
    }
  };

  const runForPeloton = async (): Promise<PelotonParallelSyncOutcome> => {
    const status = getPelotonConnectionStatus(db, { nowMs });
    if (status.state === 'disconnected' || status.state === 'needs-reconnect') {
      return {
        source: 'peloton',
        outcome: 'skipped',
        reason: status.state,
        status,
      };
    }
    if (onlyStale && !isSourceStale(status.lastSyncedAt, nowMs)) {
      return {
        source: 'peloton',
        outcome: 'skipped',
        reason: 'fresh',
        status,
      };
    }
    try {
      const result = await syncPeloton(db, options.pelotonConfig ?? loadPelotonConfig(), {
        fetchFn: options.fetchFn,
        now: getNow,
        sleep: options.sleep,
      });
      return {
        source: 'peloton',
        outcome: 'synced',
        result,
        status: result.status,
      };
    } catch (err) {
      const classified = classifyPelotonError(err);
      return {
        source: 'peloton',
        outcome: 'error',
        errorCode: classified.code,
        errorMessage: classified.userMessage,
        status: getPelotonConnectionStatus(db, { nowMs: getNow().getTime() }),
      };
    }
  };

  const [sourceSettled, pelotonSettled] = await Promise.all([
    Promise.allSettled(ALL_SOURCES.map((source) => runForSource(source))),
    includePeloton ? Promise.allSettled([runForPeloton()]) : Promise.resolve(null),
  ]);

  ALL_SOURCES.forEach((source, idx) => {
    const item = sourceSettled[idx]!;
    if (item.status === 'fulfilled') {
      outcomes.set(source, item.value);
    } else {
      const classified =
        source === 'fitbod' ? classifyFitbodError(item.reason) : classifyGoogleError(item.reason);
      const refreshedStatuses = getSyncSourceStatuses(db, {
        nowMs: getNow().getTime(),
        googleOAuthConfigured: options.googleOAuthConfig !== null,
        fitbodOAuthConfigured: true,
      });
      outcomes.set(source, {
        source,
        outcome: 'error',
        errorCode: classified.code,
        errorMessage: classified.userMessage,
        status: refreshedStatuses.find((s) => s.source === source)!,
      });
    }
  });

  let pelotonOutcome: PelotonParallelSyncOutcome | undefined;
  if (pelotonSettled) {
    const item = pelotonSettled[0]!;
    if (item.status === 'fulfilled') {
      pelotonOutcome = item.value;
    } else {
      const classified = classifyPelotonError(item.reason);
      pelotonOutcome = {
        source: 'peloton',
        outcome: 'error',
        errorCode: classified.code,
        errorMessage: classified.userMessage,
        status: getPelotonConnectionStatus(db, { nowMs: getNow().getTime() }),
      };
    }
  }

  return {
    triggeredAt: nowDate.toISOString(),
    onlyStale,
    results: {
      fitbod: outcomes.get('fitbod')!,
      'google-health': outcomes.get('google-health')!,
    },
    ...(pelotonOutcome ? { peloton: pelotonOutcome } : {}),
  };
}
