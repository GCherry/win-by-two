import { expect, test } from '@playwright/test';

const PELOTON_DETAIL = {
  pelotonWorkoutId: 'peloton:pw-e2e-1',
  externalId: 'pw-e2e-1',
  discipline: 'cycling',
  displayTitle: '30 min Power Zone Ride · Matt Wilpers',
  classTitle: '30 min Power Zone Ride',
  instructorName: 'Matt Wilpers',
  totalOutputKj: 342.8,
  isTotalWorkPr: true,
  avgOutputWatts: 190,
  avgCadenceRpm: 88,
  avgResistancePct: 48,
  striveScore: 51.4,
  ftpWatts: 250,
  leaderboardRank: 15,
  totalLeaderboardUsers: 980,
  standalone: false,
  rideId: 'ride-e2e',
  deviceType: 'home_bike_v1',
  startedAt: '2026-12-18T14:00:00.000Z',
  endedAt: '2026-12-18T14:30:00.000Z',
  durationSec: 1800,
  difficultyRating: 7.9,
  maxOutputWatts: 360,
  maxCadenceRpm: 110,
  maxResistancePct: 62,
  avgHeartRateBpm: 152,
  maxHeartRateBpm: 176,
  distanceM: 16200,
  elevationGainM: null,
  avgSpeedMps: 9.0,
  maxSpeedMps: 11.8,
  avgInclinePct: null,
  maxInclinePct: null,
  avgStrokeRateSpm: null,
  maxStrokeRateSpm: null,
  caloriesKcal: 430,
  activeCaloriesKcal: 390,
  hrZonesSec: [120, 360, 720, 480, 120],
  achievements: [{ id: 'ach-e2e', name: 'Output PR', slug: 'total_work_pr' }],
  performanceSeries: {
    everyNSeconds: 60,
    offsetsSec: [0, 60, 120, 180],
    metrics: {
      outputWatts: [140, 185, 220, 200],
      cadenceRpm: [82, 88, 95, 86],
      heartRateBpm: [128, 148, 165, 162],
    },
  },
};

test.describe('Peloton Enrichment Sidecar E2E', () => {
  test('connects Peloton in Settings and renders enriched feed chip, drill-down, and performance chart', async ({
    page,
  }) => {
    let connected = false;

    await page.route('**/api/peloton/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          source: 'peloton',
          label: 'Peloton',
          state: connected ? 'connected' : 'disconnected',
          lastSyncedAt: connected ? '2026-12-19T11:50:00.000Z' : null,
          lastAttemptAt: connected ? '2026-12-19T11:50:00.000Z' : null,
          expiresAt: connected ? '2026-12-25T11:50:00.000Z' : null,
          hasRefreshToken: connected,
          expiringSoon: false,
          cachedWorkoutsCount: connected ? 1 : 0,
          errorCode: null,
          detail: connected ? 'Connected' : 'Not connected yet',
        }),
      });
    });

    await page.route('**/auth/peloton/connect', async (route) => {
      connected = true;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: {
            source: 'peloton',
            label: 'Peloton',
            state: 'connected',
            lastSyncedAt: '2026-12-19T11:50:00.000Z',
            lastAttemptAt: '2026-12-19T11:50:00.000Z',
            expiresAt: '2026-12-25T11:50:00.000Z',
            hasRefreshToken: true,
            expiringSoon: false,
            cachedWorkoutsCount: 1,
            errorCode: null,
            detail: 'Connected',
          },
        }),
      });
    });

    await page.route('**/api/workouts-activities*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          includeDuplicates: false,
          hasPelotonData: true,
          items: [
            {
              id: 'google-health:e2e-1',
              kind: 'activity',
              source: 'google-health',
              name: PELOTON_DETAIL.displayTitle,
              startedAt: PELOTON_DETAIL.startedAt,
              endedAt: PELOTON_DETAIL.endedAt,
              durationSec: 1800,
              totalVolumeKg: null,
              muscleGroups: [],
              distanceM: 16200,
              caloriesKcal: 430,
              setsCount: 0,
              dedupGroupId: null,
              isDuplicate: false,
              duplicateCount: 0,
              linkedDuplicates: [],
              matchReason: null,
              activeOverride: null,
              peloton: {
                pelotonWorkoutId: PELOTON_DETAIL.pelotonWorkoutId,
                externalId: PELOTON_DETAIL.externalId,
                discipline: 'cycling',
                displayTitle: PELOTON_DETAIL.displayTitle,
                classTitle: PELOTON_DETAIL.classTitle,
                instructorName: PELOTON_DETAIL.instructorName,
                totalOutputKj: 342.8,
                isTotalWorkPr: true,
                avgOutputWatts: 190,
                avgCadenceRpm: 88,
                avgResistancePct: 48,
                striveScore: 51.4,
                ftpWatts: 250,
                leaderboardRank: 15,
                totalLeaderboardUsers: 980,
                standalone: false,
              },
            },
          ],
          counts: { totalRaw: 1, totalDeduplicated: 1, hiddenDuplicates: 0, workouts: 0, activities: 1 },
        }),
      });
    });

    await page.route('**/api/activities/detail*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          activity: {
            id: 'google-health:e2e-1',
            kind: 'activity',
            source: 'google-health',
            name: PELOTON_DETAIL.displayTitle,
            startedAt: PELOTON_DETAIL.startedAt,
            endedAt: PELOTON_DETAIL.endedAt,
            durationSec: 1800,
            totalVolumeKg: null,
            muscleGroups: [],
            distanceM: 16200,
            caloriesKcal: 430,
            setsCount: 0,
            dedupGroupId: null,
            isDuplicate: false,
            duplicateCount: 0,
            linkedDuplicates: [],
            matchReason: null,
            activeOverride: null,
          },
          metrics: {
            exerciseType: 'Cycling',
            avgHeartRateBpm: 152,
            maxHeartRateBpm: 176,
            activeZoneMinutes: null,
            steps: null,
            elevationGainM: null,
          },
          peloton: PELOTON_DETAIL,
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();
    const card = page.getByTestId('peloton-connection-card');
    await expect(card).toBeVisible();
    await card.getByPlaceholder('you@example.com').fill('rider@example.com');
    await card.getByPlaceholder('Sent once, never saved').fill('OneTimePass!1');
    await card.getByRole('button', { name: 'Connect Peloton' }).click();
    await expect(card.getByText('Connected', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Workouts & Biometrics' }).click();
    await expect(page.getByRole('button', { name: 'Peloton', exact: true })).toBeVisible();
    await expect(page.getByText('+ Peloton')).toBeVisible();
    await expect(page.getByText('Output PR')).toBeVisible();

    await page.getByText(PELOTON_DETAIL.displayTitle).click();
    await expect(page.getByTestId('peloton-session-section')).toBeVisible();
    await expect(page.getByTestId('peloton-performance-chart')).toBeVisible();
    await expect(page.getByText('Heart Rate Zones')).toBeVisible();
  });
});
