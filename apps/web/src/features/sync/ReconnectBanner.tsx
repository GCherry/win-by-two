import { getRefreshTokenRemainingHours } from '@wb2/core/domain';
import type { DataSourceId, NavDestination, SyncSourceStatus } from '@wb2/core/types';
import { AlertTriangle, Clock, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { buildOAuthStartHref } from './oauth-links.js';

export interface ReconnectBannerProps {
  sources: readonly SyncSourceStatus[];
  isSyncingSource: (source: DataSourceId) => boolean;
  onRetrySync: (source: DataSourceId) => void;
  activeNav?: NavDestination;
}

export function ReconnectBanner({
  sources,
  isSyncingSource,
  onRetrySync,
  activeNav = 'dashboard',
}: ReconnectBannerProps) {
  const [dismissedExpiringKeys, setDismissedExpiringKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const actionable = sources.filter(
    (src) => src.state === 'needs-reconnect' || src.state === 'error',
  );
  const expiring = sources.filter((src) => {
    if (!src.expiringSoon || src.state === 'needs-reconnect' || src.state === 'error') {
      return false;
    }
    const key = `${src.source}:${src.refreshTokenExpiresAt ?? ''}`;
    return !dismissedExpiringKeys.has(key);
  });

  if (actionable.length === 0 && expiring.length === 0) {
    return null;
  }

  const dismissExpiring = (src: SyncSourceStatus) => {
    const key = `${src.source}:${src.refreshTokenExpiresAt ?? ''}`;
    setDismissedExpiringKeys((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  return (
    <section aria-label="Sync and connection alerts" className="border-b border-line">
      {actionable.length > 0 && (
        <div className="bg-danger-soft px-4 py-2.5 space-y-2">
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
                  <AlertTriangle
                    className="w-4 h-4 text-danger shrink-0 mt-0.5 sm:mt-0"
                    aria-hidden="true"
                  />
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
                      href={buildOAuthStartHref(src.source, activeNav)}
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
        </div>
      )}

      {expiring.length > 0 && (
        <div
          className={`bg-accent-2-soft px-4 py-2.5 space-y-2 ${actionable.length > 0 ? 'border-t border-line' : ''}`}
        >
          {expiring.map((src) => {
            const remainingHours = getRefreshTokenRemainingHours(src.refreshTokenExpiresAt);
            return (
              <div
                key={`expiring-${src.source}`}
                data-testid={`expiring-banner-${src.source}`}
                className="flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-start sm:items-center gap-2 text-ink min-w-0">
                  <Clock
                    className="w-4 h-4 text-accent-2 shrink-0 mt-0.5 sm:mt-0"
                    aria-hidden="true"
                  />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-bold">{src.label}:</span>
                    <span className="text-ink font-medium num">
                      {remainingHours !== null
                        ? `Session expires within 24h (${remainingHours}h left) — reconnect before sync interrupts.`
                        : 'Session expires within 24h — reconnect before sync interrupts.'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href={buildOAuthStartHref(src.source, activeNav)}
                    className="min-h-8 px-3 py-1 rounded-lg bg-accent-2 text-accent-2-ink font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                  >
                    Renew {src.label}
                  </a>
                  <button
                    type="button"
                    aria-label={`Dismiss ${src.label} expiry reminder`}
                    onClick={() => dismissExpiring(src)}
                    className="min-h-7 min-w-7 rounded-lg inline-flex items-center justify-center text-ink hover:bg-surface/60 transition"
                  >
                    <X className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
