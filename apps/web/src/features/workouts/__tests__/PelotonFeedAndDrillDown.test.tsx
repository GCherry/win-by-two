import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  ActivityDetailResponse,
  PelotonSessionDetail,
  UnifiedFeedResponse,
  WorkoutDetailResponse,
} from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, createTestQueryClient } from '../../../app/providers.js';
import { ActivityFeedList } from '../components/ActivityFeedList.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SAMPLE_PELOTON_DETAIL: PelotonSessionDetail = {
  pelotonWorkoutId: 'peloton:pw-1',
  externalId: 'pw-1',
  discipline: 'cycling',
  displayTitle: '30 min HIIT & Hills · Alex Toussaint',
  classTitle: '30 min HIIT & Hills',
  instructorName: 'Alex Toussaint',
  totalOutputKj: 325.4,
  isTotalWorkPr: true,
  avgOutputWatts: 181,
  avgCadenceRpm: 86,
  avgResistancePct: 47,
  striveScore: 54.6,
  ftpWatts: 245,
  leaderboardRank: 42,
  totalLeaderboardUsers: 1200,
  standalone: false,
  rideId: 'ride-1',
  deviceType: 'home_bike_v1',
  startedAt: '2026-12-18T14:00:00.000Z',
  endedAt: '2026-12-18T14:30:00.000Z',
  durationSec: 1800,
  difficultyRating: 8.4,
  maxOutputWatts: 390,
  maxCadenceRpm: 112,
  maxResistancePct: 65,
  avgHeartRateBpm: 156,
  maxHeartRateBpm: 182,
  distanceM: 16093.44,
  elevationGainM: null,
  avgSpeedMps: 8.94,
  maxSpeedMps: 12.1,
  avgInclinePct: null,
  maxInclinePct: null,
  avgStrokeRateSpm: null,
  maxStrokeRateSpm: null,
  caloriesKcal: 420,
  activeCaloriesKcal: 380,
  hrZonesSec: [60, 300, 600, 660, 180],
  achievements: [{ id: 'ach-1', name: 'Personal Record', slug: 'pr' }],
  performanceSeries: {
    everyNSeconds: 60,
    offsetsSec: [0, 60, 120],
    metrics: {
      outputWatts: [120, 210, 195],
      cadenceRpm: [80, 92, 85],
      heartRateBpm: [130, 162, 170],
    },
  },
};

const SAMPLE_SETTINGS = {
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
};

function renderFeed() {
  const client = createTestQueryClient();
  return render(
    <AppProviders queryClient={client}>
      <ActivityFeedList variant="full" />
    </AppProviders>,
  );
}

describe('Peloton Feed Chip, Badges & Drill-Downs', () => {
  it('hides the Peloton filter chip when hasPelotonData is false', async () => {
    const emptyFeed: UnifiedFeedResponse = {
      includeDuplicates: false,
      hasPelotonData: false,
      items: [],
      counts: { totalRaw: 0, totalDeduplicated: 0, hiddenDuplicates: 0, workouts: 0, activities: 0 },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('/api/settings')) {
          return new Response(JSON.stringify(SAMPLE_SETTINGS), { status: 200 });
        }
        return new Response(JSON.stringify(emptyFeed), { status: 200 });
      }),
    );

    renderFeed();
    await screen.findByRole('button', { name: 'Google Health' });
    expect(screen.queryByRole('button', { name: 'Peloton' })).toBeNull();
  });

  it('shows Peloton chip/pills, filters by peloton, and renders PelotonSessionSection in Activity & Workout drill-downs', async () => {
    const requestedUrls: string[] = [];
    const feed: UnifiedFeedResponse = {
      includeDuplicates: false,
      hasPelotonData: true,
      items: [
        {
          id: 'google-health:gh-1',
          kind: 'activity',
          source: 'google-health',
          name: '30 min HIIT & Hills · Alex Toussaint',
          startedAt: '2026-12-18T14:00:00.000Z',
          endedAt: '2026-12-18T14:30:00.000Z',
          durationSec: 1800,
          totalVolumeKg: null,
          muscleGroups: [],
          distanceM: 16093.44,
          caloriesKcal: 420,
          setsCount: 0,
          dedupGroupId: null,
          isDuplicate: false,
          duplicateCount: 0,
          linkedDuplicates: [],
          matchReason: null,
          activeOverride: null,
          peloton: {
            pelotonWorkoutId: 'peloton:pw-1',
            externalId: 'pw-1',
            discipline: 'cycling',
            displayTitle: '30 min HIIT & Hills · Alex Toussaint',
            classTitle: '30 min HIIT & Hills',
            instructorName: 'Alex Toussaint',
            totalOutputKj: 325.4,
            isTotalWorkPr: true,
            avgOutputWatts: 181,
            avgCadenceRpm: 86,
            avgResistancePct: 47,
            striveScore: 54.6,
            ftpWatts: 245,
            leaderboardRank: 42,
            totalLeaderboardUsers: 1200,
            standalone: false,
          },
        },
        {
          id: 'fitbod:fb-1',
          kind: 'workout',
          source: 'fitbod',
          name: 'Upper Body Workout',
          startedAt: '2026-12-19T10:00:00.000Z',
          endedAt: '2026-12-19T10:30:00.000Z',
          durationSec: 1800,
          totalVolumeKg: 3500,
          muscleGroups: ['Chest'],
          distanceM: null,
          caloriesKcal: null,
          setsCount: 4,
          dedupGroupId: null,
          isDuplicate: false,
          duplicateCount: 0,
          linkedDuplicates: [],
          matchReason: null,
          activeOverride: null,
          peloton: {
            pelotonWorkoutId: 'peloton:pw-2',
            externalId: 'pw-2',
            discipline: 'strength',
            displayTitle: '30 min Chest & Back · Adrian Williams',
            classTitle: '30 min Chest & Back',
            instructorName: 'Adrian Williams',
            totalOutputKj: null,
            isTotalWorkPr: false,
            avgOutputWatts: null,
            avgCadenceRpm: null,
            avgResistancePct: null,
            striveScore: 28,
            ftpWatts: null,
            leaderboardRank: null,
            totalLeaderboardUsers: null,
            standalone: false,
          },
        },
        {
          id: 'peloton:pw-solo',
          kind: 'activity',
          source: 'peloton',
          name: '20 min Climb Ride · Olivia Amato',
          startedAt: '2026-12-17T08:00:00.000Z',
          endedAt: '2026-12-17T08:20:00.000Z',
          durationSec: 1200,
          totalVolumeKg: null,
          muscleGroups: [],
          distanceM: 9600,
          caloriesKcal: 260,
          setsCount: 0,
          dedupGroupId: null,
          isDuplicate: false,
          duplicateCount: 0,
          linkedDuplicates: [],
          matchReason: null,
          activeOverride: null,
          peloton: {
            pelotonWorkoutId: 'peloton:pw-solo',
            externalId: 'pw-solo',
            discipline: 'cycling',
            displayTitle: '20 min Climb Ride · Olivia Amato',
            classTitle: '20 min Climb Ride',
            instructorName: 'Olivia Amato',
            totalOutputKj: 190,
            isTotalWorkPr: false,
            avgOutputWatts: 158,
            avgCadenceRpm: 80,
            avgResistancePct: 50,
            striveScore: 29,
            ftpWatts: null,
            leaderboardRank: null,
            totalLeaderboardUsers: null,
            standalone: true,
          },
        },
      ],
      counts: { totalRaw: 3, totalDeduplicated: 3, hiddenDuplicates: 0, workouts: 1, activities: 2 },
    };

    const activityDetail: ActivityDetailResponse = {
      activity: feed.items[0]!,
      metrics: {
        exerciseType: 'Cycling',
        avgHeartRateBpm: 156,
        maxHeartRateBpm: 182,
        activeZoneMinutes: 25,
        steps: null,
        elevationGainM: null,
      },
      peloton: SAMPLE_PELOTON_DETAIL,
    };
    const workoutDetail: WorkoutDetailResponse = {
      workout: feed.items[1]!,
      exerciseCount: 0,
      setsCount: 0,
      exercises: [],
      prs: [],
      peloton: { ...SAMPLE_PELOTON_DETAIL, discipline: 'strength', pelotonWorkoutId: 'peloton:pw-2' },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        requestedUrls.push(input);
        if (input.startsWith('/api/settings')) {
          return new Response(JSON.stringify(SAMPLE_SETTINGS), { status: 200 });
        }
        if (input.startsWith('/api/activities/detail')) {
          return new Response(JSON.stringify(activityDetail), { status: 200 });
        }
        if (input.startsWith('/api/workouts/detail')) {
          return new Response(JSON.stringify(workoutDetail), { status: 200 });
        }
        return new Response(JSON.stringify(feed), { status: 200 });
      }),
    );

    renderFeed();

    await screen.findByText('30 min HIIT & Hills · Alex Toussaint');
    expect(screen.getAllByText('+ Peloton')).toHaveLength(2);
    expect(screen.getByText('Output PR')).toBeTruthy();
    expect(screen.getByText('Activity · Peloton')).toBeTruthy();
    expect(screen.getByText('30 min Chest & Back · Adrian Williams')).toBeTruthy();
    expect(screen.getByText(/325 kJ/)).toBeTruthy();

    // Expand enriched Activity drill-down
    fireEvent.click(screen.getByText('30 min HIIT & Hills · Alex Toussaint'));
    await waitFor(() => {
      expect(screen.getByTestId('peloton-session-section')).toBeTruthy();
      expect(screen.getByTestId('peloton-performance-chart')).toBeTruthy();
    });
    expect(screen.getByText('Heart Rate Zones')).toBeTruthy();
    expect(screen.getByText('Personal Record')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Cadence' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Cadence' }));
    expect(screen.getByText('Cadence (rpm) samples')).toBeTruthy();

    // Expand enriched Workout drill-down (prefer-fitbod scenario)
    fireEvent.click(screen.getByText('Upper Body Workout'));
    await waitFor(() => {
      expect(screen.getAllByTestId('peloton-session-section')).toHaveLength(2);
    });

    // Clicking Peloton chip sends source=peloton query
    fireEvent.click(screen.getByRole('button', { name: 'Peloton' }));
    await waitFor(() => {
      expect(requestedUrls.some((u) => u.includes('source=peloton'))).toBe(true);
    });
  });

  it('shows secondary Peloton class title on enriched bodyweight Workouts with 0 volume and >0 sets', async () => {
    const feed: UnifiedFeedResponse = {
      includeDuplicates: false,
      hasPelotonData: true,
      items: [
        {
          id: 'fitbod:bw-1',
          kind: 'workout',
          source: 'fitbod',
          name: 'Core Bodyweight',
          startedAt: '2026-12-19T12:00:00.000Z',
          endedAt: '2026-12-19T12:20:00.000Z',
          durationSec: 1200,
          totalVolumeKg: 0,
          muscleGroups: ['Abs'],
          distanceM: null,
          caloriesKcal: 120,
          setsCount: 3,
          dedupGroupId: null,
          isDuplicate: false,
          duplicateCount: 0,
          linkedDuplicates: [],
          matchReason: null,
          activeOverride: null,
          peloton: {
            pelotonWorkoutId: 'peloton:pw-bw',
            externalId: 'pw-bw',
            discipline: 'strength',
            displayTitle: '20 min Core · Emma Lovewell',
            classTitle: '20 min Core',
            instructorName: 'Emma Lovewell',
            totalOutputKj: null,
            isTotalWorkPr: false,
            avgOutputWatts: null,
            avgCadenceRpm: null,
            avgResistancePct: null,
            striveScore: 18,
            ftpWatts: null,
            leaderboardRank: null,
            totalLeaderboardUsers: null,
            standalone: false,
          },
        },
      ],
      counts: { totalRaw: 1, totalDeduplicated: 1, hiddenDuplicates: 0, workouts: 1, activities: 0 },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        if (input.startsWith('/api/settings')) {
          return new Response(JSON.stringify(SAMPLE_SETTINGS), { status: 200 });
        }
        return new Response(JSON.stringify(feed), { status: 200 });
      }),
    );

    renderFeed();
    await screen.findByText('Core Bodyweight');
    expect(screen.getByText('20 min Core · Emma Lovewell')).toBeTruthy();
  });
});
