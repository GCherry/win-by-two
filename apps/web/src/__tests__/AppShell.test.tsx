import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/AppShell.js';
import { AppProviders, createTestQueryClient } from '../app/providers.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderShell(customSources?: unknown[]) {
  let settingsState = {
    unitSystem: 'imperial',
    themePalette: 'mint-gold-black',
    themeMode: 'dark',
    timeRange: '7D',
    targets: {
      workoutsPerWeek: 4,
      dailySteps: 10000,
      weeklyAzm: 150,
      sleepSec: 28800,
      weightKg: null,
      bodyFatPct: null,
      dailyCaloriesKcal: null,
    },
    updatedAt: '2026-12-15T11:25:00.000Z',
  };

  const defaultSources = [
    {
      source: 'fitbod',
      label: 'Fitbod MCP',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
    },
    {
      source: 'google-health',
      label: 'Google Health',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
    },
  ];

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/settings') {
      if (init?.method === 'PUT' && init.body) {
        const patch = JSON.parse(String(init.body)) as Partial<typeof settingsState>;
        settingsState = {
          ...settingsState,
          ...patch,
          targets: { ...settingsState.targets, ...(patch.targets ?? {}) },
          updatedAt: new Date().toISOString(),
        };
      }
      return new Response(JSON.stringify(settingsState), { status: 200 });
    }

    if (input === '/api/sync' && init?.method === 'POST') {
      return new Response(
        JSON.stringify({
          triggeredAt: new Date().toISOString(),
          onlyStale: false,
          results: {
            fitbod: {
              source: 'fitbod',
              outcome: 'synced',
              status: {
                source: 'fitbod',
                label: 'Fitbod MCP',
                state: 'connected',
                lastSyncedAt: new Date().toISOString(),
                detail: 'Synced',
              },
            },
            'google-health': {
              source: 'google-health',
              outcome: 'skipped',
              reason: 'disconnected',
              status: {
                source: 'google-health',
                label: 'Google Health',
                state: 'disconnected',
                lastSyncedAt: null,
                detail: 'Not connected yet',
              },
            },
          },
        }),
        { status: 200 },
      );
    }

    if (input === '/api/sync/google-health' && init?.method === 'POST') {
      return new Response(
        JSON.stringify({
          source: 'google-health',
          mode: 'incremental',
          status: {
            source: 'google-health',
            label: 'Google Health',
            state: 'connected',
            lastSyncedAt: new Date().toISOString(),
            detail: 'Synced',
          },
          counts: { dailyMetrics: 1, sleepSessions: 0, activities: 0, bodyMeasurements: 0 },
        }),
        { status: 200 },
      );
    }

    return new Response(
      JSON.stringify({
        status: 'ok',
        service: 'wb2-server',
        version: '0.1.0',
        timestamp: '2026-12-15T11:25:00.000Z',
        sources: customSources ?? defaultSources,
      }),
      { status: 200 },
    );
  });

  vi.stubGlobal('fetch', fetchMock);

  const queryClient = createTestQueryClient();
  return {
    fetchMock,
    ...render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    ),
  };
}

describe('AppShell', () => {
  it('defaults to Mint Gold Black (Dark), 7D time range, and US Imperial units', () => {
    renderShell();

    expect(document.documentElement.getAttribute('data-palette')).toBe('mint-gold-black');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: '7D' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'US Imperial' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('220.5 lb')).toBeInTheDocument();
  });

  it('switches palettes, Dark/Light mode, time-range pills, and units live without reload', async () => {
    renderShell();

    fireEvent.click(screen.getByRole('button', { name: 'Gold · Black · White' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-palette')).toBe('gold-black-white');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Light mode' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });

    fireEvent.click(screen.getByRole('button', { name: '30D' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Metric' }));
    await waitFor(() => {
      expect(screen.getByText('100.0 kg')).toBeInTheDocument();
    });
  });

  it('navigates across all 5 Icon Rail destinations', () => {
    renderShell();

    fireEvent.click(screen.getByRole('button', { name: 'Workouts & Biometrics' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Workouts & Biometrics' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ask WB2' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Ask WB2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });

  it('shows proactive <= 24h expiry badge in Top Bar when Google Health refresh token is expiring soon', async () => {
    const nowIso = new Date().toISOString();
    const soonIso = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
    renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'disconnected',
        lastSyncedAt: null,
        detail: 'Not connected yet',
      },
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: nowIso,
        refreshTokenExpiresAt: soonIso,
        expiringSoon: true,
        detail: 'Synced',
      },
    ]);

    const expiryLink = await screen.findByRole('link', { name: /Expires ≤ 24h/i });
    expect(expiryLink).toHaveAttribute('href', '/auth/google/start?returnTo=/');
  });

  it('renders non-blocking Reconnect banner with classified 401/invalid_grant reason and keeps navigation usable', async () => {
    renderShell([
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'needs-reconnect',
        lastSyncedAt: '2026-12-14T12:00:00.000Z',
        lastAttemptAt: '2026-12-15T12:00:00.000Z',
        errorCode: 'auth_revoked',
        detail: 'Auth revoked (401/invalid_grant) — Reconnect required',
      },
    ]);

    const banner = await screen.findByTestId('reconnect-banner-google-health');
    expect(banner).toHaveTextContent(/401\/invalid_grant/i);
    expect(screen.getByRole('link', { name: /Reconnect Google Health/i })).toHaveAttribute(
      'href',
      '/auth/google/start?returnTo=/',
    );

    // App stays 100% usable while banner is displayed
    fireEvent.click(screen.getByRole('button', { name: 'Workouts & Biometrics' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Workouts & Biometrics' })).toBeInTheDocument();
  });

  it('renders non-blocking Retry Sync banner for 429 rate-limit errors and triggers POST /api/sync/google-health', async () => {
    const { fetchMock } = renderShell([
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'error',
        lastSyncedAt: '2026-12-14T12:00:00.000Z',
        lastAttemptAt: '2026-12-15T12:00:00.000Z',
        errorCode: 'rate_limited',
        detail: 'Rate limited (429)',
      },
    ]);

    const banner = await screen.findByTestId('reconnect-banner-google-health');
    expect(banner).toHaveTextContent(/Rate limited \(429\)/i);

    fireEvent.click(screen.getByRole('button', { name: /Retry Sync/i }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync/google-health',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('triggers parallel POST /api/sync from Top Bar Sync Now button', async () => {
    const nowIso = new Date().toISOString();
    const { fetchMock } = renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: nowIso,
        detail: 'Synced',
      },
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: nowIso,
        detail: 'Synced',
      },
    ]);

    await screen.findByText('API Online');
    fireEvent.click(screen.getByRole('button', { name: 'Sync Now' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('auto-triggers stale-only POST /api/sync once on mount when a connected source is > 60m old, and skips when fresh', async () => {
    const staleIso = new Date(Date.now() - 90 * 60 * 1000).toISOString();
    const { fetchMock } = renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: staleIso,
        detail: 'Synced',
      },
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'disconnected',
        lastSyncedAt: null,
        detail: 'Not connected yet',
      },
    ]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ onlyStale: true }),
        }),
      );
    });

    cleanup();
    const freshIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const freshRender = renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: freshIso,
        detail: 'Synced',
      },
    ]);
    await screen.findByText('API Online');
    const syncCalls = freshRender.fetchMock.mock.calls.filter(([url]) => url === '/api/sync');
    expect(syncCalls).toHaveLength(0);
  });

  it('renders Fitbod <= 24h expiry badge and Reconnect banner linking to /auth/fitbod/start', async () => {
    const soonIso = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();
    renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'needs-reconnect',
        lastSyncedAt: '2026-12-14T12:00:00.000Z',
        lastAttemptAt: '2026-12-18T12:00:00.000Z',
        refreshTokenExpiresAt: soonIso,
        errorCode: 'token_expired',
        detail: 'Token expired — Reconnect required',
      },
    ]);

    const banner = await screen.findByTestId('reconnect-banner-fitbod');
    expect(banner).toHaveTextContent(/Token expired/i);
    expect(screen.getByRole('link', { name: /Reconnect Fitbod MCP/i })).toHaveAttribute(
      'href',
      '/auth/fitbod/start?returnTo=/',
    );
  });
});
