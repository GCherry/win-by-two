import { describe, expect, it, vi } from 'vitest';
import { createWb2Client, Wb2ApiError } from '../api/index.js';
import {
  ASK_WB2_BENCHMARK_QUESTIONS,
  BASELINE_MIN_SAMPLES,
  buildConversationContextWindow,
  compactConversationProvenance,
  computePercentileRange,
  computeTargetRingProgress,
  CONVERSATION_CONTEXT_WINDOW_SIZE,
  DEFAULT_THEME_MODE,
  DEFAULT_THEME_PALETTE,
  DEFAULT_TIME_RANGE,
  DEFAULT_USER_TARGETS,
  evaluateBaselineStatus,
  formatConversationAsMarkdown,
  formatSyncFreshness,
  getCurrentMonthIso,
  getDefaultAppSettings,
  getInitialShellPreferences,
  getRefreshTokenRemainingHours,
  isRefreshTokenExpired,
  isRefreshTokenExpiringSoon,
  isSourceStale,
  scaleWeeklyTarget,
  shapeDualWaveSeries,
  shiftMonthIso,
} from '../domain/index.js';
import {
  displayWeightToKg,
  formatBodyFat,
  formatCalories,
  formatCount,
  formatDistance,
  formatDuration,
  formatMonthLabel,
  formatPersonalRecordValue,
  formatSleepHours,
  formatTimeRangeKicker,
  formatTimeRangeLabel,
  formatVolume,
  formatWeight,
  formatWeightDelta,
  hoursToSleepSec,
  kgToDisplayVolume,
  kgToDisplayWeight,
  kgToLb,
  lbToKg,
  metersToMiles,
  milesToMeters,
  sleepSecToHours,
} from '../format/index.js';
import { dashboardQueryOptions, wb2Keys } from '../hooks/index.js';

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

  it('fetches dashboard data with range/month query params and AbortSignal', async () => {
    const payload = {
      range: '30D',
      windowStartDate: '2026-11-20',
      windowEndDate: '2026-12-19',
      windowDays: 30,
      generatedAt: '2026-12-19T12:00:00.000Z',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(payload), { status: 200 }));
    const controller = new AbortController();
    const client = createWb2Client({ baseUrl: 'http://127.0.0.1:8765', fetch: fetchMock });

    await client.getDashboard({ range: '30D', month: '2026-11' }, { signal: controller.signal });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:8765/api/dashboard?range=30D&month=2026-11',
      expect.objectContaining({ signal: controller.signal }),
    );

    await client.getDashboard();
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:8765/api/dashboard',
      expect.objectContaining({ method: 'GET' }),
    );

    const opts = dashboardQueryOptions(client, { range: '90D', month: '2026-12' });
    expect(opts.queryKey).toEqual([...wb2Keys.dashboards(), '90D', '2026-12']);
    expect(wb2Keys.dashboard('7D')).toEqual(['wb2', 'dashboard', '7D', 'current']);
  });
});

describe('@wb2/core dashboard formatters and domain math', () => {
  it('formats volume, weight deltas, PR values, counts, month labels, and kickers', () => {
    expect(kgToDisplayVolume(1000, 'metric')).toBe(1000);
    expect(kgToDisplayVolume(1000, 'imperial')).toBe(2205);
    expect(formatVolume(1000, 'imperial')).toBe('2,205 lb');
    expect(formatVolume(1000, 'metric')).toBe('1,000 kg');

    expect(formatWeightDelta(-1, 'metric')).toBe('-1.0 kg');
    expect(formatWeightDelta(1, 'metric')).toBe('+1.0 kg');
    expect(formatWeightDelta(-0.01, 'metric')).toBe('0.0 kg');
    expect(formatWeightDelta(2, 'imperial')).toBe('+4.4 lb');

    expect(formatPersonalRecordValue(100, 'kg', 'imperial')).toBe('220.5 lb');
    expect(formatPersonalRecordValue(100, 'kg', 'metric')).toBe('100.0 kg');
    expect(formatPersonalRecordValue(5000, 'm', 'imperial')).toBe('3.11 mi');
    expect(formatPersonalRecordValue(3600, 's', 'metric')).toBe('1h');
    expect(formatPersonalRecordValue(12, 'reps', 'imperial')).toBe('12 reps');
    expect(formatPersonalRecordValue(42, 'pts', 'imperial')).toBe('42 pts');

    expect(formatCount(10450.4)).toBe('10,450');
    expect(formatMonthLabel('2026-12')).toBe('Dec 2026');
    expect(formatMonthLabel('2027-01')).toBe('Jan 2027');
    expect(formatMonthLabel('invalid')).toBe('invalid');
    expect(formatTimeRangeKicker('7D')).toBe('7D · Current Training Week');
    expect(formatTimeRangeKicker('All')).toBe('All Time · Complete History');
  });

  it('computes ring progress, multi-week scaling, percentiles, baseline status, wave series, and month shifts', () => {
    expect(computeTargetRingProgress(4, 4)).toEqual({ ratio: 1, percent: 100, hasTarget: true });
    expect(computeTargetRingProgress(6, 4)).toEqual({ ratio: 1, percent: 150, hasTarget: true });
    expect(computeTargetRingProgress(null, 4)).toEqual({
      ratio: 0,
      percent: null,
      hasTarget: true,
    });
    expect(computeTargetRingProgress(4, null)).toEqual({
      ratio: 0,
      percent: null,
      hasTarget: false,
    });
    expect(computeTargetRingProgress(4, 0)).toEqual({
      ratio: 0,
      percent: null,
      hasTarget: false,
    });

    expect(scaleWeeklyTarget(4, 7)).toBe(4);
    expect(scaleWeeklyTarget(4, 30)).toBe(17);
    expect(scaleWeeklyTarget(150, 30)).toBe(643);
    expect(scaleWeeklyTarget(4, 90)).toBe(51);
    expect(scaleWeeklyTarget(null, 30)).toBeNull();
    expect(scaleWeeklyTarget(0, 30)).toBe(0);

    expect(computePercentileRange([])).toBeNull();
    expect(computePercentileRange([60])).toEqual({ min: 60, max: 60 });
    expect(computePercentileRange([50, 55, 60, 65, 70, 75, 80])).toEqual({ min: 53, max: 77 });

    expect(evaluateBaselineStatus(null, 50, 70, 10)).toBe('no-data');
    expect(evaluateBaselineStatus(60, null, null, 3, BASELINE_MIN_SAMPLES)).toBe('building');
    expect(evaluateBaselineStatus(60, null, null, 5, BASELINE_MIN_SAMPLES)).toBe('no-data');
    expect(evaluateBaselineStatus(48, 50, 70, 10)).toBe('below');
    expect(evaluateBaselineStatus(72, 50, 70, 10)).toBe('above');
    expect(evaluateBaselineStatus(60, 50, 70, 10)).toBe('in-range');

    const shapedImperial = shapeDualWaveSeries(
      [
        {
          bucketKey: '2026-12-18',
          label: 'Dec 18',
          startDate: '2026-12-18',
          endDate: '2026-12-18',
          volumeKg: 1000,
          hrvMs: 64,
          workoutCount: 1,
        },
        {
          bucketKey: '2026-12-19',
          label: 'Dec 19',
          startDate: '2026-12-19',
          endDate: '2026-12-19',
          volumeKg: null,
          hrvMs: null,
          workoutCount: 0,
        },
      ],
      'imperial',
    );
    expect(shapedImperial.volumeUnitLabel).toBe('lb');
    expect(shapedImperial.hasVolumeData).toBe(true);
    expect(shapedImperial.hasHrvData).toBe(true);
    expect(shapedImperial.points[0]?.volumeDisplay).toBe(2205);
    expect(shapedImperial.points[1]?.volumeDisplay).toBeNull();

    const shapedMetric = shapeDualWaveSeries(
      [
        {
          bucketKey: '2026-12-19',
          label: 'Dec 19',
          startDate: '2026-12-19',
          endDate: '2026-12-19',
          volumeKg: 0,
          hrvMs: null,
          workoutCount: 0,
        },
      ],
      'metric',
    );
    expect(shapedMetric.volumeUnitLabel).toBe('kg');
    expect(shapedMetric.hasVolumeData).toBe(false);
    expect(shapedMetric.hasHrvData).toBe(false);

    expect(getCurrentMonthIso(new Date('2026-12-19T23:00:00.000Z'))).toBe('2026-12');
    expect(shiftMonthIso('2026-12', 1)).toBe('2027-01');
    expect(shiftMonthIso('2026-01', -1)).toBe('2025-12');
    expect(shiftMonthIso('bad', 1)).toBe('bad');
  });

  it('provides 6 benchmark questions, 10-message context window slicing, and Markdown export', () => {
    expect(CONVERSATION_CONTEXT_WINDOW_SIZE).toBe(10);
    expect(ASK_WB2_BENCHMARK_QUESTIONS).toHaveLength(6);
    for (const chip of ASK_WB2_BENCHMARK_QUESTIONS) {
      expect(chip.label.trim().length).toBeGreaterThan(0);
      expect(chip.prompt.trim().length).toBeGreaterThan(0);
    }

    expect(compactConversationProvenance(null)).toBeNull();
    expect(compactConversationProvenance({})).toBeNull();
    expect(
      compactConversationProvenance({
        queries: ['recent-training'],
        windowRange: '7D',
        from: '',
        sources: {
          fitbod: { state: 'connected', lastSyncedAt: '2026-12-20T10:00:00.000Z' },
        },
        partialSource: false,
      }),
    ).toEqual({
      queries: ['recent-training'],
      windowRange: '7D',
      sources: {
        fitbod: { state: 'connected', lastSyncedAt: '2026-12-20T10:00:00.000Z' },
      },
      partialSource: false,
    });

    const twelveMessages = Array.from({ length: 12 }, (_, idx) => ({
      id: `m-${idx + 1}`,
      conversationId: 'conv-1',
      role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `Message ${idx + 1}`,
      metadata:
        idx === 11
          ? {
              queries: ['recovery' as const],
              windowRange: '30D' as const,
              partialSource: true,
              sources: {
                'google-health': {
                  state: 'connected' as const,
                  lastSyncedAt: '2026-12-20T12:00:00.000Z',
                  freshnessLabel: '1h ago',
                },
              },
            }
          : null,
      createdAt: `2026-12-20T12:${String(idx).padStart(2, '0')}:00.000Z`,
    }));

    const window = buildConversationContextWindow(twelveMessages);
    expect(window.maxMessages).toBe(10);
    expect(window.totalMessages).toBe(12);
    expect(window.truncatedCount).toBe(2);
    expect(window.messages).toHaveLength(10);
    expect(window.messages[0]?.id).toBe('m-3');
    expect(window.messages[9]?.id).toBe('m-12');
    expect(window.messages[9]?.metadata?.queries).toEqual(['recovery']);

    const emptyWindow = buildConversationContextWindow([]);
    expect(emptyWindow.totalMessages).toBe(0);
    expect(emptyWindow.truncatedCount).toBe(0);
    expect(emptyWindow.messages).toEqual([]);

    const md = formatConversationAsMarkdown({
      id: 'conv-1',
      title: 'Recovery check',
      createdAt: '2026-12-20T12:00:00.000Z',
      updatedAt: '2026-12-20T12:11:00.000Z',
      messages: [twelveMessages[0]!, twelveMessages[11]!],
    });
    expect(md).toContain('# Recovery check');
    expect(md).toContain('### You');
    expect(md).toContain('### Ask WB2');
    expect(md).toContain('*Data used: queries: recovery · range: 30D');
  });

  it('calls conversation endpoints via Wb2Client and builds conversation query keys', async () => {
    const listPayload = { conversations: [] };
    const detailPayload = {
      id: 'c-1',
      title: 'Test Thread',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
      messages: [],
    };
    const msgPayload = {
      id: 'm-1',
      conversationId: 'c-1',
      role: 'user',
      content: 'How was my sleep?',
      metadata: null,
      createdAt: '2026-12-20T10:01:00.000Z',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(listPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(detailPayload), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(detailPayload), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(msgPayload), { status: 201 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deleted: true, id: 'c-1' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ deletedCount: 2 }), { status: 200 }),
      );

    const client = createWb2Client({ baseUrl: '', fetch: fetchMock });
    expect((await client.listConversations()).conversations).toEqual([]);
    expect((await client.createConversation({ title: 'Test Thread' })).id).toBe('c-1');
    expect((await client.getConversation('c-1')).title).toBe('Test Thread');
    expect(
      (
        await client.appendConversationMessage('c-1', {
          role: 'user',
          content: 'How was my sleep?',
        })
      ).id,
    ).toBe('m-1');
    expect((await client.deleteConversation('c-1')).deleted).toBe(true);
    expect((await client.clearConversations()).deletedCount).toBe(2);

    expect(wb2Keys.conversations()).toEqual(['wb2', 'conversations']);
    expect(wb2Keys.conversation('c-1')).toEqual(['wb2', 'conversations', 'c-1']);
  });
});

