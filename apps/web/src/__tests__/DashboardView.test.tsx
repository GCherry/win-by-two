import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DashboardResponse } from '@wb2/core/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, createTestQueryClient } from '../app/providers.js';
import { DashboardView } from '../features/dashboard/DashboardView.js';
import { DailyTargetsGrid } from '../features/dashboard/components/DailyTargetsGrid.js';
import { OverviewHeroCard } from '../features/dashboard/components/OverviewHeroCard.js';

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date('2026-12-19T12:00:00.000Z'));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

export function buildDashboardFixture(overrides?: Partial<DashboardResponse>): DashboardResponse {
  return {
    range: '7D',
    windowStartDate: '2026-12-13',
    windowEndDate: '2026-12-19',
    windowDays: 7,
    generatedAt: '2026-12-19T12:00:00.000Z',
    sources: {
      fitbod: {
        source: 'fitbod',
        label: 'Fitbod MCP',
        state: 'connected',
        lastSyncedAt: '2026-12-19T11:45:00.000Z',
        detail: 'Synced',
      },
      googleHealth: {
        source: 'google-health',
        label: 'Google Health',
        state: 'connected',
        lastSyncedAt: '2026-12-19T11:50:00.000Z',
        detail: 'Synced',
      },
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
      workoutsTargetPeriod: 4,
      workoutsWeeklyAvg: 3,
      strengthScore: 78.5,
      strengthScoreDelta: 3.0,
      strengthScoreCapturedAt: '2026-12-19T11:00:00.000Z',
      avgDailySteps: 9800,
      stepsTargetDaily: 10000,
      totalAzm: 180,
      azmTargetWeekly: 150,
      azmTargetPeriod: 150,
      azmWeeklyAvg: 180,
      weightDeltaKg: -1.0,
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
        latestWeightKg: 80.0,
        weightDeltaKg: -1.0,
        latestBodyFatPct: 15.2,
        bodyFatDeltaPct: -0.4,
        targetWeightKg: 78.0,
        targetBodyFatPct: 14.0,
        measuredAt: '2026-12-19T07:00:00.000Z',
      },
      calories: {
        avgDailyKcal: 2640,
        targetDailyKcal: 2600,
        daysCount: 7,
      },
    },
    waveGranularity: 'day',
    waveSeries: [
      {
        bucketKey: '2026-12-17',
        label: 'Dec 17',
        startDate: '2026-12-17',
        endDate: '2026-12-17',
        volumeKg: 3000,
        hrvMs: 62,
        workoutCount: 1,
      },
      {
        bucketKey: '2026-12-18',
        label: 'Dec 18',
        startDate: '2026-12-18',
        endDate: '2026-12-18',
        volumeKg: 4000,
        hrvMs: 66,
        workoutCount: 1,
      },
      {
        bucketKey: '2026-12-19',
        label: 'Dec 19',
        startDate: '2026-12-19',
        endDate: '2026-12-19',
        volumeKg: 3000,
        hrvMs: 68,
        workoutCount: 1,
      },
    ],
    recentPrs: [
      {
        id: 'pr-1',
        exerciseName: 'Barbell Bench Press',
        metricType: 'max_weight',
        value: 100,
        unit: 'kg',
        achievedAt: '2026-12-18T14:30:00Z',
      },
    ],
    muscleLoad: {
      source: 'workouts',
      items: [
        { muscleGroup: 'Chest', volumeKg: 5000, setsCount: 14, percentage: 100, neglected: false },
        { muscleGroup: 'Legs', volumeKg: 2000, setsCount: 6, percentage: 40, neglected: true },
      ],
      neglected: { muscleGroup: 'Legs', volumeKg: 2000, setsCount: 6, percentage: 40, neglected: true },
    },
    attendance: {
      month: '2026-12',
      label: 'Dec 2026',
      daysInMonth: 31,
      firstWeekday: 2,
      days: Array.from({ length: 31 }, (_, i) => ({
        date: `2026-12-${String(i + 1).padStart(2, '0')}`,
        dayOfMonth: i + 1,
        fitbodWorkouts: i === 17 || i === 18 ? 1 : 0,
        cardioActivities: i === 16 || i === 18 ? 1 : 0,
      })),
    },
    ...overrides,
  };
}

function renderDashboard(options?: {
  units?: 'imperial' | 'metric';
  range?: '7D' | '30D' | '90D' | 'YTD' | 'All';
  palette?: 'mint-gold-black' | 'gold-black-white';
  mode?: 'dark' | 'light';
  fixture?: DashboardResponse;
}) {
  const settings = {
    unitSystem: options?.units ?? 'imperial',
    themePalette: options?.palette ?? 'mint-gold-black',
    themeMode: options?.mode ?? 'dark',
    timeRange: options?.range ?? '7D',
    targets: {
      workoutsPerWeek: 4,
      dailySteps: 10000,
      weeklyAzm: 150,
      sleepSec: 28800,
      weightKg: 78,
      bodyFatPct: 14,
      dailyCaloriesKcal: 2600,
    },
    updatedAt: '2026-12-19T12:00:00.000Z',
  };

  const fetchMock = vi.fn(async (input: string) => {
    if (input === '/api/settings') {
      return new Response(JSON.stringify(settings), { status: 200 });
    }
    if (input.startsWith('/api/dashboard')) {
      const url = new URL(input, 'http://127.0.0.1:8765');
      const reqRange = (url.searchParams.get('range') ?? '7D') as DashboardResponse['range'];
      const reqMonth = url.searchParams.get('month') ?? '2026-12';
      const base = options?.fixture ?? buildDashboardFixture();
      const payload: DashboardResponse = {
        ...base,
        range: reqRange,
        attendance:
          reqMonth === base.attendance.month
            ? base.attendance
            : {
                month: reqMonth,
                label: 'Nov 2026',
                daysInMonth: 30,
                firstWeekday: 0,
                days: Array.from({ length: 30 }, (_, i) => ({
                  date: `${reqMonth}-${String(i + 1).padStart(2, '0')}`,
                  dayOfMonth: i + 1,
                  fitbodWorkouts: i === 4 ? 1 : 0,
                  cardioActivities: 0,
                })),
              },
      };
      return new Response(JSON.stringify(payload), { status: 200 });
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
          range: url.searchParams.get('range') ?? settings.timeRange,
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
          range: url.searchParams.get('range') ?? settings.timeRange,
          windowStartDate: '2026-12-13',
          windowEndDate: '2026-12-19',
          days: [],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ status: 'ok', sources: [] }), { status: 200 });
  });

  vi.stubGlobal('fetch', fetchMock);
  const queryClient = createTestQueryClient();
  return {
    fetchMock,
    ...render(
      <AppProviders queryClient={queryClient}>
        <DashboardView />
      </AppProviders>,
    ),
  };
}

describe('DashboardView', () => {
  it('renders live SQLite Cockpit widgets with US Imperial formatting and zero synthetic scores', async () => {
    renderDashboard({ units: 'imperial' });

    await waitFor(() => {
      expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('22,046 lb');
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByText('Score 78.5 (+3.0)')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Workouts: 3/4' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Steps Goal: 98%' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'AZM Goal: 120%' })).toBeInTheDocument();
    expect(screen.getByTestId('daily-sleep-value')).toHaveTextContent('7h 40m');
    expect(screen.getByTestId('daily-hrv-rhr-value')).toHaveTextContent('68ms / 54bpm');
    expect(screen.getByText(/HRV & RHR: In range/i)).toBeInTheDocument();
    expect(screen.getByTestId('daily-weight-value')).toHaveTextContent('176.4 lb');
    expect(screen.getByTestId('daily-calories-value')).toHaveTextContent('2,640');
    expect(screen.getByTestId('dual-wave-chart')).toBeInTheDocument();
    expect(screen.getByText('Barbell Bench Press')).toBeInTheDocument();
    expect(screen.getByText(/220\.5 lb/i)).toBeInTheDocument();
    expect(screen.getByText('Legs Under-Hit')).toBeInTheDocument();
    expect(screen.getByText('Recovery In Range')).toBeInTheDocument();
    expect(screen.getByTestId('attendance-month-label')).toHaveTextContent('Dec 2026');
    expect(screen.getByTestId('calendar-day-2026-12-19')).toHaveTextContent(
      '1 Fitbod Workout and 1 cardio Activity',
    );
    expect(screen.getByText('Under-hit')).toBeInTheDocument();

    // Zero synthetic scores anywhere on the page
    expect(screen.queryByText(/readiness score/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sleep score/i)).not.toBeInTheDocument();
  });

  it('converts volume, weight, PRs, and chart labels cleanly in Metric mode', async () => {
    renderDashboard({ units: 'metric', palette: 'gold-black-white', mode: 'light' });

    await waitFor(() => {
      expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('10,000 kg');
    });
    expect(screen.getByTestId('daily-weight-value')).toHaveTextContent('80.0 kg');
    expect(screen.getByText(/100\.0 kg/i)).toBeInTheDocument();
    expect(screen.getAllByText('Volume (kg)').length).toBeGreaterThanOrEqual(2);
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-palette')).toBe('gold-black-white');
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });
  });

  it('navigates Attendance Calendar months via Previous/Next controls', async () => {
    const { fetchMock } = renderDashboard();

    await screen.findByTestId('attendance-month-label');
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringMatching(/\/api\/dashboard\?range=7D&month=2026-11/),
        expect.anything(),
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('attendance-month-label')).toHaveTextContent('Nov 2026');
    });
  });

  it('degrades cleanly for Fitbod-only and empty cache states', async () => {
    const fitbodOnly = buildDashboardFixture({
      sources: {
        fitbod: {
          source: 'fitbod',
          label: 'Fitbod MCP',
          state: 'connected',
          lastSyncedAt: '2026-12-19T11:45:00.000Z',
          detail: 'Synced',
        },
        googleHealth: {
          source: 'google-health',
          label: 'Google Health',
          state: 'disconnected',
          lastSyncedAt: null,
          detail: 'Not connected yet',
        },
      },
      availability: {
        hasFitbodData: true,
        hasGoogleHealthData: false,
        fitbodWorkoutCount: 3,
        googleHealthDayCount: 0,
        hasAnyFitbodCache: true,
        hasAnyGoogleHealthCache: false,
      },
      overview: {
        ...buildDashboardFixture().overview,
        avgDailySteps: null,
        totalAzm: null,
        weightDeltaKg: null,
      },
      dailyTargets: {
        sleep: {
          avgDurationSec: null,
          avgEfficiencyPct: null,
          avgDeepSec: null,
          avgLightSec: null,
          avgRemSec: null,
          avgAwakeSec: null,
          targetSec: 28800,
          nightsCount: 0,
        },
        recovery: {
          latestHrvMs: null,
          avgHrvMs: null,
          hrvRange: {
            min: null,
            max: null,
            source: 'insufficient',
            sampleCount: 0,
            minRequiredSamples: 5,
            status: 'no-data',
          },
          latestRhrBpm: null,
          avgRhrBpm: null,
          rhrRange: {
            min: null,
            max: null,
            source: 'insufficient',
            sampleCount: 0,
            minRequiredSamples: 5,
            status: 'no-data',
          },
          daysCount: 0,
        },
        body: {
          latestWeightKg: null,
          weightDeltaKg: null,
          latestBodyFatPct: null,
          bodyFatDeltaPct: null,
          targetWeightKg: null,
          targetBodyFatPct: null,
          measuredAt: null,
        },
        calories: {
          avgDailyKcal: null,
          targetDailyKcal: null,
          daysCount: 0,
        },
      },
    });

    renderDashboard({ fixture: fitbodOnly });

    await waitFor(() => {
      expect(screen.getByTestId('dashboard-partial-source-notice')).toHaveTextContent(
        /Google Health not populated yet/i,
      );
    });
    expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('22,046 lb');
    expect(screen.getByText('Recovery Pending')).toBeInTheDocument();

    cleanup();

    const emptyFixture = buildDashboardFixture({
      availability: {
        hasFitbodData: false,
        hasGoogleHealthData: false,
        fitbodWorkoutCount: 0,
        googleHealthDayCount: 0,
        hasAnyFitbodCache: false,
        hasAnyGoogleHealthCache: false,
      },
      overview: {
        ...fitbodOnly.overview,
        totalVolumeKg: null,
        workoutsCount: 0,
        strengthScore: null,
        strengthScoreDelta: null,
      },
      waveSeries: [],
      recentPrs: [],
      muscleLoad: { source: 'none', items: [], neglected: null },
    });

    renderDashboard({ fixture: emptyFixture });
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-partial-source-notice')).toHaveTextContent(
        /No cached fitness data yet/i,
      );
    });
    expect(screen.getByTestId('dual-wave-empty')).toBeInTheDocument();
    expect(screen.getByText('No Fitbod muscle data cached yet')).toBeInTheDocument();
  });

  it('guards zero targets (no X/0 or Goal 0) and splits building badges when sample counts differ', async () => {
    const zeroTargetFixture = buildDashboardFixture({
      overview: {
        ...buildDashboardFixture().overview,
        workoutsCount: 3,
        workoutsTargetWeekly: 0,
        workoutsTargetPeriod: 0,
        avgDailySteps: null,
        stepsTargetDaily: 0,
        totalAzm: null,
        azmTargetWeekly: 0,
        azmTargetPeriod: 0,
      },
      dailyTargets: {
        ...buildDashboardFixture().dailyTargets,
        recovery: {
          latestHrvMs: 62,
          avgHrvMs: 62,
          hrvRange: {
            min: null,
            max: null,
            source: 'insufficient',
            sampleCount: 2,
            minRequiredSamples: 5,
            status: 'building',
          },
          latestRhrBpm: 56,
          avgRhrBpm: 56,
          rhrRange: {
            min: null,
            max: null,
            source: 'insufficient',
            sampleCount: 4,
            minRequiredSamples: 5,
            status: 'building',
          },
          daysCount: 4,
        },
      },
    });

    renderDashboard({ fixture: zeroTargetFixture });

    await waitFor(() => {
      expect(screen.getByRole('progressbar', { name: 'Workouts: 3' })).toBeInTheDocument();
    });
    expect(screen.getByText('No target set')).toBeInTheDocument();
    expect(screen.queryByText(/3\/0/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Goal 0/i)).not.toBeInTheDocument();
    expect(screen.getByText('HRV: Building baseline (2/5 days)')).toBeInTheDocument();
    expect(screen.getByText('RHR: Building baseline (4/5 days)')).toBeInTheDocument();
  });

  it('suppresses Goal 0.0h for sleep target 0, fixes HRV/RHR spacing, and sets WAI-ARIA progressbar attributes', async () => {
    const boundaryFixture = buildDashboardFixture({
      overview: {
        ...buildDashboardFixture().overview,
        workoutsCount: 3,
        workoutsTargetWeekly: 0,
        workoutsTargetPeriod: 0,
        totalAzm: 180,
        azmTargetWeekly: 150,
        azmTargetPeriod: 150,
      },
      dailyTargets: {
        ...buildDashboardFixture().dailyTargets,
        sleep: {
          ...buildDashboardFixture().dailyTargets.sleep,
          targetSec: 0,
        },
      },
    });

    renderDashboard({ fixture: boundaryFixture });

    await waitFor(() => {
      expect(screen.getByTestId('daily-hrv-rhr-value')).toHaveTextContent('68ms / 54bpm');
    });
    expect(screen.queryByText(/Goal 0\.0h/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Goal 0/i)).not.toBeInTheDocument();

    const indeterminateRing = screen.getByRole('progressbar', { name: 'Workouts: 3' });
    expect(indeterminateRing).not.toHaveAttribute('aria-valuenow');
    expect(indeterminateRing).not.toHaveAttribute('aria-valuetext');
    expect(indeterminateRing.querySelector('div[aria-hidden="true"]')).toHaveTextContent('3');

    const overTargetRing = screen.getByRole('progressbar', { name: 'AZM Goal: 120%' });
    expect(overTargetRing).toHaveAttribute('aria-valuemin', '0');
    expect(overTargetRing).toHaveAttribute('aria-valuemax', '100');
    expect(overTargetRing).toHaveAttribute('aria-valuenow', '100');
    expect(overTargetRing).toHaveAttribute('aria-valuetext', '120%');
    expect(overTargetRing.querySelector('div[aria-hidden="true"]')).toHaveTextContent('120%');

    cleanup();

    const fractionalTargetFixture = buildDashboardFixture({
      range: '7D',
      windowDays: 7,
      overview: {
        ...buildDashboardFixture().overview,
        workoutsCount: 3,
        workoutsTargetWeekly: 4,
        workoutsTargetPeriod: 4,
      },
    });
    renderDashboard({ fixture: fractionalTargetFixture });
    await waitFor(() => {
      expect(screen.getByRole('progressbar', { name: 'Workouts: 3/4' })).toBeInTheDocument();
    });
    const workoutsRing = screen.getByRole('progressbar', { name: 'Workouts: 3/4' });
    expect(workoutsRing).toHaveAttribute('aria-valuemin', '0');
    expect(workoutsRing).toHaveAttribute('aria-valuemax', '100');
    expect(workoutsRing).toHaveAttribute('aria-valuenow', '75');
    expect(workoutsRing).toHaveAttribute('aria-valuetext', '3/4');
    expect(workoutsRing.querySelector('div[aria-hidden="true"]')).toHaveTextContent('3/4');

    cleanup();

    const nullBiometricsFixture = buildDashboardFixture({
      dailyTargets: {
        ...buildDashboardFixture().dailyTargets,
        recovery: {
          ...buildDashboardFixture().dailyTargets.recovery,
          latestHrvMs: null,
          latestRhrBpm: null,
        },
      },
    });
    renderDashboard({ fixture: nullBiometricsFixture });
    await waitFor(() => {
      expect(screen.getByTestId('daily-hrv-rhr-value')).toHaveTextContent('— / —');
    });
  });

  it('guards non-finite targets, metrics, and progress ring ratios in OverviewHeroCard and DailyTargetsGrid (#79 F16)', async () => {
    const base = buildDashboardFixture();
    const nonFiniteFixture = buildDashboardFixture({
      overview: {
        ...base.overview,
        totalVolumeKg: Number.NaN,
        workoutsCount: Number.POSITIVE_INFINITY,
        workoutsTargetWeekly: Number.NaN,
        workoutsTargetPeriod: Number.POSITIVE_INFINITY,
        workoutsWeeklyAvg: Number.NaN,
        strengthScore: Number.POSITIVE_INFINITY,
        strengthScoreDelta: Number.NEGATIVE_INFINITY,
        avgDailySteps: Number.NaN,
        stepsTargetDaily: Number.POSITIVE_INFINITY,
        totalAzm: Number.NEGATIVE_INFINITY,
        azmTargetWeekly: Number.NaN,
        azmTargetPeriod: Number.NaN,
        azmWeeklyAvg: Number.NaN,
        weightDeltaKg: Number.NaN,
      },
      dailyTargets: {
        sleep: {
          ...base.dailyTargets.sleep,
          avgDurationSec: Number.NaN,
          avgEfficiencyPct: Number.POSITIVE_INFINITY,
          avgDeepSec: Number.NaN,
          avgRemSec: Number.NEGATIVE_INFINITY,
          avgLightSec: Number.NaN,
          targetSec: Number.POSITIVE_INFINITY,
        },
        recovery: {
          ...base.dailyTargets.recovery,
          latestHrvMs: Number.NaN,
          latestRhrBpm: Number.POSITIVE_INFINITY,
          hrvRange: { ...base.dailyTargets.recovery.hrvRange, min: Number.NaN, max: Number.POSITIVE_INFINITY },
          rhrRange: { ...base.dailyTargets.recovery.rhrRange, min: Number.NEGATIVE_INFINITY, max: Number.NaN },
        },
        body: {
          ...base.dailyTargets.body,
          latestWeightKg: Number.NaN,
          latestBodyFatPct: Number.POSITIVE_INFINITY,
          weightDeltaKg: Number.NEGATIVE_INFINITY,
          targetWeightKg: Number.NaN,
        },
        calories: {
          ...base.dailyTargets.calories,
          avgDailyKcal: Number.NaN,
          targetDailyKcal: Number.POSITIVE_INFINITY,
        },
      },
    });

    const { container } = render(
      <>
        <OverviewHeroCard
          range="7D"
          windowDays={7}
          overview={nonFiniteFixture.overview}
          units="imperial"
        />
        <DailyTargetsGrid dailyTargets={nonFiniteFixture.dailyTargets} units="imperial" />
      </>,
    );

    expect(screen.getByTestId('overview-total-volume')).toHaveTextContent('No Workouts');
    expect(screen.getByTestId('daily-sleep-value')).toHaveTextContent('—');
    expect(screen.getByTestId('daily-hrv-rhr-value')).toHaveTextContent('— / —');
    expect(screen.getByTestId('daily-weight-value')).toHaveTextContent('—');
    expect(screen.getByTestId('daily-calories-value')).toHaveTextContent('—');
    expect(container.textContent).not.toMatch(/\b(?:NaN|Infinity)\b/);
    const circles = container.querySelectorAll('circle[stroke-dashoffset]');
    expect(circles.length).toBe(3);
    for (const circle of circles) {
      expect(circle.getAttribute('stroke-dashoffset')).not.toBe('NaN');
      expect(circle.getAttribute('stroke-dashoffset')).not.toBe('Infinity');
      expect(circle.getAttribute('stroke-dashoffset')).not.toBe('-Infinity');
    }
  });
});
