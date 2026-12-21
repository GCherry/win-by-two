import { expect, test } from '@playwright/test';
import path from 'node:path';

const screenshotDir = process.env.WB2_SCREENSHOT_DIR;

test.describe('WB2 App Shell & Cockpit Dashboard Happy Path', () => {
  test('loads default Mint Gold Black (Dark) shell with live API Online badge and empty-cache state', async ({
    page,
  }) => {
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText('API Online')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'mint-gold-black');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByRole('button', { name: '7D' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'US Imperial' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const syncStatus = page.getByLabel('Data source sync status');
    await expect(syncStatus.getByText('Fitbod MCP', { exact: true })).toBeVisible();
    await expect(syncStatus.getByText('Google Health', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sync Now' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Training & Recovery Overview' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Training Attendance' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Muscle Load Analysis' })).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_mint_gold_dark.png'),
        fullPage: false,
        animations: 'disabled',
      });
    }
  });

  test('switches palette, Dark/Light mode, time range, and units live', async ({ page }) => {
    await page.goto('/');

    await page.getByRole('button', { name: 'Gold · Black · White' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'gold-black-white');

    await page.getByRole('button', { name: 'Light mode' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByRole('button', { name: '30D' }).click();
    await expect(page.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Metric', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Metric', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText('Last 30 Days · Metric')).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_gold_black_light.png'),
        fullPage: false,
        animations: 'disabled',
      });
    }
  });

  test('renders populated Cockpit widgets, Recharts dual-wave SVG, and Imperial/Metric conversion', async ({
    page,
  }) => {
    await page.route('**/api/dashboard*', async (route) => {
      const url = new URL(route.request().url());
      const range = url.searchParams.get('range') ?? '7D';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          range,
          windowStartDate: '2026-12-13',
          windowEndDate: '2026-12-19',
          windowDays: range === '30D' ? 30 : 7,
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
            workoutsTargetPeriod: range === '30D' ? 17 : 4,
            workoutsWeeklyAvg: 3,
            strengthScore: 78.5,
            strengthScoreDelta: 3,
            strengthScoreCapturedAt: '2026-12-19T11:00:00.000Z',
            avgDailySteps: 9800,
            stepsTargetDaily: 10000,
            totalAzm: 180,
            azmTargetWeekly: 150,
            azmTargetPeriod: range === '30D' ? 643 : 150,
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
              targetWeightKg: 78,
              targetBodyFatPct: 14,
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
            neglected: {
              muscleGroup: 'Legs',
              volumeKg: 2000,
              setsCount: 6,
              percentage: 40,
              neglected: true,
            },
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
        }),
      });
    });

    await page.goto('/');
    // Reset to 7D, US Imperial & Mint Gold Black Dark in case prior test persisted to SQLite
    await page.getByRole('button', { name: '7D' }).click();
    await page.getByRole('button', { name: 'US Imperial' }).click();
    await page.getByRole('button', { name: 'Mint · Gold · Black' }).click();
    await page.getByRole('button', { name: 'Dark mode' }).click();

    await expect(page.getByTestId('overview-total-volume')).toHaveText('22,046 lb');
    await expect(page.getByTestId('dual-wave-chart').locator('svg').first()).toBeVisible();
    await expect(page.getByText('Barbell Bench Press')).toBeVisible();
    await expect(page.getByText('Legs Under-Hit')).toBeVisible();

    if (screenshotDir) {
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_cockpit_mint_gold_dark.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }

    await page.getByRole('button', { name: 'Metric', exact: true }).click();
    await expect(page.getByTestId('overview-total-volume')).toHaveText('10,000 kg');

    if (screenshotDir) {
      await page.getByRole('button', { name: 'Gold · Black · White' }).click();
      await page.getByRole('button', { name: 'Light mode' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'gold-black-white');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.screenshot({
        path: path.join(screenshotDir, 'wb2_cockpit_gold_black_light.png'),
        fullPage: true,
        animations: 'disabled',
      });
    }
  });

  test('navigates across all 5 Icon Rail destinations', async ({ page }) => {
    await page.goto('/');

    const destinations = [
      'Workouts & Biometrics',
      'Ask WB2',
      'Export Excel',
      'Settings',
      'Dashboard',
    ];

    for (const label of destinations) {
      await page.getByRole('button', { name: label }).click();
      await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
      if (label === 'Settings') {
        await expect(page.getByTestId('source-card-fitbod')).toBeVisible();
        await expect(page.getByTestId('source-card-google-health')).toBeVisible();
      }
    }
  });
});
