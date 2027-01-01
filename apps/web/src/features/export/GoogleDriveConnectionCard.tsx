import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getRefreshTokenRemainingHours } from '@wb2/core/domain';
import {
  disconnectGoogleDriveMutationOptions,
  googleDriveExportStatusQueryOptions,
} from '@wb2/core/hooks';
import type { GoogleDriveExportStatus } from '@wb2/core/types';
import { Clock, Link2, Unlink } from 'lucide-react';
import { useShellPreferences, wb2Client } from '../../app/providers.js';
import { buildGoogleDriveOAuthStartHref } from '../sync/oauth-links.js';

const DEFAULT_DRIVE_STATUS: GoogleDriveExportStatus = {
  source: 'google-drive',
  label: 'Google Drive',
  state: 'disconnected',
  oauthConfigured: true,
  refreshTokenExpiresAt: null,
  expiringSoon: false,
  detail: 'Not connected yet',
};

function badgeMeta(status: GoogleDriveExportStatus): { label: string; className: string } {
  if (status.state === 'connected') {
    return { label: 'Connected', className: 'bg-ok-soft text-ok' };
  }
  if (status.state === 'needs-reconnect') {
    return { label: 'Reconnect Needed', className: 'bg-danger-soft text-danger' };
  }
  return { label: 'Disconnected', className: 'bg-surface-2 text-muted' };
}

export interface GoogleDriveConnectionCardProps {
  compact?: boolean;
  reopenExportModalOnReturn?: boolean;
  enabled?: boolean;
}

export function GoogleDriveConnectionCard({
  compact = false,
  reopenExportModalOnReturn = false,
  enabled = true,
}: GoogleDriveConnectionCardProps) {
  const { activeNav } = useShellPreferences();
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    ...googleDriveExportStatusQueryOptions(wb2Client),
    enabled,
  });
  const status = statusQuery.data ?? DEFAULT_DRIVE_STATUS;
  const badge = badgeMeta(status);

  const disconnectMutation = useMutation(
    disconnectGoogleDriveMutationOptions(wb2Client, queryClient),
  );

  const remainingHours = status.expiringSoon
    ? getRefreshTokenRemainingHours(status.refreshTokenExpiresAt)
    : null;
  const isConfigured = status.oauthConfigured !== false;
  const connectHref = buildGoogleDriveOAuthStartHref(activeNav, reopenExportModalOnReturn);

  if (compact) {
    return (
      <div
        data-testid="google-drive-compact-card"
        className="rounded-xl border border-line bg-bg p-3 flex flex-wrap items-center justify-between gap-2"
      >
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-ink">Google Drive (Sheets)</span>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${badge.className}`}>
              {badge.label}
            </span>
            {status.expiringSoon && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2 num">
                <Clock className="w-3 h-3" aria-hidden="true" />
                {remainingHours !== null ? `Expires ≤ ${remainingHours}h` : 'Expires ≤ 24h'}
              </span>
            )}
          </div>
          <p className="text-[11px] text-muted">
            Separate <code>drive.file</code> token — isolated from Google Health API v4 (ADR-0002).
          </p>
          {!isConfigured && (
            <p className="text-[11px] text-accent-2">
              Add Google OAuth credentials to <code>.env</code> or <code>client_secret.json</code>{' '}
              and restart the server.
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(status.state !== 'connected' || status.expiringSoon) && (
            <a
              href={isConfigured ? connectHref : undefined}
              aria-disabled={!isConfigured}
              tabIndex={isConfigured ? undefined : -1}
              className={`min-h-8 px-3 py-1 rounded-lg bg-accent-2 text-accent-2-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 ${
                !isConfigured ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {status.state === 'disconnected' ? 'Connect Google Drive' : 'Reconnect Google Drive'}
              </span>
            </a>
          )}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="export-integrations-heading"
      className="rounded-[18px] border border-line bg-surface p-6 space-y-4"
    >
      <div>
        <h2 id="export-integrations-heading" className="display-type text-xl text-ink">
          Export Integrations
        </h2>
        <p className="text-xs text-muted mt-1">
          Optional one-click Google Sheets export uses a dedicated <code>drive.file</code> token
          kept strictly separate from Google Health API v4. Offline <code>.xlsx</code> export always
          works without connecting Google Drive.
        </p>
      </div>

      <div
        data-testid="export-card-google-drive"
        className="rounded-xl border border-line bg-bg p-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink">Google Drive</span>
            <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${badge.className}`}>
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
          <p className="text-xs text-muted">{status.detail ?? 'Ready to create Google Sheets.'}</p>
          {!isConfigured && (
            <p className="text-xs text-accent-2">
              Add Google OAuth credentials to your gitignored <code>.env</code> or{' '}
              <code>client_secret.json</code> at the repo root, then restart the server.
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {status.state === 'disconnected' ? (
            <a
              href={isConfigured ? connectHref : undefined}
              aria-disabled={!isConfigured}
              tabIndex={isConfigured ? undefined : -1}
              className={`min-h-9 px-3.5 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 ${
                !isConfigured ? 'opacity-50 pointer-events-none' : ''
              }`}
            >
              <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Connect Google Drive</span>
            </a>
          ) : (
            <>
              {(status.state === 'needs-reconnect' || status.expiringSoon) && (
                <a
                  href={isConfigured ? connectHref : undefined}
                  aria-disabled={!isConfigured}
                  tabIndex={isConfigured ? undefined : -1}
                  className={`min-h-9 px-3 py-1.5 rounded-xl bg-accent-2 text-accent-2-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 ${
                    !isConfigured ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Reconnect</span>
                </a>
              )}
              <button
                type="button"
                aria-label="Disconnect Google Drive"
                disabled={disconnectMutation.isPending}
                onClick={() => disconnectMutation.mutate()}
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
