import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type {
  ActivityDetailResponse,
  BiometricsResponse,
  PersonalRecordsResponse,
  UnifiedFeedItem,
  UnifiedFeedResponse,
  UnitSystem,
  UpsertDedupOverrideInput,
  WorkoutDetailResponse,
} from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, createTestQueryClient } from '../app/providers.js';
import { ActivityFeedList } from '../features/workouts/components/ActivityFeedList.js';
import { WorkoutsBiometricsView } from '../features/workouts/WorkoutsBiometricsView.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SLASH_ACTIVITY_ID = 'users/me/dataSources/raw/exercise/act-1';

function buildSettings(unitSystem: UnitSystem = 'imperial') {
  return {
    unitSystem,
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
    updatedAt: '2026-12-19T12:00:00.000Z',
  };
}

function buildFeedItems(): UnifiedFeedItem[] {
  return [
    {
      id: 'w-1',
      kind: 'workout',
      source: 'fitbod',
      name: 'Upper Body Strength',
      startedAt: '2026-12-18T14:00:00.000Z',
      endedAt: '2026-12-18T14:55:00.000Z',
      durationSec: 3300,
      totalVolumeKg: 10000,
      muscleGroups: ['Chest', 'Back'],
      distanceM: null,
      caloriesKcal: 420,
      setsCount: 12,
      dedupGroupId: 'grp-1',
      isDuplicate: false,
      duplicateCount: 1,
      linkedDuplicates: [
        {
          id: SLASH_ACTIVITY_ID,
          kind: 'activity',
          source: 'google-health',
          name: 'Weightlifting Session',
          startedAt: '2026-12-18T14:05:00.000Z',
          endedAt: '2026-12-18T14:55:00.000Z',
          durationSec: 3000,
          totalVolumeKg: null,
          muscleGroups: [],
          distanceM: null,
          caloriesKcal: 410,
          setsCount: 0,
          dedupGroupId: 'grp-1',
          isDuplicate: true,
        },
      ],
      matchReason: 'cross-source-overlap',
      activeOverride: null,
      keptBothLinks: [],
      prCount: 1,
    },
    {
      id: SLASH_ACTIVITY_ID,
      kind: 'activity',
      source: 'google-health',
      name: 'Morning Run',
      startedAt: '2026-12-19T07:00:00.000Z',
      endedAt: '2026-12-19T07:30:00.000Z',
      durationSec: 1800,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: 5000,
      caloriesKcal: 450,
      setsCount: 0,
      dedupGroupId: null,
      isDuplicate: false,
      duplicateCount: 0,
      linkedDuplicates: [],
      matchReason: null,
      activeOverride: null,
      keptBothLinks: [],
      prCount: 0,
    },
  ];
}

function buildWorkoutDetail(item: UnifiedFeedItem): WorkoutDetailResponse {
  return {
    workout: item,
    exerciseCount: 1,
    setsCount: 2,
    exercises: [
      {
        exerciseName: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        setsCount: 2,
        totalVolumeKg: 1000,
        sets: [
          {
            id: 'set-1',
            setOrder: 1,
            exerciseName: 'Barbell Bench Press',
            reps: 5,
            weightKg: 100,
            durationSec: null,
            distanceM: null,
            volumeKg: 500,
            isPr: true,
            prMetricTypes: ['max_weight'],
          },
          {
            id: 'set-2',
            setOrder: 2,
            exerciseName: 'Barbell Bench Press',
            reps: 5,
            weightKg: 100,
            durationSec: null,
            distanceM: null,
            volumeKg: 500,
            isPr: false,
            prMetricTypes: [],
          },
        ],
        prs: [
          {
            id: 'pr-1',
            exerciseName: 'Barbell Bench Press',
            muscleGroup: 'Chest',
            metricType: 'max_weight',
            value: 100,
            unit: 'kg',
            achievedAt: '2026-12-18T14:20:00.000Z',
            workoutId: 'w-1',
          },
        ],
      },
    ],
    prs: [
      {
        id: 'pr-1',
        exerciseName: 'Barbell Bench Press',
        muscleGroup: 'Chest',
        metricType: 'max_weight',
        value: 100,
        unit: 'kg',
        achievedAt: '2026-12-18T14:20:00.000Z',
        workoutId: 'w-1',
      },
    ],
  };
}

function buildActivityDetail(item: UnifiedFeedItem): ActivityDetailResponse {
  return {
    activity: item,
    metrics: {
      exerciseType: 'Running',
      avgHeartRateBpm: 152,
      maxHeartRateBpm: 171,
      activeZoneMinutes: 28,
      steps: 4920,
      elevationGainM: 100,
    },
  };
}

function buildPrResponse(exercise: string | null): PersonalRecordsResponse {
  const allRecords = [
    {
      id: 'pr-1',
      exerciseName: 'Barbell Bench Press',
      muscleGroup: 'Chest',
      metricType: 'max_weight',
      value: 100,
      unit: 'kg',
      achievedAt: '2026-12-18T14:20:00.000Z',
      workoutId: 'w-1',
    },
    {
      id: 'pr-2',
      exerciseName: 'Barbell Squat',
      muscleGroup: 'Quads',
      metricType: 'max_weight',
      value: 140,
      unit: 'kg',
      achievedAt: '2026-12-17T15:00:00.000Z',
      workoutId: 'w-2',
    },
  ];
  const filtered = exercise
    ? allRecords.filter((r) => r.exerciseName === exercise)
    : allRecords;
  return {
    range: '7D',
    exercise,
    muscleGroup: null,
    q: null,
    totalCount: filtered.length,
    exercises: ['Barbell Bench Press', 'Barbell Squat'],
    muscleGroups: [
      { muscleGroup: 'Chest', prCount: 1, exerciseCount: 1 },
      { muscleGroup: 'Quads', prCount: 1, exerciseCount: 1 },
    ],
    exerciseDirectory: [
      { exerciseName: 'Barbell Bench Press', muscleGroup: 'Chest', prCount: 1 },
      { exerciseName: 'Barbell Squat', muscleGroup: 'Quads', prCount: 1 },
    ],
    records: filtered,
  };
}

function buildBiometricsResponse(): BiometricsResponse {
  return {
    range: '7D',
    windowStartDate: '2026-12-13',
    windowEndDate: '2026-12-19',
    days: [
      {
        date: '2026-12-18',
        sleepDurationSec: 27600,
        sleepEfficiencyPct: 91.2,
        sleepDeepSec: 5100,
        sleepLightSec: 14100,
        sleepRemSec: 6900,
        sleepAwakeSec: 1500,
        hrvMs: 68,
        restingHeartRateBpm: 54,
        steps: 10500,
        activeZoneMinutes: 42,
        caloriesKcal: 2640,
        weightKg: 80,
        bodyFatPct: 15.2,
      },
    ],
  };
}

function createFeedHarness(options?: {
  units?: UnitSystem;
  items?: UnifiedFeedItem[];
  hiddenDuplicate?: UnifiedFeedItem;
  failOverride?: boolean;
}) {
  const settings = buildSettings(options?.units ?? 'imperial');
  let items = options?.items ?? buildFeedItems();
  const hiddenDuplicate = options?.hiddenDuplicate ?? {
    id: 'gh-dup-1',
    kind: 'activity' as const,
    source: 'google-health' as const,
    name: 'Weightlifting Duplicate',
    startedAt: '2026-12-18T14:05:00.000Z',
    endedAt: '2026-12-18T14:55:00.000Z',
    durationSec: 3000,
    totalVolumeKg: null,
    muscleGroups: [],
    distanceM: null,
    caloriesKcal: 410,
    setsCount: 0,
    dedupGroupId: 'grp-1',
    isDuplicate: true,
    duplicateCount: 0,
    linkedDuplicates: [],
    matchReason: 'cross-source-overlap' as const,
    activeOverride: null,
    keptBothLinks: [],
    prCount: 0,
  };

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://127.0.0.1:8765');

    if (url.pathname === '/api/settings') {
      return new Response(JSON.stringify(settings), { status: 200 });
    }

    if (url.pathname === '/api/workouts-activities') {
      const source = url.searchParams.get('source') ?? 'all';
      const includeDuplicates = url.searchParams.get('includeDuplicates') === 'true';
      let result = [...items];
      if (includeDuplicates && options?.items === undefined) {
        result = [...result, hiddenDuplicate];
      }
      if (source !== 'all') {
        result = result.filter((i) => i.source === source);
      }
      const payload: UnifiedFeedResponse = {
        includeDuplicates,
        items: result,
        counts: {
          totalRaw: items.length + 1,
          totalDeduplicated: items.length,
          hiddenDuplicates: 1,
          workouts: result.filter((i) => i.kind === 'workout').length,
          activities: result.filter((i) => i.kind === 'activity').length,
        },
      };
      return new Response(JSON.stringify(payload), { status: 200 });
    }

    if (url.pathname === '/api/workouts/detail') {
      const id = url.searchParams.get('id') ?? '';
      const target = items.find((i) => i.id === id) ?? items[0]!;
      return new Response(JSON.stringify(buildWorkoutDetail(target)), { status: 200 });
    }

    if (url.pathname === '/api/activities/detail') {
      const id = url.searchParams.get('id') ?? '';
      const target = items.find((i) => i.id === id);
      if (!target) {
        return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
      }
      return new Response(JSON.stringify(buildActivityDetail(target)), { status: 200 });
    }

    if (url.pathname === '/api/dedup/overrides' && init?.method === 'PUT') {
      if (options?.failOverride) {
        return new Response(JSON.stringify({ error: 'boom' }), { status: 500 });
      }
      const body = JSON.parse(String(init.body)) as UpsertDedupOverrideInput;
      const override = {
        id: 'ovr-1',
        primaryRecordId: body.primaryRecordId,
        secondaryRecordId: body.secondaryRecordId,
        action: body.action,
        createdAt: '2026-12-19T12:00:00.000Z',
        updatedAt: '2026-12-19T12:00:00.000Z',
      };
      if (body.action === 'keep-both') {
        items = items.map((item) => {
          if (item.id === body.primaryRecordId && item.linkedDuplicates.length > 0) {
            return {
              ...item,
              duplicateCount: 0,
              linkedDuplicates: [],
              keptBothLinks: [
                {
                  override,
                  linkedRecord: item.linkedDuplicates[0]!,
                  matchReason: item.matchReason ?? 'cross-source-overlap',
                },
              ],
            };
          }
          return item;
        });
      }
      return new Response(JSON.stringify({ override, group: null }), { status: 200 });
    }

    if (url.pathname.startsWith('/api/dedup/overrides/') && init?.method === 'DELETE') {
      const id = decodeURIComponent(url.pathname.replace('/api/dedup/overrides/', ''));
      items = buildFeedItems();
      return new Response(JSON.stringify({ deleted: true, id }), { status: 200 });
    }

    if (url.pathname === '/api/personal-records') {
      return new Response(
        JSON.stringify(buildPrResponse(url.searchParams.get('exercise'))),
        { status: 200 },
      );
    }

    if (url.pathname === '/api/biometrics') {
      return new Response(JSON.stringify(buildBiometricsResponse()), { status: 200 });
    }

    return new Response(JSON.stringify({ status: 'ok', sources: [] }), { status: 200 });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, queryClient: createTestQueryClient() };
}

describe('Workouts & Biometrics Feed', () => {
  it('renders unified feed badges, Imperial/Metric formatting, and lazy Workout drill-down', async () => {
    const { fetchMock, queryClient } = createFeedHarness({ units: 'imperial' });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByText('Upper Body Strength')).toBeInTheDocument();
    });

    expect(screen.getByText('Workout · Fitbod')).toBeInTheDocument();
    expect(screen.getByText('Activity · Google Health')).toBeInTheDocument();
    expect(screen.getByText('1 PR')).toBeInTheDocument();
    expect(screen.getByText(/22,046 lb/)).toBeInTheDocument();
    expect(screen.getByText(/3\.11 mi/)).toBeInTheDocument();

    // Detail endpoint must NOT be called before clicking to expand
    expect(
      fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/workouts/detail')),
    ).toBe(false);

    // Click to expand Fitbod Workout drill-down
    fireEvent.click(screen.getByRole('button', { name: /^Workout · Fitbod.*Upper Body Strength/i }));

    await waitFor(() => {
      expect(screen.getByText('Barbell Bench Press')).toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workouts/detail?id=w-1',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('Chest')).toBeInTheDocument();
    expect(screen.getByText(/Max Weight: 220\.5 lb/)).toBeInTheDocument();
    expect(screen.getAllByText('5 × 220.5 lb')).toHaveLength(2);
    expect(screen.getAllByText('1,102 lb')).toHaveLength(2);
    const prRow = screen.getAllByRole('row')[1]!;
    expect(within(prRow).getByText('PR')).toBeInTheDocument();

    // Metric mode check
    cleanup();
    const metricHarness = createFeedHarness({ units: 'metric' });
    render(
      <AppProviders queryClient={metricHarness.queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );
    await waitFor(() => {
      expect(screen.getByText(/10,000 kg/)).toBeInTheDocument();
    });
    expect(screen.getByText(/5\.00 km/)).toBeInTheDocument();
  });

  it('lazy-loads Google Health Activity session metrics with slash-containing ID', async () => {
    const { fetchMock, queryClient } = createFeedHarness({ units: 'imperial' });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    await screen.findByText('Morning Run');
    fireEvent.click(screen.getByRole('button', { name: /Morning Run/i }));

    await waitFor(() => {
      expect(screen.getByText('Running')).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      `/api/activities/detail?id=${encodeURIComponent(SLASH_ACTIVITY_ID)}`,
      expect.objectContaining({ method: 'GET' }),
    );
    expect(screen.getByText('9:39 /mi')).toBeInTheDocument();
    expect(screen.getByText('152 bpm')).toBeInTheDocument();
    expect(screen.getByText('171 bpm')).toBeInTheDocument();
    expect(screen.getByText('28 min')).toBeInTheDocument();
    expect(screen.getByText('4,920')).toBeInTheDocument();
    expect(screen.getByText('328 ft')).toBeInTheDocument();
  });

  it('supports cross-source dedup overrides: Prefer Google Health, Keep both, and Reset to default', async () => {
    const { fetchMock, queryClient } = createFeedHarness({ units: 'imperial' });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    const overlapBtn = await screen.findByRole('button', {
      name: 'Overlap · 1 for Upper Body Strength',
    });
    fireEvent.click(overlapBtn);

    const preferGoogleBtn = await screen.findByRole('button', { name: 'Prefer Google Health' });
    fireEvent.click(preferGoogleBtn);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dedup/overrides',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({
            primaryRecordId: 'w-1',
            secondaryRecordId: SLASH_ACTIVITY_ID,
            action: 'prefer-google-health',
          }),
        }),
      );
    });

    // Keep both transitions badge to "Kept both" with inline switch-back and Reset to default
    fireEvent.click(screen.getByRole('button', { name: 'Keep both' }));
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Kept both for Upper Body Strength' }),
      ).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: 'Prefer Fitbod' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prefer Google Health' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset to default' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dedup/overrides/ovr-1',
        expect.objectContaining({ method: 'DELETE' }),
      );
    });
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Overlap · 1 for Upper Body Strength' }),
      ).toBeInTheDocument();
    });
  });

  it('dispatches prefer-primary (NOT prefer-fitbod) for in-source Fitbod cardio overlaps', async () => {
    const cardioItem: UnifiedFeedItem = {
      id: 'fb-cardio-1',
      kind: 'activity',
      source: 'fitbod',
      name: 'Outdoor Cycling (Primary)',
      startedAt: '2026-12-18T08:00:00.000Z',
      endedAt: '2026-12-18T08:45:00.000Z',
      durationSec: 2700,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: 12000,
      caloriesKcal: 500,
      setsCount: 0,
      dedupGroupId: 'cardio-grp-1',
      isDuplicate: false,
      duplicateCount: 1,
      linkedDuplicates: [
        {
          id: 'fb-cardio-2',
          kind: 'activity',
          source: 'fitbod',
          name: 'Outdoor Cycling (Linked)',
          startedAt: '2026-12-18T08:02:00.000Z',
          endedAt: '2026-12-18T08:44:00.000Z',
          durationSec: 2520,
          totalVolumeKg: null,
          muscleGroups: [],
          distanceM: 11800,
          caloriesKcal: 490,
          setsCount: 0,
          dedupGroupId: 'cardio-grp-1',
          isDuplicate: true,
        },
      ],
      matchReason: 'in-source-cardio',
      activeOverride: null,
      keptBothLinks: [],
      prCount: 0,
    };

    const { fetchMock, queryClient } = createFeedHarness({ items: [cardioItem] });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Overlap · 1 for Outdoor Cycling (Primary)' }),
    );

    expect(screen.queryByRole('button', { name: 'Prefer Fitbod' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Prefer this record' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Prefer linked record' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/dedup/overrides',
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({
            primaryRecordId: 'fb-cardio-2',
            secondaryRecordId: 'fb-cardio-1',
            action: 'prefer-primary',
          }),
        }),
      );
    });
  });

  it('shows inline error alert when a dedup override request fails', async () => {
    const { queryClient } = createFeedHarness({ failOverride: true });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: 'Overlap · 1 for Upper Body Strength' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Prefer Google Health' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/WB2 API request failed/i);
    });
  });

  it('filters by source, toggles hidden duplicates, and resets filtered/empty states', async () => {
    const { queryClient } = createFeedHarness();

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    await screen.findByText('Upper Body Strength');

    // Toggle hidden duplicates
    fireEvent.click(screen.getByRole('button', { name: 'Show hidden duplicates (1)' }));
    await waitFor(() => {
      expect(screen.getByText('Weightlifting Duplicate')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Hide duplicates (1)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('Duplicate')).toBeInTheDocument();

    // Filter to Fitbod only
    const filterGroup = screen.getByRole('group', { name: 'Filter by source' });
    fireEvent.click(within(filterGroup).getByRole('button', { name: 'Fitbod' }));
    await waitFor(() => {
      expect(screen.queryByText('Morning Run')).not.toBeInTheDocument();
      expect(screen.getByText('Upper Body Strength')).toBeInTheDocument();
    });

    // Filtered empty state + reset
    cleanup();
    const fitbodOnlyItem = buildFeedItems()[0]!;
    const emptyFilterHarness = createFeedHarness({ items: [fitbodOnlyItem] });
    render(
      <AppProviders queryClient={emptyFilterHarness.queryClient}>
        <ActivityFeedList variant="full" onOpenSettings={vi.fn()} />
      </AppProviders>,
    );
    await screen.findByText('Upper Body Strength');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Filter by source' })).getByRole('button', {
        name: 'Google Health',
      }),
    );
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Show all sources' })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show all sources' }));
    await waitFor(() => {
      expect(screen.getByText('Upper Body Strength')).toBeInTheDocument();
    });

    // Fully empty state with Connect in Settings button
    cleanup();
    const onOpenSettings = vi.fn();
    const emptyHarness = createFeedHarness({ items: [] });
    render(
      <AppProviders queryClient={emptyHarness.queryClient}>
        <ActivityFeedList variant="compact" onViewAll={vi.fn()} onOpenSettings={onOpenSettings} />
      </AppProviders>,
    );
    const connectBtn = await screen.findByRole('button', { name: 'Connect in Settings' });
    fireEvent.click(connectBtn);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it('switches Workouts & Biometrics tabs, filters PR History, and shows zero synthetic scores', async () => {
    const { fetchMock, queryClient } = createFeedHarness({ units: 'imperial' });

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    await screen.findByText('Upper Body Strength');

    // PR History tab
    fireEvent.click(screen.getByRole('tab', { name: 'PR History' }));
    await waitFor(() => {
      expect(screen.getByRole('cell', { name: 'Barbell Squat' })).toBeInTheDocument();
    });
    expect(screen.getByRole('cell', { name: '220.5 lb' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Exercise'), {
      target: { value: 'Barbell Bench Press' },
    });
    await waitFor(() => {
      expect(screen.queryByRole('cell', { name: 'Barbell Squat' })).not.toBeInTheDocument();
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/personal-records?range=7D&exercise=Barbell%20Bench%20Press',
      expect.anything(),
    );

    // Daily Biometrics tab
    fireEvent.click(screen.getByRole('tab', { name: 'Daily Biometrics' }));
    await waitFor(() => {
      expect(screen.getByRole('cell', { name: '68 ms' })).toBeInTheDocument();
    });
    expect(screen.getByRole('cell', { name: '54 bpm' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '176.4 lb' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: '15.2%' })).toBeInTheDocument();

    expect(screen.queryByText(/readiness score/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/sleep score/i)).not.toBeInTheDocument();
  });

  it('requests limit=5 in compact mode and triggers onViewAll with deduplicated count', async () => {
    const onViewAll = vi.fn();
    const { fetchMock, queryClient } = createFeedHarness();

    render(
      <AppProviders queryClient={queryClient}>
        <ActivityFeedList variant="compact" onViewAll={onViewAll} />
      </AppProviders>,
    );

    const viewAllBtn = await screen.findByRole('button', { name: /View all \(2\)/i });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workouts-activities?range=7D&source=all&limit=5',
      expect.anything(),
    );

    fireEvent.click(viewAllBtn);
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it('keeps PR History select synced when selected exercise is absent in the active range', async () => {
    const queryClient = createTestQueryClient();
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://127.0.0.1:8765');
      if (url.pathname === '/api/settings') {
        return new Response(
          JSON.stringify({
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
            updatedAt: '2026-12-19T12:00:00.000Z',
          }),
          { status: 200 },
        );
      }
      if (url.pathname === '/api/personal-records') {
        const exercise = url.searchParams.get('exercise');
        if (!exercise) {
          return new Response(
            JSON.stringify({
              range: '7D',
              exercise: null,
              totalCount: 1,
              exercises: ['Overhead Press'],
              records: [
                {
                  id: 'pr-ohp',
                  exerciseName: 'Overhead Press',
                  metricType: 'max_weight',
                  value: 60,
                  unit: 'kg',
                  achievedAt: '2026-12-18T12:00:00.000Z',
                  workoutId: null,
                },
              ],
            }),
            { status: 200 },
          );
        }
        // Simulate time-range change where selected exercise no longer appears in exercises list
        return new Response(
          JSON.stringify({
            range: '7D',
            exercise,
            totalCount: 0,
            exercises: ['Barbell Bench Press'],
            records: [],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          includeDuplicates: false,
          items: [],
          counts: { totalRaw: 0, totalDeduplicated: 0, hiddenDuplicates: 0, workouts: 0, activities: 0 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppProviders queryClient={queryClient}>
        <WorkoutsBiometricsView />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'PR History' }));
    await waitFor(() => {
      expect(screen.getByRole('cell', { name: 'Overhead Press' })).toBeInTheDocument();
    });

    const select = screen.getByLabelText('Exercise') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'Overhead Press' } });

    await waitFor(() => {
      expect(screen.getByText('No personal records for Overhead Press in Last 7 Days.')).toBeInTheDocument();
    });
    expect(select.value).toBe('Overhead Press');
    expect(screen.getByRole('option', { name: 'Overhead Press' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show all exercises' }));
    await waitFor(() => {
      expect(select.value).toBe('');
    });
  });

  it('shows Showing N of M in compact mode when truncated by limit=5', async () => {
    const queryClient = createTestQueryClient();
    const baseWorkout = buildFeedItems()[0]!;
    const fiveItems = Array.from({ length: 5 }, (_, idx) => ({
      ...baseWorkout,
      id: `fitbod:w-${idx}`,
      name: `Workout ${idx + 1}`,
    }));
    const fetchMock = vi.fn(async (input: string) => {
      const url = new URL(input, 'http://127.0.0.1:8765');
      if (url.pathname === '/api/settings') {
        return new Response(
          JSON.stringify({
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
            updatedAt: '2026-12-19T12:00:00.000Z',
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          includeDuplicates: false,
          items: fiveItems,
          counts: { totalRaw: 12, totalDeduplicated: 12, hiddenDuplicates: 0, workouts: 5, activities: 0 },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <AppProviders queryClient={queryClient}>
        <ActivityFeedList variant="compact" onViewAll={vi.fn()} />
      </AppProviders>,
    );

    await waitFor(() => {
      expect(screen.getByText('Last 7 Days · Showing 5 of 12')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /View all \(12\)/i })).toBeInTheDocument();
  });
});

