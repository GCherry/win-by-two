import {
  formatSyncFreshness,
  getRefreshTokenRemainingHours,
} from '@wb2/core/domain';
import type { NavDestination, SyncSourceStatus } from '@wb2/core/types';
import { Clock } from 'lucide-react';
import { buildOAuthStartHref } from './oauth-links.js';

export interface SourceStatusPillsProps {
  sources: readonly SyncSourceStatus[];
  activeNav?: NavDestination;
}

function getStatusDotClass(src: SyncSourceStatus): string {
  if (src.state === 'needs-reconnect' || src.state === 'error') {
    return 'bg-danger';
  }
  if (src.expiringSoon || src.state === 'syncing') {
    return 'bg-accent-2';
  }
  if (src.state === 'connected') {
    return 'bg-ok';
  }
  return 'bg-muted';
}

function getStatusText(src: SyncSourceStatus): string {
  if (src.state === 'syncing') return 'Syncing…';
  if (src.state === 'needs-reconnect') return 'Reconnect';
  if (src.state === 'error') return 'Error';
  if (src.state === 'connected') {
    return src.lastSyncedAt ? formatSyncFreshness(src.lastSyncedAt) : 'Connected';
  }
  return 'Setup';
}

export function SourceStatusPills({
  sources,
  activeNav = 'dashboard',
}: SourceStatusPillsProps) {
  return (
    <div
      aria-label="Data source sync status"
      className="flex items-center gap-2 text-xs px-3 py-1.5 rounded-xl border border-line bg-bg"
    >
      {sources.map((src, index) => {
        const remainingHours = src.expiringSoon
          ? getRefreshTokenRemainingHours(src.refreshTokenExpiresAt)
          : null;
        return (
          <div key={src.source} className="flex items-center gap-1.5">
            {index > 0 && (
              <span className="w-px h-3.5 bg-line-strong mr-0.5" aria-hidden="true" />
            )}
            <span
              className={`w-2 h-2 rounded-full ${getStatusDotClass(src)}`}
              aria-hidden="true"
            />
            <span className="text-muted">{src.label}</span>
            <span className="font-semibold text-ink num">{getStatusText(src)}</span>
            {src.expiringSoon && (
              <a
                href={buildOAuthStartHref(src.source, activeNav)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2 font-bold num hover:opacity-90"
                title="Refresh token expires within 24 hours — click to reconnect"
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>
                  {remainingHours !== null ? `Expires ≤ 24h (${remainingHours}h)` : 'Expires ≤ 24h'}
                </span>
              </a>
            )}
          </div>
        );
      })}
    </div>
  );
}
