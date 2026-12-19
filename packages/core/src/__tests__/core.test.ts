import { describe, expect, it, vi } from 'vitest';
import { createWb2Client, Wb2ApiError } from '../api/index.js';
import {
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PALETTE,
  DEFAULT_TIME_RANGE,
  DEFAULT_USER_TARGETS,
  formatSyncFreshness,
  getDefaultAppSettings,
  getInitialShellPreferences,
  getRefreshTokenRemainingHours,
  isRefreshTokenExpired,
  isRefreshTokenExpiringSoon,
  isSourceStale,
} from '../domain/index.js';
import {
  displayWeightToKg,
  formatBodyFat,
  formatCalories,
  formatDistance,
  formatDuration,
  formatSleepHours,
  formatTimeRangeLabel,
  formatWeight,
  hoursToSleepSec,
  kgToDisplayWeight,
  kgToLb,
  lbToKg,
  metersToMiles,
  milesToMeters,
  sleepSecToHours,
} from '../format/index.js';

describe('@wb2/core formatters', () => {
  it('converts SI weight and distance to imperial and metric', () => {
    expect(formatWeight(100, 'metric')).toBe('100.0 kg');
    expect(formatWeight(100, 'imperial')).toBe('220.5 lb');
    expect(formatDistance(5000, 'metric')).toBe('5.00 km');
    expect(formatDistance(5000, 'imperial')).toBe('3.11 mi');
  });

  it('round-trips imperial and metric weight, distance, and sleep conversions', () => {
    expect(lbToKg(kgToLb(80))).toBeCloseTo(80, 6);
    expect(milesToMeters(metersToMiles(10000))).toBeCloseTo(10000, 6);
    expect(kgToDisplayWeight(80, 'metric')).toBe(80);
    expect(kgToDisplayWeight(80, 'imperial')).toBe(176.4);
    expect(displayWeightToKg(176.4, 'imperial')).toBeCloseTo(80.0137, 3);
    expect(displayWeightToKg(80, 'metric')).toBe(80);
    expect(sleepSecToHours(28800)).toBe(8);
    expect(hoursToSleepSec(7.5)).toBe(27000);
    expect(formatSleepHours(28800)).toBe('8.0h');
    expect(formatSleepHours(27000)).toBe('7.5h');
    expect(formatBodyFat(15.25)).toBe('15.3%');
    expect(formatCalories(2450)).toBe('2,450 kcal');
  });

  it('formats durations and time ranges', () => {
    expect(formatDuration(2700)).toBe('45m');
    expect(formatDuration(5400)).toBe('1h 30m');
    expect(formatTimeRangeLabel('7D')).toBe('Last 7 Days');
  });
});

describe('@wb2/core domain defaults', () => {
  it('defaults to Mint Gold Black dark mode, 7D range, and locked target defaults', () => {
    const prefs = getInitialShellPreferences();
    expect(prefs.palette).toBe(DEFAULT_THEME_PALETTE);
    expect(prefs.mode).toBe(DEFAULT_THEME_MODE);
    expect(prefs.timeRange).toBe(DEFAULT_TIME_RANGE);

    const settings = getDefaultAppSettings('2026-12-15T12:00:00.000Z');
    expect(settings.targets).toEqual(DEFAULT_USER_TARGETS);
    expect(settings.targets.workoutsPerWeek).toBe(4);
    expect(settings.targets.dailySteps).toBe(10000);
    expect(settings.targets.weeklyAzm).toBe(150);
    expect(settings.targets.sleepSec).toBe(28800);
    expect(settings.targets.weightKg).toBeNull();
  });

  it('classifies refresh-token expiry boundaries, staleness, and freshness labels', () => {
    const nowMs = Date.parse('2026-12-15T12:00:00.000Z');
    const in24h = new Date(nowMs + 24 * 60 * 60 * 1000).toISOString();
    const in25h = new Date(nowMs + 25 * 60 * 60 * 1000).toISOString();
    const in6h = new Date(nowMs + 6 * 60 * 60 * 1000).toISOString();
    const past = new Date(nowMs - 1000).toISOString();

    expect(isRefreshTokenExpiringSoon(in24h, nowMs)).toBe(true);
    expect(isRefreshTokenExpiringSoon(in6h, nowMs)).toBe(true);
    expect(isRefreshTokenExpiringSoon(in25h, nowMs)).toBe(false);
    expect(isRefreshTokenExpiringSoon(past, nowMs)).toBe(false);
    expect(isRefreshTokenExpiringSoon(null, nowMs)).toBe(false);

    expect(isRefreshTokenExpired(past, nowMs)).toBe(true);
    expect(isRefreshTokenExpired(new Date(nowMs).toISOString(), nowMs)).toBe(true);
    expect(isRefreshTokenExpired(in6h, nowMs)).toBe(false);
    expect(isRefreshTokenExpired(null, nowMs)).toBe(false);
    expect(getRefreshTokenRemainingHours(in6h, nowMs)).toBe(6);

    expect(isSourceStale(null, nowMs)).toBe(true);
    expect(isSourceStale(new Date(nowMs - 30 * 60 * 1000).toISOString(), nowMs)).toBe(false);
    expect(isSourceStale(new Date(nowMs - 61 * 60 * 1000).toISOString(), nowMs)).toBe(true);

    expect(formatSyncFreshness(null, nowMs)).toBe('Never synced');
    expect(formatSyncFreshness(new Date(nowMs - 30_000).toISOString(), nowMs)).toBe('Just now');
    expect(formatSyncFreshness(new Date(nowMs - 12 * 60_000).toISOString(), nowMs)).toBe('12m ago');
    expect(formatSyncFreshness(new Date(nowMs - 3 * 3600_000).toISOString(), nowMs)).toBe('3h ago');
    expect(formatSyncFreshness(new Date(nowMs - 2 * 86400_000).toISOString(), nowMs)).toBe('2d ago');
  });
});

describe('@wb2/core API client', () => {
  it('forwards AbortSignal to injected fetch and parses health response', async () => {
    const payload = {
      status: 'ok',
      service: 'wb2-server',
      version: '0.1.0',
      timestamp: '2026-12-15T11:25:00.000Z',
      sources: [],
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
    const controller = new AbortController();
    const client = createWb2Client({ baseUrl: 'http://127.0.0.1:8765/', fetch: fetchMock });

    const res = await client.getHealth({ signal: controller.signal });
    expect(res.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8765/api/health',
      expect.objectContaining({ signal: controller.signal }),
    );
  });

  it('fetches and updates settings via GET/PUT /api/settings', async () => {
    const defaultSettings = getDefaultAppSettings('2026-12-15T12:00:00.000Z');
    const updatedSettings = {
      ...defaultSettings,
      unitSystem: 'metric' as const,
      targets: { ...defaultSettings.targets, dailySteps: 12000 },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(defaultSettings), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(updatedSettings), { status: 200 }));

    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    const loaded = await client.getSettings();
    expect(loaded.unitSystem).toBe('imperial');

    const saved = await client.updateSettings({
      unitSystem: 'metric',
      targets: { dailySteps: 12000 },
    });
    expect(saved.unitSystem).toBe('metric');
    expect(saved.targets.dailySteps).toBe(12000);
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/settings',
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
      }),
    );
  });

  it('triggers sync and disconnects Google Health via POST endpoints', async () => {
    const syncResult = {
      source: 'google-health',
      mode: 'backfill',
      status: {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: '2026-12-15T12:00:00.000Z',
        detail: 'Synced',
      },
      counts: {
        dailyMetrics: 7,
        sleepSessions: 5,
        activities: 2,
        bodyMeasurements: 1,
      },
    };
    const disconnectedStatus = {
      source: 'google-health',
      label: 'Google Health',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(syncResult), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(disconnectedStatus), { status: 200 }));

    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    const run = await client.triggerSync('google-health');
    expect(run.counts.dailyMetrics).toBe(7);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/sync/google-health',
      expect.objectContaining({ method: 'POST' }),
    );

    const status = await client.disconnectSource('google-health');
    expect(status.state).toBe('disconnected');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/auth/google/disconnect',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('triggers Fitbod full backfill, parallel sync, and Fitbod disconnect', async () => {
    const fitbodResult = {
      source: 'fitbod',
      mode: 'full',
      status: {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: '2026-12-18T12:00:00.000Z',
        detail: 'Synced',
      },
      counts: {
        dailyMetrics: 0,
        sleepSessions: 0,
        activities: 0,
        bodyMeasurements: 0,
        workouts: 42,
        workoutSets: 510,
        personalRecords: 12,
        muscleBalanceSnapshots: 8,
        strengthScoreSnapshots: 1,
      },
    };
    const parallelResponse = {
      triggeredAt: '2026-12-18T12:00:00.000Z',
      onlyStale: true,
      results: {
        fitbod: {
          source: 'fitbod',
          outcome: 'synced',
          result: fitbodResult,
          status: fitbodResult.status,
        },
        'google-health': {
          source: 'google-health',
          outcome: 'skipped',
          reason: 'fresh',
          status: {
            source: 'google-health',
            label: 'Google Health',
            state: 'connected',
            lastSyncedAt: '2026-12-18T11:50:00.000Z',
            detail: 'Synced',
          },
        },
      },
    };
    const disconnectedStatus = {
      source: 'fitbod',
      label: 'Fitbod MCP',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(fitbodResult), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(parallelResponse), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(disconnectedStatus), { status: 200 }));

    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    const fullRun = await client.triggerSync('fitbod', { mode: 'full' });
    expect(fullRun.counts.workouts).toBe(42);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/sync/fitbod',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ mode: 'full' }),
      }),
    );

    const parallel = await client.triggerParallelSync({ onlyStale: true });
    expect(parallel.results.fitbod.outcome).toBe('synced');
    expect(parallel.results['google-health'].outcome).toBe('skipped');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/sync',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ onlyStale: true }),
      }),
    );

    const disconnected = await client.disconnectSource('fitbod');
    expect(disconnected.state).toBe('disconnected');
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      '/auth/fitbod/disconnect',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('throws Wb2ApiError on non-OK HTTP status', async () => {
    const fetchMock = vi.fn(async () => new Response('Unavailable', { status: 503 }));
    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });

    await expect(client.getHealth()).rejects.toBeInstanceOf(Wb2ApiError);
  });
});
