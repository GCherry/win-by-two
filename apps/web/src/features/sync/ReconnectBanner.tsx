import type { DataSourceId, SyncSourceStatus } from '@wb2/core/types';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export interface ReconnectBannerProps {
  sources: readonly SyncSourceStatus[];
  isSyncingSource: (source: DataSourceId) => boolean;
  onRetrySync: (source: DataSourceId) => void;
}

function getConnectHref(source: DataSourceId): string {
  const segment = source === 'google-health' ? 'google' : source;
  return `/auth/${segment}/start?returnTo=/`;
}

export function ReconnectBanner({
  sources,
  isSyncingSource,
  onRetrySync,
}: ReconnectBannerProps) {
  const actionable = sources.filter(
    (src) => src.state === 'needs-reconnect' || src.state === 'error',
  );

  if (actionable.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Sync and connection alerts"
      className="border-b border-line bg-danger-soft px-4 py-2.5 space-y-2"
    >
      {actionable.map((src) => {
        const needsReconnect = src.state === 'needs-reconnect';
        const syncing = isSyncingSource(src.source);
        return (
          <div
            key={src.source}
            data-testid={`reconnect-banner-${src.source}`}
            className="flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-start sm:items-center gap-2 text-ink min-w-0">
              <AlertTriangle className="w-4 h-4 text-danger shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-bold">{src.label}:</span>
                <span className="text-ink font-medium">
                  {src.detail ?? (needsReconnect ? 'Reconnect required' : 'Sync failed')}
                </span>
                {src.lastAttemptAt && (
                  <span className="text-muted num">
                    (Last attempt: {new Date(src.lastAttemptAt).toLocaleString()})
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {needsReconnect ? (
                <a
                  href={getConnectHref(src.source)}
                  className="min-h-8 px-3 py-1 rounded-lg bg-danger text-invert-ink font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                >
                  Reconnect {src.label}
                </a>
              ) : (
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => onRetrySync(src.source)}
                  className="min-h-8 px-3 py-1 rounded-lg bg-surface border border-line-strong text-ink font-bold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{syncing ? 'Retrying…' : 'Retry Sync'}</span>
                </button>
              )}
            </div>
          </div>
        );
      })}
    </section>
  );
}
