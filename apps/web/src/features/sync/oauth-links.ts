import type { DataSourceId, NavDestination } from '@wb2/core/types';

export const VALID_NAV_DESTINATIONS: readonly NavDestination[] = [
  'dashboard',
  'workouts-biometrics',
  'ask-wb2',
  'export-excel',
  'settings',
];

export function parseNavDestinationParam(raw: string | null | undefined): NavDestination | null {
  if (!raw) return null;
  return VALID_NAV_DESTINATIONS.includes(raw as NavDestination) ? (raw as NavDestination) : null;
}

export function buildOAuthStartHref(source: DataSourceId, activeNav: NavDestination): string {
  const segment = source === 'google-health' ? 'google' : source;
  const encodedReturnTo =
    activeNav === 'dashboard' ? '/' : encodeURIComponent(`/?nav=${activeNav}`);
  return `/auth/${segment}/start?returnTo=${encodedReturnTo}`;
}
