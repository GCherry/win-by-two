import type { DataSourceId, NavDestination } from '@wb2/core/types';
import type { OAuthCallbackFeedback, OAuthFeedbackSource } from './OAuthFeedbackBanner.js';

export const VALID_NAV_DESTINATIONS: readonly NavDestination[] = [
  'dashboard',
  'workouts-biometrics',
  'ask-wb2',
  'export-excel',
  'settings',
];

const RETURN_URL_PARAMS = ['oauth', 'status', 'reason', 'nav', 'export'] as const;

// Map callback error codes through a Map allowlist so untrusted query strings
// (including __proto__, constructor, toString) never resolve or render.
const OAUTH_ERROR_REASON_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['access_denied', 'Authorization was cancelled — reconnect when ready.'],
  ['invalid_state', 'OAuth session expired or invalid — please try reconnecting.'],
  ['invalid_issuer', 'OAuth issuer verification failed — please try reconnecting.'],
]);

function sanitizeOAuthErrorReason(reason: string | null): string {
  if (!reason) {
    return 'Connection failed — please try reconnecting.';
  }
  return (
    OAUTH_ERROR_REASON_MESSAGES.get(reason) ?? 'Connection failed — please try reconnecting.'
  );
}

export function parseNavDestinationParam(raw: string | null | undefined): NavDestination | null {
  if (!raw) return null;
  return VALID_NAV_DESTINATIONS.includes(raw as NavDestination) ? (raw as NavDestination) : null;
}

export interface ParsedReturnUrlIntent {
  initialNav: NavDestination;
  openExportModal: boolean;
  oauthFeedback: OAuthCallbackFeedback | null;
  hasParamsToStrip: boolean;
}

export function parseReturnUrlIntent(search?: string): ParsedReturnUrlIntent {
  const rawSearch =
    search !== undefined
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';

  if (!rawSearch) {
    return {
      initialNav: 'dashboard',
      openExportModal: false,
      oauthFeedback: null,
      hasParamsToStrip: false,
    };
  }

  const params = new URLSearchParams(rawSearch);
  const parsedNav = parseNavDestinationParam(params.get('nav'));
  const initialNav: NavDestination =
    parsedNav === 'export-excel' ? 'dashboard' : (parsedNav ?? 'dashboard');
  const openExportModal =
    params.get('export') === 'open' || params.get('nav') === 'export-excel';

  const rawSource = params.get('oauth');
  const rawStatus = params.get('status');
  const rawReason = params.get('reason');
  const hasAnyReturnParams = RETURN_URL_PARAMS.some((key) => params.has(key));

  const source: OAuthFeedbackSource | null =
    rawSource === 'google-health' || rawSource === 'fitbod' || rawSource === 'google-drive'
      ? rawSource
      : rawSource === 'google' && rawStatus !== 'connected'
        ? 'google'
        : null;

  if (!source) {
    return {
      initialNav,
      openExportModal,
      oauthFeedback: null,
      hasParamsToStrip: hasAnyReturnParams,
    };
  }

  if (rawStatus === 'connected' && source !== 'google') {
    if (source === 'google-drive') {
      return {
        initialNav,
        openExportModal,
        oauthFeedback: {
          source,
          status: 'connected',
          phase: 'synced',
          message: 'Connected — ready to export to Google Sheets.',
        },
        hasParamsToStrip: true,
      };
    }
    return {
      initialNav,
      openExportModal,
      oauthFeedback: {
        source,
        status: 'connected',
        phase: 'syncing',
        message: 'Connected — syncing latest data…',
      },
      hasParamsToStrip: true,
    };
  }

  return {
    initialNav,
    openExportModal,
    oauthFeedback: {
      source,
      status: 'error',
      phase: 'error',
      message: sanitizeOAuthErrorReason(rawReason),
    },
    hasParamsToStrip: true,
  };
}

export function stripReturnUrlParamsFromLocation(): void {
  if (typeof window === 'undefined') {
    return;
  }
  const params = new URLSearchParams(window.location.search);
  for (const key of RETURN_URL_PARAMS) {
    params.delete(key);
  }
  const nextSearch = params.toString();
  const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
  window.history.replaceState({}, '', nextUrl);
}

export function buildOAuthStartHref(source: DataSourceId, activeNav: NavDestination): string {
  const segment = source === 'google-health' ? 'google' : source;
  const encodedReturnTo =
    activeNav === 'dashboard' ? '/' : encodeURIComponent(`/?nav=${activeNav}`);
  return `/auth/${segment}/start?returnTo=${encodedReturnTo}`;
}

export function buildGoogleDriveOAuthStartHref(
  activeNav: NavDestination,
  openExportModalOnReturn = true,
): string {
  const safeNav = activeNav === 'export-excel' ? 'dashboard' : activeNav;
  const params = new URLSearchParams();
  if (safeNav !== 'dashboard') {
    params.set('nav', safeNav);
  }
  if (openExportModalOnReturn) {
    params.set('export', 'open');
  }
  const qs = params.toString();
  const returnPath = qs ? `/?${qs}` : '/';
  return `/auth/google-drive/start?returnTo=${encodeURIComponent(returnPath)}`;
}
