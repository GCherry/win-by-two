import {
  formatSyncFreshness,
  getRefreshTokenRemainingHours,
} from '@wb2/core/domain';
import type {
  DataSourceId,
  NavDestination,
  PelotonConnectionStatus,
  SyncConnectionState,
  SyncSourceStatus,
} from '@wb2/core/types';
import { Clock } from 'lucide-react';
import { buildOAuthStartHref } from './oauth-links.js';

export interface SourceStatusPillsProps {
  sources: readonly SyncSourceStatus[];
  peloton?: PelotonConnectionStatus;
  activeNav?: NavDestination;
  onOpenSettings?: () => void;
}

interface CompactSourceItem {
  key: DataSourceId | 'peloton';
  oauthSource: DataSourceId | null;
  shortLabel: string;
  fullLabel: string;
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  expiringSoon: boolean;
  expiresAt: string | null;
  disconnectedShortText: 'Setup' | 'Off';
}

function getShortLabel(source: DataSourceId, fallback: string): string {
  if (source === 'fitbod') return 'Fitbod';
  if (source === 'google-health') return 'Health';
  return fallback;
}

function getStatusDotClass(state: SyncConnectionState, expiringSoon: boolean): string {
  if (state === 'needs-reconnect' || state === 'error') {
    return 'bg-danger';
  }
  if (expiringSoon || state === 'syncing') {
    return 'bg-accent-2';
  }
  if (state === 'connected') {
    return 'bg-ok';
  }
  return 'bg-muted';
}

function formatCompactFreshness(lastSyncedAt: string | null): string {
  if (!lastSyncedAt) return 'On';
  const full = formatSyncFreshness(lastSyncedAt);
  if (full === 'Just now') return 'Now';
  if (full === 'Never synced') return 'On';
  return full.replace(/\s+ago$/, '');
}

function getCompactStatusText(item: CompactSourceItem): string {
  if (item.state === 'syncing') return 'Sync…';
  if (item.state === 'needs-reconnect') return 'Reauth';
  if (item.state === 'error') return 'Error';
  if (item.state === 'connected') {
    return formatCompactFreshness(item.lastSyncedAt);
  }
  return item.disconnectedShortText;
}

function getFullStatusText(item: CompactSourceItem): string {
  if (item.state === 'syncing') return 'Syncing…';
  if (item.state === 'needs-reconnect') return 'Reconnect required';
  if (item.state === 'error') return 'Sync error';
  if (item.state === 'connected') {
    return item.lastSyncedAt ? `Synced ${formatSyncFreshness(item.lastSyncedAt)}` : 'Connected';
  }
  return 'Disconnected — set up in Settings';
}

export function SourceStatusPills({
  sources,
  peloton,
  activeNav = 'dashboard',
  onOpenSettings,
}: SourceStatusPillsProps) {
  const items: CompactSourceItem[] = [
    ...sources.map((src) => ({
      key: src.source,
      oauthSource: src.source,
      shortLabel: getShortLabel(src.source, src.label),
      fullLabel: src.label,
      state: src.state,
      lastSyncedAt: src.lastSyncedAt,
      expiringSoon: Boolean(src.expiringSoon),
      expiresAt: src.refreshTokenExpiresAt ?? null,
      disconnectedShortText: 'Setup' as const,
    })),
    {
      key: 'peloton',
      oauthSource: null,
      shortLabel: 'Peloton',
      fullLabel: peloton?.label ?? 'Peloton',
      state: peloton?.state ?? 'disconnected',
      lastSyncedAt: peloton?.lastSyncedAt ?? null,
      expiringSoon: Boolean(peloton?.expiringSoon),
      expiresAt: peloton?.expiresAt ?? null,
      disconnectedShortText: 'Off',
    },
  ];

  return (
    <div
      aria-label="Data source sync status"
      className="inline-flex items-center gap-2 text-xs px-2.5 py-1.5 rounded-xl border border-line bg-bg whitespace-nowrap"
    >
      {items.map((item, index) => {
        const remainingHours = item.expiringSoon
          ? getRefreshTokenRemainingHours(item.expiresAt)
          : null;
        const compactStatus = getCompactStatusText(item);
        const fullDescription = `${item.fullLabel}: ${getFullStatusText(item)}`;
        const expiryTooltip =
          remainingHours !== null
            ? `${item.fullLabel} expires ≤ 24h (${remainingHours}h) — click to reconnect`
            : `${item.fullLabel} expires ≤ 24h — click to reconnect`;
        const expiryCompactText = remainingHours !== null ? `${remainingHours}h` : '≤24h';

        return (
          <div
            key={item.key}
            title={fullDescription}
            aria-label={fullDescription}
            className="inline-flex items-center gap-1.5"
          >
            {index > 0 && (
              <span className="w-px h-3.5 bg-line-strong mr-0.5" aria-hidden="true" />
            )}
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${getStatusDotClass(item.state, item.expiringSoon)}`}
              aria-hidden="true"
            />
            <span className="text-muted">{item.shortLabel}</span>
            <span
              className={`font-semibold num ${
                item.state === 'disconnected' ? 'text-muted' : 'text-ink'
              }`}
            >
              {compactStatus}
            </span>
            {item.expiringSoon && item.oauthSource !== null && (
              <a
                href={buildOAuthStartHref(item.oauthSource, activeNav)}
                aria-label={expiryTooltip}
                title={expiryTooltip}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 font-bold num hover:opacity-90"
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>{expiryCompactText}</span>
              </a>
            )}
            {item.expiringSoon && item.oauthSource === null && onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label={expiryTooltip}
                title={expiryTooltip}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 font-bold num hover:opacity-90"
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>{expiryCompactText}</span>
              </button>
            )}
            {item.expiringSoon && item.oauthSource === null && !onOpenSettings && (
              <span
                title={expiryTooltip}
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-accent-2-soft text-accent-2 font-bold num"
              >
                <Clock className="w-3 h-3" aria-hidden="true" />
                <span>{expiryCompactText}</span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
