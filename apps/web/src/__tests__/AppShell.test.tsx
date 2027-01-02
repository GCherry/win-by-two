import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getDefaultAppSettings } from '@wb2/core/domain';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/AppShell.js';
import { AppProviders, createTestQueryClient } from '../app/providers.js';
import { DEFAULT_TEST_NOW_ISO, DEFAULT_TEST_NOW_MS } from '../test/setup.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderShell(customSources?: unknown[], customPeloton?: unknown) {
  let settingsPutCount = 0;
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
        settingsPutCount += 1;
        const patch = JSON.parse(String(init.body)) as Partial<typeof settingsState>;
        settingsState = {
          ...settingsState,
          ...patch,
          targets: { ...settingsState.targets, ...(patch.targets ?? {}) },
          updatedAt: new Date(DEFAULT_TEST_NOW_MS + settingsPutCount * 1000).toISOString(),
        };
      }
      return new Response(JSON.stringify(settingsState), { status: 200 });
    }

    if (input === '/api/conversations') {
      return new Response(JSON.stringify({ conversations: [] }), { status: 200 });
    }

    if (input === '/api/sync' && init?.method === 'POST') {
      return new Response(
        JSON.stringify({
          triggeredAt: DEFAULT_TEST_NOW_ISO,
          onlyStale: false,
          results: {
            fitbod: {
              source: 'fitbod',
              outcome: 'synced',
              status: {
                source: 'fitbod',
                label: 'Fitbod MCP',
                state: 'connected',
                lastSyncedAt: DEFAULT_TEST_NOW_ISO,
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
            lastSyncedAt: DEFAULT_TEST_NOW_ISO,
            detail: 'Synced',
          },
          counts: { dailyMetrics: 1, sleepSessions: 0, activities: 0, bodyMeasurements: 0 },
        }),
        { status: 200 },
      );
    }

    if (input.startsWith('/api/dashboard')) {
      const url = new URL(input, 'http://127.0.0.1:8765');
      const reqRange = url.searchParams.get('range') ?? settingsState.timeRange;
      return new Response(
        JSON.stringify({
          range: reqRange,
          windowStartDate: '2026-12-13',
          windowEndDate: '2026-12-19',
          windowDays: reqRange === '30D' ? 30 : 7,
          generatedAt: '2026-12-19T12:00:00.000Z',
          sources: {
            fitbod: (customSources ?? defaultSources).find(
              (s) => (s as { source: string }).source === 'fitbod',
            ) ?? defaultSources[0],
            googleHealth: (customSources ?? defaultSources).find(
              (s) => (s as { source: string }).source === 'google-health',
            ) ?? defaultSources[1],
          },
          availability: {
            hasFitbodData: true,
            hasGoogleHealthData: true,
            fitbodWorkoutCount: 3,
            googleHealthDayCount: 7,
            hasAnyFitbodCache: true,
            hasAnyGoogleHealthCache: true,
          },
          overview: {
            totalVolumeKg: 10000,
            workoutsCount: 3,
            workoutsTargetWeekly: 4,
            workoutsTargetPeriod: reqRange === '30D' ? 17 : 4,
            workoutsWeeklyAvg: 3,
            strengthScore: 78.5,
            strengthScoreDelta: 3,
            strengthScoreCapturedAt: '2026-12-19T11:00:00.000Z',
            avgDailySteps: 9800,
            stepsTargetDaily: 10000,
            totalAzm: 180,
            azmTargetWeekly: 150,
            azmTargetPeriod: reqRange === '30D' ? 643 : 150,
            azmWeeklyAvg: 180,
            weightDeltaKg: -1,
          },
          dailyTargets: {
            sleep: {
              avgDurationSec: 27600,
              avgEfficiencyPct: 91.2,
              avgDeepSec: 5100,
              avgLightSec: 14100,
              avgRemSec: 6900,
              avgAwakeSec: 1500,
              targetSec: 28800,
              nightsCount: 7,
            },
            recovery: {
              latestHrvMs: 68,
              avgHrvMs: 64,
              hrvRange: {
                min: 54,
                max: 72,
                source: 'derived-30d',
                sampleCount: 14,
                minRequiredSamples: 5,
                status: 'in-range',
              },
              latestRhrBpm: 54,
              avgRhrBpm: 55,
              rhrRange: {
                min: 52,
                max: 58,
                source: 'derived-30d',
                sampleCount: 14,
                minRequiredSamples: 5,
                status: 'in-range',
              },
              daysCount: 7,
            },
            body: {
              latestWeightKg: 80,
              weightDeltaKg: -1,
              latestBodyFatPct: 15.2,
              bodyFatDeltaPct: -0.4,
              targetWeightKg: null,
              targetBodyFatPct: null,
              measuredAt: '2026-12-19T07:00:00.000Z',
            },
            calories: {
              avgDailyKcal: 2640,
              targetDailyKcal: null,
              daysCount: 7,
            },
          },
          waveGranularity: 'day',
          waveSeries: [
            {
              bucketKey: '2026-12-19',
              label: 'Dec 19',
              startDate: '2026-12-19',
              endDate: '2026-12-19',
              volumeKg: 10000,
              hrvMs: 68,
              workoutCount: 3,
            },
          ],
          recentPrs: [],
          muscleLoad: { source: 'none', items: [], neglected: null },
          attendance: {
            month: '2026-12',
            label: 'Dec 2026',
            daysInMonth: 31,
            firstWeekday: 2,
            days: Array.from({ length: 31 }, (_, i) => ({
              date: `2026-12-${String(i + 1).padStart(2, '0')}`,
              dayOfMonth: i + 1,
              fitbodWorkouts: 0,
              cardioActivities: 0,
            })),
          },
        }),
        { status: 200 },
      );
    }

    if (input.startsWith('/api/workouts-activities')) {
      return new Response(
        JSON.stringify({
          includeDuplicates: false,
          items: [],
          counts: {
            totalRaw: 0,
            totalDeduplicated: 0,
            hiddenDuplicates: 0,
            workouts: 0,
            activities: 0,
          },
        }),
        { status: 200 },
      );
    }

    if (input.startsWith('/api/personal-records')) {
      const url = new URL(input, 'http://127.0.0.1:8765');
      return new Response(
        JSON.stringify({
          range: url.searchParams.get('range') ?? settingsState.timeRange,
          exercise: url.searchParams.get('exercise'),
          totalCount: 0,
          exercises: [],
          records: [],
        }),
        { status: 200 },
      );
    }

    if (input.startsWith('/api/biometrics')) {
      const url = new URL(input, 'http://127.0.0.1:8765');
      return new Response(
        JSON.stringify({
          range: url.searchParams.get('range') ?? settingsState.timeRange,
          windowStartDate: '2026-12-13',
          windowEndDate: '2026-12-19',
          days: [],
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
        ...(customPeloton !== undefined ? { peloton: customPeloton } : {}),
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
  it('defaults to Mint Gold Black (Dark), 7D time range, and US Imperial units in the Display popover', async () => {
    renderShell();

    expect(document.documentElement.getAttribute('data-palette')).toBe('mint-gold-black');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: '7D' })).toHaveAttribute('aria-pressed', 'true');

    const displayTrigger = screen.getByRole('button', { name: /Display/i });
    expect(displayTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(displayTrigger).toHaveTextContent('US');
    // Standalone header groups are replaced by the popover
    expect(screen.queryByRole('dialog', { name: 'Display preferences' })).not.toBeInTheDocument();

    fireEvent.click(displayTrigger);
    expect(displayTrigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Display preferences' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mint' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'US Imperial' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await waitFor(() => {
      expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('22,046 lb');
    });
  });

  it('switches palettes, Dark/Light mode, time-range pills, and units live via Display popover and dismisses on Escape or outside click', async () => {
    renderShell();

    const displayTrigger = screen.getByRole('button', { name: /Display/i });
    fireEvent.click(displayTrigger);

    fireEvent.click(screen.getByRole('button', { name: 'Gold' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-palette')).toBe('gold-black-white');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Light' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Metric (SI)' }));
    await waitFor(() => {
      expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('10,000 kg');
    });
    expect(displayTrigger).toHaveTextContent('SI');

    // Escape closes popover and restores focus to trigger
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Display preferences' })).not.toBeInTheDocument();
    expect(displayTrigger).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(displayTrigger);

    // Re-open and dismiss via outside click
    fireEvent.click(displayTrigger);
    expect(screen.getByRole('dialog', { name: 'Display preferences' })).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Display preferences' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '30D' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');
    });
  });

  it('renders all 3 sources inline including disconnected Peloton Off state and compact freshness tooltips', async () => {
    const oneMinAgo = new Date(DEFAULT_TEST_NOW_MS - 60_000).toISOString();
    const fourMinAgo = new Date(DEFAULT_TEST_NOW_MS - 4 * 60_000).toISOString();
    renderShell([
      {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: oneMinAgo,
        detail: 'Synced',
      },
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: fourMinAgo,
        detail: 'Synced',
      },
    ]);

    await screen.findByText('API Online');
    const statusStrip = screen.getByLabelText('Data source sync status');
    expect(statusStrip).toHaveTextContent('Fitbod');
    expect(statusStrip).toHaveTextContent('1m');
    expect(statusStrip).toHaveTextContent('Health');
    expect(statusStrip).toHaveTextContent('4m');
    expect(statusStrip).toHaveTextContent('Peloton');
    expect(statusStrip).toHaveTextContent('Off');

    expect(screen.getByLabelText('Fitbod MCP: Synced 1m ago')).toBeInTheDocument();
    expect(screen.getByLabelText('Google Health: Synced 4m ago')).toBeInTheDocument();
    const pelotonSlot = screen.getByLabelText('Peloton: Disconnected — set up in Settings');
    expect(pelotonSlot.querySelector('.bg-muted')).not.toBeNull();
  });

  it('renders compact Peloton expiringSoon badge that navigates to Settings', async () => {
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 6 * 3600_000).toISOString();
    renderShell(undefined, {
      source: 'peloton',
      label: 'Peloton',
      state: 'connected',
      lastSyncedAt: DEFAULT_TEST_NOW_ISO,
      lastAttemptAt: DEFAULT_TEST_NOW_ISO,
      expiresAt: soonIso,
      hasRefreshToken: true,
      expiringSoon: true,
      cachedWorkoutsCount: 5,
      errorCode: null,
      detail: 'Synced',
    });

    const expiryButton = await screen.findByRole('button', { name: /Peloton expires ≤ 24h/i });
    expect(expiryButton).toHaveTextContent('6h');
    fireEvent.click(expiryButton);
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });

  it('renders accurate status dots and compact labels for all Peloton states', async () => {
    const twoHoursAgo = new Date(DEFAULT_TEST_NOW_MS - 2 * 3600_000).toISOString();
    const cases: Array<{
      state: 'connected' | 'syncing' | 'needs-reconnect' | 'error' | 'disconnected';
      lastSyncedAt: string | null;
      expectedText: string;
      expectedDotClass: string;
    }> = [
      { state: 'connected', lastSyncedAt: twoHoursAgo, expectedText: '2h', expectedDotClass: '.bg-ok' },
      { state: 'syncing', lastSyncedAt: twoHoursAgo, expectedText: 'Sync…', expectedDotClass: '.bg-accent-2' },
      { state: 'needs-reconnect', lastSyncedAt: twoHoursAgo, expectedText: 'Reauth', expectedDotClass: '.bg-danger' },
      { state: 'error', lastSyncedAt: twoHoursAgo, expectedText: 'Error', expectedDotClass: '.bg-danger' },
      { state: 'disconnected', lastSyncedAt: null, expectedText: 'Off', expectedDotClass: '.bg-muted' },
    ];

    for (const c of cases) {
      cleanup();
      renderShell(undefined, {
        source: 'peloton',
        label: 'Peloton',
        state: c.state,
        lastSyncedAt: c.lastSyncedAt,
        lastAttemptAt: c.lastSyncedAt,
        expiresAt: null,
        hasRefreshToken: c.state !== 'disconnected',
        expiringSoon: false,
        cachedWorkoutsCount: 0,
        errorCode: null,
        detail: null,
      });

      const statusStrip = await screen.findByLabelText('Data source sync status');
      await waitFor(() => {
        expect(statusStrip).toHaveTextContent(`Peloton${c.expectedText}`);
      });
      const pelotonSlot = screen.getByLabelText(/^Peloton:/);
      expect(pelotonSlot.querySelector(c.expectedDotClass)).not.toBeNull();
    }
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

  it('expands Ask WB2 Right-Rail widget into the slide-over Conversation drawer', async () => {
    renderShell();

    const expandButton = await screen.findByRole('button', {
      name: /Expand Ask WB2 Conversation drawer/i,
    });
    fireEvent.click(expandButton);

    const drawer = await screen.findByTestId('ask-wb2-drawer');
    expect(drawer).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close Ask WB2 drawer' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close Ask WB2 drawer' }));
    expect(screen.queryByTestId('ask-wb2-drawer')).not.toBeInTheDocument();
  });

  it('shows proactive <= 24h expiry badge in Top Bar when Google Health refresh token is expiring soon', async () => {
    const nowIso = DEFAULT_TEST_NOW_ISO;
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 8 * 60 * 60 * 1000).toISOString();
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

  it('triggers parallel POST /api/sync from Top Bar Sync button', async () => {
    const nowIso = DEFAULT_TEST_NOW_ISO;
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
    fireEvent.click(screen.getByRole('button', { name: 'Sync' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync',
        expect.objectContaining({ method: 'POST' }),
      );
    });
  });

  it('auto-triggers stale-only POST /api/sync once on mount when a connected source is > 60m old, and skips when fresh', async () => {
    const staleIso = new Date(DEFAULT_TEST_NOW_MS - 90 * 60 * 1000).toISOString();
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
    const freshIso = new Date(DEFAULT_TEST_NOW_MS - 10 * 60 * 1000).toISOString();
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
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 6 * 60 * 60 * 1000).toISOString();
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

  it('restores allowlisted ?nav=, strips query params, ignores invalid nav, and preserves non-dashboard returnTo', async () => {
    window.history.replaceState({}, '', '/?nav=settings');
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 10 * 60 * 60 * 1000).toISOString();
    renderShell([
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: DEFAULT_TEST_NOW_ISO,
        refreshTokenExpiresAt: soonIso,
        expiringSoon: true,
        detail: 'Synced',
      },
    ]);

    expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.search).toBe('');
    });

    // Navigate to Workouts & Biometrics and verify returnTo preserves the active view
    fireEvent.click(screen.getByRole('button', { name: 'Workouts & Biometrics' }));
    expect(await screen.findByRole('link', { name: /Expires ≤ 24h/i })).toHaveAttribute(
      'href',
      '/auth/google/start?returnTo=%2F%3Fnav%3Dworkouts-biometrics',
    );
    expect(screen.getByRole('link', { name: /Renew Google Health/i })).toHaveAttribute(
      'href',
      '/auth/google/start?returnTo=%2F%3Fnav%3Dworkouts-biometrics',
    );

    // Invalid ?nav= falls back safely to Dashboard
    cleanup();
    window.history.replaceState({}, '', '/?nav=https://evil.example');
    renderShell([]);
    expect(await screen.findByRole('heading', { level: 1, name: /Dashboard/i })).toBeInTheDocument();
    await waitFor(() => {
      expect(window.location.search).toBe('');
    });
  });

  it('renders dismissible expiringSoon banner while preserving SourceStatusPills link', async () => {
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 9 * 60 * 60 * 1000).toISOString();
    renderShell([
      {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: DEFAULT_TEST_NOW_ISO,
        refreshTokenExpiresAt: soonIso,
        expiringSoon: true,
        detail: 'Synced',
      },
    ]);

    expect(await screen.findByTestId('expiring-banner-google-health')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Expires ≤ 24h/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Renew Google Health/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss Google Health expiry reminder' }));
    expect(screen.queryByTestId('expiring-banner-google-health')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Expires ≤ 24h/i })).toBeInTheDocument();
  });

  it('sanitizes OAuth callback error reasons and never echoes raw untrusted query text', async () => {
    window.history.replaceState({}, '', '/?oauth=fitbod&status=error&reason=invalid_issuer');
    renderShell([]);

    const banner = await screen.findByTestId('oauth-feedback-banner');
    expect(banner).toHaveTextContent(/issuer verification failed/i);
    await waitFor(() => {
      expect(window.location.search).toBe('');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss connection notice' }));
    expect(screen.queryByTestId('oauth-feedback-banner')).not.toBeInTheDocument();

    cleanup();
    window.history.replaceState({}, '', '/?oauth=fitbod&status=error&reason=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
    renderShell([]);
    const genericBanner = await screen.findByTestId('oauth-feedback-banner');
    expect(genericBanner).toHaveTextContent(/Connection failed/i);
    expect(genericBanner).not.toHaveTextContent(/script/i);

    for (const protoKey of ['__proto__', 'constructor', 'toString']) {
      cleanup();
      window.history.replaceState({}, '', `/?oauth=fitbod&status=error&reason=${protoKey}`);
      renderShell([]);
      const protoBanner = await screen.findByTestId('oauth-feedback-banner');
      expect(protoBanner).toHaveTextContent('Connection failed — please try reconnecting.');
    }
    window.history.replaceState({}, '', '/');
  });

  it('shows post-reconnect syncing feedback and polls /api/health until settled', async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState({}, '', '/?oauth=google-health&status=connected');
      let healthCalls = 0;
      const fetchMock = vi.fn(async (input: string) => {
        if (input === '/api/settings') {
          return new Response(
            JSON.stringify(getDefaultAppSettings(DEFAULT_TEST_NOW_ISO)),
            { status: 200 },
          );
        }
        if (input === '/api/health') {
          healthCalls += 1;
          const state = healthCalls >= 3 ? 'connected' : 'syncing';
          return new Response(
            JSON.stringify({
              status: 'ok',
              service: 'wb2-server',
              version: '0.1.0',
              timestamp: DEFAULT_TEST_NOW_ISO,
              sources: [
                {
                  source: 'google-health',
                  label: 'Google Health',
                  state,
                  lastSyncedAt: DEFAULT_TEST_NOW_ISO,
                  detail: state === 'connected' ? 'Synced' : 'Syncing…',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const queryClient = createTestQueryClient();
      const { unmount } = render(
        <AppProviders queryClient={queryClient}>
          <AppShell />
        </AppProviders>,
      );

      expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent(
        /syncing latest data/i,
      );
      expect(window.location.search).toBe('');

      await vi.advanceTimersByTimeAsync(1_600);
      await vi.advanceTimersByTimeAsync(1_600);
      await vi.advanceTimersByTimeAsync(1_600);
      expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent(
        /Connected and synced/i,
      );

      const callsAtSettle = healthCalls;
      await vi.advanceTimersByTimeAsync(6_000);
      expect(healthCalls).toBe(callsAtSettle);

      unmount();
    } finally {
      vi.useRealTimers();
      window.history.replaceState({}, '', '/');
    }
  });

  it('cancels active /api/health polling on unmount and transitions honestly at the 20s timeout cap', async () => {
    vi.useFakeTimers();
    try {
      const makeSyncingFetch = () => {
        let calls = 0;
        const fn = vi.fn(async (input: string) => {
          if (input === '/api/settings') {
            return new Response(
              JSON.stringify(getDefaultAppSettings(DEFAULT_TEST_NOW_ISO)),
              { status: 200 },
            );
          }
          if (input === '/api/health') {
            calls += 1;
            return new Response(
              JSON.stringify({
                status: 'ok',
                service: 'wb2-server',
                version: '0.1.0',
                timestamp: DEFAULT_TEST_NOW_ISO,
                sources: [
                  {
                    source: 'google-health',
                    label: 'Google Health',
                    state: 'syncing',
                    lastSyncedAt: DEFAULT_TEST_NOW_ISO,
                    detail: 'Syncing…',
                  },
                ],
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
        });
        return { fn, getCalls: () => calls };
      };

      // Case 1: unmount while polling is still active stops further /api/health calls
      window.history.replaceState({}, '', '/?oauth=google-health&status=connected');
      const unmountFetch = makeSyncingFetch();
      vi.stubGlobal('fetch', unmountFetch.fn);
      const unmountRender = render(
        <AppProviders queryClient={createTestQueryClient()}>
          <AppShell />
        </AppProviders>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_600);
      });
      const callsBeforeUnmount = unmountFetch.getCalls();
      expect(callsBeforeUnmount).toBeGreaterThanOrEqual(1);
      unmountRender.unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });
      expect(unmountFetch.getCalls()).toBe(callsBeforeUnmount);

      // Case 2: reaching 20s cap updates copy honestly while only the single 2s healthQueryOptions poll runs
      window.history.replaceState({}, '', '/?oauth=google-health&status=connected');
      const timeoutFetch = makeSyncingFetch();
      vi.stubGlobal('fetch', timeoutFetch.fn);
      const timeoutRender = render(
        <AppProviders queryClient={createTestQueryClient()}>
          <AppShell />
        </AppProviders>,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_500);
      });
      expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent(
        'Connected — initial sync is continuing in the background.',
      );
      // Over 20.5s with only the single 2s healthQueryOptions poll: 1 initial + 10 polls = 11 calls
      // (a duplicate 1.5s interval would have added ~13 extra calls).
      const callsAtTimeout = timeoutFetch.getCalls();
      expect(callsAtTimeout).toBe(11);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });
      // healthQueryOptions keeps its own 2s refetchInterval while any source is syncing (3 calls/6s);
      // verifying delta === 3 confirms no duplicate polling interval is active at or after the 20s cap.
      expect(timeoutFetch.getCalls() - callsAtTimeout).toBe(3);
      timeoutRender.unmount();
    } finally {
      vi.useRealTimers();
      window.history.replaceState({}, '', '/');
    }
  });

  it('invalidates synced caches automatically when an external sync transitions /api/health from syncing to connected', async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState({}, '', '/');
      let healthCalls = 0;
      const fetchMock = vi.fn(async (input: string) => {
        if (input === '/api/settings') {
          return new Response(
            JSON.stringify(getDefaultAppSettings(DEFAULT_TEST_NOW_ISO)),
            { status: 200 },
          );
        }
        if (input === '/api/health') {
          healthCalls += 1;
          const state = healthCalls >= 2 ? 'connected' : 'syncing';
          return new Response(
            JSON.stringify({
              status: 'ok',
              service: 'wb2-server',
              version: '0.1.0',
              timestamp: DEFAULT_TEST_NOW_ISO,
              sources: [
                {
                  source: 'fitbod',
                  label: 'Fitbod MCP',
                  state,
                  lastSyncedAt: DEFAULT_TEST_NOW_ISO,
                  detail: state === 'connected' ? 'Synced' : 'Syncing…',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { unmount } = render(
        <AppProviders queryClient={queryClient}>
          <AppShell />
        </AppProviders>,
      );

      // First /api/health returns syncing -> healthQueryOptions schedules 2s poll
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(healthCalls).toBe(1);

      // Second /api/health at +2s transitions syncing -> connected -> invalidates synced data
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_100);
      });
      expect(healthCalls).toBeGreaterThanOrEqual(2);
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['wb2', 'dashboard'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['wb2', 'feed'],
      });

      unmount();
    } finally {
      vi.useRealTimers();
      window.history.replaceState({}, '', '/');
    }
  });

  it('settles OAuth feedback immediately when initial /api/health is already connected and invalidates on Peloton syncing -> idle', async () => {
    vi.useFakeTimers();
    try {
      window.history.replaceState({}, '', '/?oauth=fitbod&status=connected');
      let pelotonSyncing = true;
      const fetchMock = vi.fn(async (input: string) => {
        if (input === '/api/settings') {
          return new Response(
            JSON.stringify(getDefaultAppSettings(DEFAULT_TEST_NOW_ISO)),
            { status: 200 },
          );
        }
        if (input === '/api/health') {
          const pelotonState = pelotonSyncing ? 'syncing' : 'connected';
          return new Response(
            JSON.stringify({
              status: 'ok',
              service: 'wb2-server',
              version: '0.1.0',
              timestamp: DEFAULT_TEST_NOW_ISO,
              sources: [
                {
                  source: 'fitbod',
                  label: 'Fitbod MCP',
                  state: 'connected',
                  lastSyncedAt: DEFAULT_TEST_NOW_ISO,
                  detail: 'Synced',
                },
              ],
              peloton: {
                state: pelotonState,
                lastSyncedAt: DEFAULT_TEST_NOW_ISO,
                detail: pelotonState === 'connected' ? 'Synced' : 'Syncing…',
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 404 });
      });
      vi.stubGlobal('fetch', fetchMock);

      const queryClient = createTestQueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      const { unmount } = render(
        <AppProviders queryClient={queryClient}>
          <AppShell />
        </AppProviders>,
      );

      // Initial /api/health already has fitbod connected -> banner settles immediately
      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent(
        /Connected and synced/i,
      );

      invalidateSpy.mockClear();
      pelotonSyncing = false;

      // Next 2s healthQueryOptions poll sees peloton transition syncing -> connected
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_100);
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['wb2', 'dashboard'],
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['wb2', 'peloton-status'],
      });

      unmount();
    } finally {
      vi.useRealTimers();
      window.history.replaceState({}, '', '/');
    }
  });
});
