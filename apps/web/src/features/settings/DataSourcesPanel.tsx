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
import type { DataSourceId, SyncSourceStatus } from '@wb2/core/types';
import { Clock, History, Link2, RefreshCw, Unlink } from 'lucide-react';
import { useShellPreferences, wb2Client } from '../../app/providers.js';
import { buildOAuthStartHref } from '../sync/oauth-links.js';

interface SourceCardMeta {
  source: DataSourceId;
  label: string;
  connectLabel: string;
  description: string;
  supportsFullBackfill?: boolean;
}

const SOURCE_CARDS: readonly SourceCardMeta[] = [
  {
    source: 'fitbod',
    label: 'Fitbod MCP',
    connectLabel: 'Connect Fitbod MCP',
    description:
      'OAuth 2.1 + PKCE + CIMD over Streamable HTTP (365d initial backfill, 7-day rolling incremental sync, optional full-history backfill).',
    supportsFullBackfill: true,
  },
  {
    source: 'google-health',
    label: 'Google Health',
    connectLabel: 'Connect Google Health',
    description:
      'Local loopback OAuth (365d initial backfill, 7-day rolling incremental sync via dailyRollUp & reconcile).',
  },
];

function fallbackStatusFor(meta: SourceCardMeta): SyncSourceStatus {
  return {
    source: meta.source,
    label: meta.label,
    state: 'disconnected',
    lastSyncedAt: null,
    detail: 'Not connected yet',
  };
}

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
  const { activeNav } = useShellPreferences();
  const queryClient = useQueryClient();
  const healthQuery = useQuery(healthQueryOptions(wb2Client));

  const syncMutation = useMutation({
    ...triggerSyncMutationOptions(wb2Client),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: wb2Keys.health() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.feeds() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.workoutDetails() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.activityDetails() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.personalRecordsAll() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.biometricsAll() }),
      ]);
    },
  });

  const disconnectMutation = useMutation({
    ...disconnectSourceMutationOptions(wb2Client),
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: wb2Keys.health() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.feeds() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.workoutDetails() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.activityDetails() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.personalRecordsAll() }),
        queryClient.invalidateQueries({ queryKey: wb2Keys.biometricsAll() }),
      ]);
    },
  });

  const activeSyncSource: DataSourceId | null = !syncMutation.isPending
    ? null
    : typeof syncMutation.variables === 'string'
      ? syncMutation.variables
      : (syncMutation.variables?.source ?? null);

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
          Connect Fitbod MCP and Google Health independently. Rotating OAuth tokens and normalized
          SI health records stay in your local SQLite database.
        </p>
      </div>

      <div className="space-y-3">
        {SOURCE_CARDS.map((meta) => {
          const status =
            healthQuery.data?.sources.find((s) => s.source === meta.source) ??
            fallbackStatusFor(meta);
          const badge = statusBadgeMeta(status);
          const remainingHours = status.expiringSoon
            ? getRefreshTokenRemainingHours(status.refreshTokenExpiresAt)
            : null;
          const isConnectedOrErrored = status.state !== 'disconnected';
          const isSyncBusy = activeSyncSource === meta.source || status.state === 'syncing';
          const isDisconnecting =
            disconnectMutation.isPending && disconnectMutation.variables === meta.source;
          const isConfigured = status.oauthConfigured !== false;
          const connectHref = buildOAuthStartHref(meta.source, activeNav);

          return (
            <div
              key={meta.source}
              data-testid={`source-card-${meta.source}`}
              className="rounded-xl border border-line bg-bg p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-ink">{meta.label}</span>
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  {status.expiringSoon && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      {remainingHours !== null
                        ? `Expires in ≤ 24h (${remainingHours}h left)`
                        : 'Expires in ≤ 24h'}
                    </span>
                  )}
                </div>

                <p className="text-xs text-muted num">
                  Last synced: {formatSyncFreshness(status.lastSyncedAt)}
                  {status.detail && status.state !== 'connected' ? ` · ${status.detail}` : ''}
                </p>

                <p className="text-xs text-muted">{meta.description}</p>

                {meta.source === 'google-health' && !isConfigured && (
                  <p className="text-xs text-accent-2">
                    Add Google OAuth credentials to your gitignored <code>.env</code> or{' '}
                    <code>client_secret.json</code> at the repo root, then restart the server.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isConnectedOrErrored ? (
                  <a
                    href={isConfigured ? connectHref : undefined}
                    aria-disabled={!isConfigured}
                    tabIndex={isConfigured ? undefined : -1}
                    className={`min-h-9 px-3.5 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 ${
                      !isConfigured ? 'opacity-50 pointer-events-none' : ''
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{meta.connectLabel}</span>
                  </a>
                ) : (
                  <>
                    <button
                      type="button"
                      aria-label={`Sync ${meta.label}`}
                      disabled={isSyncBusy}
                      onClick={() => syncMutation.mutate(meta.source)}
                      className="min-h-9 px-3.5 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${isSyncBusy ? 'animate-spin' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{isSyncBusy ? 'Syncing…' : 'Sync Now'}</span>
                    </button>

                    {meta.supportsFullBackfill && (
                      <button
                        type="button"
                        aria-label={`Full History Backfill ${meta.label}`}
                        disabled={isSyncBusy}
                        onClick={() => syncMutation.mutate({ source: meta.source, mode: 'full' })}
                        className="min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
                      >
                        <History className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Full Backfill</span>
                      </button>
                    )}

                    {(status.state === 'needs-reconnect' || status.expiringSoon) && (
                      <a
                        href={connectHref}
                        className="min-h-9 px-3 py-1.5 rounded-xl bg-accent-2 text-accent-2-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90"
                      >
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reconnect</span>
                      </a>
                    )}

                    <button
                      type="button"
                      aria-label={`Disconnect ${meta.label}`}
                      disabled={isDisconnecting}
                      onClick={() => disconnectMutation.mutate(meta.source)}
                      className="min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition hover:bg-surface-2 disabled:opacity-50"
                    >
                      <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isDisconnecting ? 'Disconnecting…' : 'Disconnect'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
