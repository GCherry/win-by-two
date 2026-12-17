import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  formatSyncFreshness,
  getRefreshTokenRemainingHours,
} from '@wb2/core/domain';
import {
  disconnectSourceMutationOptions,
  healthQueryOptions,
  triggerSyncMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { SyncSourceStatus } from '@wb2/core/types';
import { Clock, Link2, RefreshCw, Unlink } from 'lucide-react';
import { wb2Client } from '../../app/providers.js';

const FALLBACK_GOOGLE_STATUS: SyncSourceStatus = {
  source: 'google-health',
  label: 'Google Health',
  state: 'disconnected',
  lastSyncedAt: null,
  detail: 'Not connected yet',
};

function statusBadgeMeta(status: SyncSourceStatus): { label: string; className: string } {
  if (status.state === 'connected') {
    return { label: 'Connected', className: 'bg-ok-soft text-ok' };
  }
  if (status.state === 'syncing') {
    return { label: 'Syncing…', className: 'bg-accent-2-soft text-accent-2' };
  }
  if (status.state === 'needs-reconnect') {
    return { label: 'Reconnect Needed', className: 'bg-danger-soft text-danger' };
  }
  if (status.state === 'error') {
    return { label: 'Sync Error', className: 'bg-danger-soft text-danger' };
  }
  return { label: 'Disconnected', className: 'bg-surface-2 text-muted' };
}

export function DataSourcesPanel() {
  const queryClient = useQueryClient();
  const healthQuery = useQuery(healthQueryOptions(wb2Client));

  const syncMutation = useMutation({
    ...triggerSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: wb2Keys.health() });
    },
  });

  const disconnectMutation = useMutation({
    ...disconnectSourceMutationOptions(wb2Client),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: wb2Keys.health() });
    },
  });

  const googleStatus =
    healthQuery.data?.sources.find((s) => s.source === 'google-health') ?? FALLBACK_GOOGLE_STATUS;
  const badge = statusBadgeMeta(googleStatus);
  const remainingHours = googleStatus.expiringSoon
    ? getRefreshTokenRemainingHours(googleStatus.refreshTokenExpiresAt)
    : null;
  const isConnectedOrErrored = googleStatus.state !== 'disconnected';
  const isSyncBusy = syncMutation.isPending || googleStatus.state === 'syncing';
  const isConfigured = googleStatus.oauthConfigured !== false;

  return (
    <section
      aria-labelledby="data-sources-heading"
      className="rounded-[18px] border border-line bg-surface p-6 space-y-4"
    >
      <div>
        <h2 id="data-sources-heading" className="display-type text-xl text-ink">
          Data Sources &amp; Connections
        </h2>
        <p className="text-xs text-muted mt-1">
          Connect Google Health via local loopback OAuth (`365d` initial backfill, 7-day rolling
          incremental sync). Tokens stay in your local SQLite database.
        </p>
      </div>

      <div className="rounded-xl border border-line bg-bg p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink">Google Health</span>
            <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${badge.className}`}>
              {badge.label}
            </span>
            {googleStatus.expiringSoon && (
              <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
                <Clock className="w-3 h-3" aria-hidden="true" />
                {remainingHours !== null
                  ? `Expires in ≤ 24h (${remainingHours}h left)`
                  : 'Expires in ≤ 24h'}
              </span>
            )}
          </div>

          <p className="text-xs text-muted num">
            Last synced: {formatSyncFreshness(googleStatus.lastSyncedAt)}
            {googleStatus.detail && googleStatus.state !== 'connected'
              ? ` · ${googleStatus.detail}`
              : ''}
          </p>

          {!isConfigured && (
            <p className="text-xs text-accent-2">
              Add Google OAuth credentials to your gitignored <code>.env</code> or{' '}
              <code>client_secret.json</code> at the repo root, then restart the server.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isConnectedOrErrored ? (
            <a
              href={isConfigured ? '/auth/google/start?returnTo=/' : undefined}
              aria-disabled={!isConfigured}
              tabIndex={isConfigured ? undefined : -1}
              className={`min-h-9 px-3.5 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 ${
                !isConfigured ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Connect Google Health</span>
            </a>
          ) : (
            <>
              <button
                type="button"
                disabled={isSyncBusy}
                onClick={() => syncMutation.mutate('google-health')}
                className="min-h-9 px-3 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isSyncBusy ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isSyncBusy ? 'Syncing…' : 'Sync Now'}</span>
              </button>

              {(googleStatus.state === 'needs-reconnect' || googleStatus.expiringSoon) && (
                <a
                  href="/auth/google/start?returnTo=/"
                  className="min-h-9 px-3 py-1.5 rounded-xl bg-accent-2 text-accent-2-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reconnect</span>
                </a>
              )}

              <button
                type="button"
                disabled={disconnectMutation.isPending}
                onClick={() => disconnectMutation.mutate('google-health')}
                className="min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
              >
                <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{disconnectMutation.isPending ? 'Disconnecting…' : 'Disconnect'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
