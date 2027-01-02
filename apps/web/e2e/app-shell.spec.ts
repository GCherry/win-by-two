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
    const displayTrigger = page.getByRole('button', { name: /Display/i });
    await expect(displayTrigger).toBeVisible();
    await expect(displayTrigger).toContainText('US');
    const syncStatus = page.getByLabel('Data source sync status');
    await expect(syncStatus.getByText('Fitbod', { exact: true })).toBeVisible();
    await expect(syncStatus.getByText('Health', { exact: true })).toBeVisible();
    await expect(syncStatus.getByText('Peloton', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sync', exact: true })).toBeVisible();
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

    const displayTrigger = page.getByRole('button', { name: /Display/i });
    await displayTrigger.click();
    await page.getByRole('button', { name: 'Gold' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'gold-black-white');

    await page.getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByRole('button', { name: 'Metric (SI)', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Metric (SI)', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: '30D' }).click();
    await expect(page.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');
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
    const displayTrigger = page.getByRole('button', { name: /Display/i });
    await displayTrigger.click();
    await page.getByRole('button', { name: 'US Imperial' }).click();
    await page.getByRole('button', { name: 'Mint' }).click();
    await page.getByRole('button', { name: 'Dark' }).click();
    await page.keyboard.press('Escape');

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

    await displayTrigger.click();
    await page.getByRole('button', { name: 'Metric (SI)', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('overview-total-volume')).toHaveText('10,000 kg');

    if (screenshotDir) {
      await displayTrigger.click();
      await page.getByRole('button', { name: 'Gold' }).click();
      await page.getByRole('button', { name: 'Light' }).click();
      await page.keyboard.press('Escape');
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

    const viewDestinations = [
      'Workouts & Biometrics',
      'Ask WB2',
      'Settings',
      'Dashboard',
    ];

    for (const label of viewDestinations) {
      await page.getByRole('button', { name: label }).click();
      await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
      if (label === 'Settings') {
        await expect(page.getByTestId('source-card-fitbod')).toBeVisible();
        await expect(page.getByTestId('source-card-google-health')).toBeVisible();
        await expect(page.getByTestId('export-card-google-drive')).toBeVisible();
      }
    }

    // Export Excel opens the overlay modal without leaving Dashboard
    await page.getByRole('button', { name: 'Export Excel' }).click();
    const modal = page.getByTestId('export-modal');
    await expect(modal).toBeVisible();
    await expect(modal.getByRole('heading', { level: 1, name: 'Export Workbook' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  });

  test('opens Export modal from Top Bar and downloads .xlsx offline even when Drive is disconnected', async ({
    page,
  }) => {
    await page.route('**/api/export/google-drive/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          source: 'google-drive',
          label: 'Google Drive',
          state: 'disconnected',
          oauthConfigured: true,
          refreshTokenExpiresAt: null,
          expiringSoon: false,
          detail: 'Not connected yet',
        }),
      });
    });

    await page.route('**/api/export/xlsx', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers: {
          'Content-Disposition': 'attachment; filename="wb2-shareable-report-7d-2026-12-25.xlsx"',
        },
        body: Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const modal = page.getByTestId('export-modal');
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: 'Shareable Report (3 tabs)' }).click();
    await expect(modal.getByRole('button', { name: 'Export to Google Sheets' })).toBeDisabled();

    const downloadPromise = page.waitForEvent('download');
    await modal.getByRole('button', { name: 'Download .xlsx' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('wb2-shareable-report-7d-2026-12-25.xlsx');
    await expect(modal.getByText('Downloaded wb2-shareable-report-7d-2026-12-25.xlsx')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
  });

  test('renders embedded Dashboard feed, lazy Workout drill-down, dedup drawer, and Workouts & Biometrics tabs', async ({
    page,
  }) => {
    const workoutItem = {
      id: 'w-1',
      kind: 'workout',
      source: 'fitbod',
      name: 'Push Day',
      startedAt: '2026-12-18T14:00:00.000Z',
      endedAt: '2026-12-18T14:55:00.000Z',
      durationSec: 3300,
      totalVolumeKg: 10000,
      muscleGroups: ['Chest', 'Triceps'],
      distanceM: null,
      caloriesKcal: 420,
      setsCount: 12,
      dedupGroupId: 'grp-1',
      isDuplicate: false,
      duplicateCount: 1,
      linkedDuplicates: [
        {
          id: 'gh/act/1',
          kind: 'activity',
          source: 'google-health',
          name: 'Strength Training',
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
    };

    await page.route('**/api/workouts-activities*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          includeDuplicates: false,
          items: [workoutItem],
          counts: {
            totalRaw: 2,
            totalDeduplicated: 1,
            hiddenDuplicates: 1,
            workouts: 1,
            activities: 0,
          },
        }),
      });
    });

    await page.route('**/api/workouts/detail*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          workout: workoutItem,
          exerciseCount: 1,
          setsCount: 1,
          exercises: [
            {
              exerciseName: 'Barbell Bench Press',
              muscleGroup: 'Chest',
              setsCount: 1,
              totalVolumeKg: 500,
              sets: [
                {
                  id: 's-1',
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
              ],
              prs: [
                {
                  id: 'pr-1',
                  exerciseName: 'Barbell Bench Press',
                  muscleGroup: 'Chest',
                  metricType: 'max_weight',
                  value: 100,
                  unit: 'kg',
                  achievedAt: '2026-12-18T14:30:00.000Z',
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
              achievedAt: '2026-12-18T14:30:00.000Z',
              workoutId: 'w-1',
            },
          ],
        }),
      });
    });

    await page.route('**/api/personal-records*', async (route) => {
      const url = new URL(route.request().url());
      const muscleGroup = url.searchParams.get('muscleGroup');
      const exercise = url.searchParams.get('exercise');
      const q = url.searchParams.get('q');

      const allRecords = [
        {
          id: 'pr-1',
          exerciseName: 'Barbell Bench Press',
          muscleGroup: 'Chest',
          metricType: 'max_weight',
          value: 100,
          unit: 'kg',
          achievedAt: '2026-12-18T14:30:00.000Z',
          workoutId: 'w-1',
        },
        {
          id: 'pr-2',
          exerciseName: 'Dumbbell Bicep Curl',
          muscleGroup: 'Biceps',
          metricType: 'max_weight',
          value: 20,
          unit: 'kg',
          achievedAt: '2026-12-17T14:30:00.000Z',
          workoutId: 'w-2',
        },
        {
          id: 'pr-3',
          exerciseName: 'Dumbbell Hammer Pause Curl',
          muscleGroup: 'Biceps',
          metricType: 'max_weight',
          value: 18,
          unit: 'kg',
          achievedAt: '2026-12-16T14:30:00.000Z',
          workoutId: 'w-3',
        },
      ];

      let records = allRecords;
      if (muscleGroup) {
        records = records.filter((r) => r.muscleGroup.toLowerCase() === muscleGroup.toLowerCase());
      }
      if (exercise) {
        records = records.filter((r) => r.exerciseName.toLowerCase() === exercise.toLowerCase());
      }
      if (q) {
        const lowerQ = q.trim().toLowerCase();
        records = records.filter(
          (r) =>
            r.exerciseName.toLowerCase().includes(lowerQ) ||
            r.muscleGroup.toLowerCase().includes(lowerQ),
        );
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          range: '7D',
          exercise,
          muscleGroup,
          q,
          totalCount: records.length,
          exercises: ['Barbell Bench Press', 'Dumbbell Bicep Curl', 'Dumbbell Hammer Pause Curl'],
          muscleGroups: [
            { muscleGroup: 'Biceps', prCount: 2, exerciseCount: 2 },
            { muscleGroup: 'Chest', prCount: 1, exerciseCount: 1 },
          ],
          exerciseDirectory: [
            { exerciseName: 'Barbell Bench Press', muscleGroup: 'Chest', prCount: 1 },
            { exerciseName: 'Dumbbell Bicep Curl', muscleGroup: 'Biceps', prCount: 1 },
            { exerciseName: 'Dumbbell Hammer Pause Curl', muscleGroup: 'Biceps', prCount: 1 },
          ],
          records,
        }),
      });
    });

    await page.route('**/api/biometrics*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          range: '7D',
          windowStartDate: '2026-12-13',
          windowEndDate: '2026-12-19',
          days: [
            {
              date: '2026-12-18',
              sleepDurationSec: 27600,
              sleepEfficiencyPct: 91,
              sleepDeepSec: 5100,
              sleepLightSec: 14100,
              sleepRemSec: 6900,
              sleepAwakeSec: 1500,
              hrvMs: 68,
              restingHeartRateBpm: 54,
              steps: 10500,
              activeZoneMinutes: 45,
              caloriesKcal: 2650,
              weightKg: 80,
              bodyFatPct: 15.2,
            },
          ],
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Display/i }).click();
    await page.getByRole('button', { name: 'US Imperial' }).click();
    await page.keyboard.press('Escape');

    await expect(page.getByRole('heading', { name: 'Recent Workouts & Activities' })).toBeVisible();
    await expect(page.getByText('Push Day')).toBeVisible();
    await expect(page.getByText('Workout · Fitbod')).toBeVisible();

    // Expand Workout drill-down
    await page.getByRole('button', { name: /^Workout · Fitbod.*Push Day/i }).click();
    await expect(page.getByText('Barbell Bench Press')).toBeVisible();
    await expect(page.getByText('5 × 220.5 lb')).toBeVisible();

    // Open dedup controls
    await page.getByRole('button', { name: 'Overlap · 1 for Push Day' }).click();
    await expect(page.getByRole('button', { name: 'Prefer Google Health' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Keep both' })).toBeVisible();

    // Navigate via View all (1)
    await page.getByRole('button', { name: /View all \(1\)/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Workouts & Biometrics' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show hidden duplicates (1)' })).toBeVisible();

    // Switch to PR History tab (Option C Body-Part Summary Strip + Live LIKE Combobox)
    await page.getByRole('tab', { name: 'PR History' }).click();
    await expect(page.getByRole('cell', { name: /Barbell Bench Press/i })).toBeVisible();
    await expect(page.getByRole('cell', { name: '220.5 lb' })).toBeVisible();

    const bodyPartStrip = page.getByRole('group', { name: 'Filter PRs by body part' });
    await expect(bodyPartStrip.getByRole('button', { name: /Biceps/i })).toBeVisible();
    await bodyPartStrip.getByRole('button', { name: /Chest/i }).click();
    await expect(page.getByTestId('pr-active-filters')).toContainText('Chest');
    await expect(page.getByRole('cell', { name: /Dumbbell Bicep Curl/i })).toHaveCount(0);
    await page.getByRole('button', { name: 'Reset filters' }).click();

    const combobox = page.getByRole('combobox', { name: /search exercise or body part/i });
    await combobox.fill('bicep');
    const listbox = page.getByRole('listbox');
    await expect(listbox).toBeVisible();
    await expect(listbox).toContainText('Filter by Body Part');
    await expect(listbox).toContainText('Matching Exercises');
    await expect(page.getByRole('cell', { name: /Dumbbell Bicep Curl/i })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Dumbbell Hammer Pause Curl/i })).toBeVisible();
    await expect(page.getByRole('cell', { name: /Barbell Bench Press/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Reset filters' }).click();

    // Switch to Daily Biometrics tab
    await page.getByRole('tab', { name: 'Daily Biometrics' }).click();
    await expect(page.getByRole('cell', { name: '68 ms' })).toBeVisible();
    await expect(page.getByRole('cell', { name: '176.4 lb' })).toBeVisible();
    await expect(page.getByText(/readiness score/i)).toHaveCount(0);
    await expect(page.getByText(/sleep score/i)).toHaveCount(0);
  });

  test('renders Settings AI Provider panel and streams Ask WB2 reply with collapsible Data used provenance', async ({
    page,
  }) => {
    const savedMsg = {
      id: 'e2e-a1',
      conversationId: 'e2e-c1',
      role: 'assistant',
      content: 'Your bench press peaked at 220.5 lb this week.',
      metadata: {
        queries: ['exercise-progress'],
        windowRange: '7D',
        partialSource: false,
        provider: 'ollama',
        model: 'qwen2.5:7b',
        mode: 'tool-calling',
        sources: {
          fitbod: { state: 'connected', lastSyncedAt: '2026-12-22T11:50:00.000Z', freshnessLabel: '10m ago' },
        },
      },
      createdAt: '2026-12-22T12:00:00.000Z',
    };

    const userMsg = {
      id: 'e2e-u1',
      conversationId: 'e2e-c1',
      role: 'user',
      content: 'How is my bench press progressing?',
      metadata: null,
      createdAt: '2026-12-22T11:59:30.000Z',
    };

    const convStore: {
      id: string;
      title: string;
      createdAt: string;
      updatedAt: string;
      messages: Array<Record<string, unknown>>;
    } = {
      id: 'e2e-c1',
      title: 'Bench Check',
      createdAt: '2026-12-22T11:59:00.000Z',
      updatedAt: '2026-12-22T12:00:00.000Z',
      messages: [],
    };

    await page.route('**/api/llm/settings', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          activeProvider: 'ollama',
          activeModel: 'qwen2.5:7b',
          ready: true,
          notReadyReason: null,
          allowLanHttp: false,
          ollama: { baseUrl: 'http://localhost:11434', model: 'qwen2.5:7b' },
          gemini: { model: 'gemini-2.5-flash', key: { provider: 'gemini', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
          anthropic: { model: 'claude-sonnet-4-20250514', key: { provider: 'anthropic', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
          openai: { model: 'gpt-4o-mini', key: { provider: 'openai', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
          openaiCompatible: { baseUrl: '', model: '', key: { provider: 'openai-compatible', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
          updatedAt: '2026-12-22T12:00:00.000Z',
        }),
      });
    });

    await page.route('**/api/llm/ollama/models*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          baseUrl: 'http://localhost:11434',
          reachable: true,
          models: [{ name: 'qwen2.5:7b', parameterSize: '7B' }],
          error: null,
        }),
      });
    });

    await page.route('**/api/conversations', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          conversations: convStore.messages.length
            ? [
                {
                  id: convStore.id,
                  title: convStore.title,
                  createdAt: convStore.createdAt,
                  updatedAt: convStore.updatedAt,
                  messageCount: convStore.messages.length,
                  lastMessagePreview: savedMsg.content,
                },
              ]
            : [],
        }),
      });
    });

    await page.route('**/api/conversations/e2e-c1', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(convStore),
      });
    });

    let streamCalled = false;
    await page.route('**/api/ask/stream', async (route) => {
      streamCalled = true;
      convStore.messages = [userMsg, savedMsg];
      const sse = [
        `data: ${JSON.stringify({ type: 'start', conversationId: 'e2e-c1', userMessageId: 'e2e-u1', provider: 'ollama', model: 'qwen2.5:7b', partialSource: false, warnings: [] })}\n\n`,
        `data: ${JSON.stringify({ type: 'delta', text: 'Your bench press peaked at 220.5 lb this week.' })}\n\n`,
        `data: ${JSON.stringify({ type: 'done', conversationId: 'e2e-c1', message: savedMsg })}\n\n`,
      ].join('');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sse,
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('llm-provider-panel')).toBeVisible();
    await expect(page.getByText('Active: ollama (qwen2.5:7b)')).toBeVisible();

    await page.getByRole('button', { name: 'Ask WB2' }).click();
    const input = page.getByLabel('Ask WB2 a fitness question');
    await input.fill('How is my bench press progressing?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect.poll(() => streamCalled).toBe(true);
    await expect(page.getByText('Your bench press peaked at 220.5 lb this week.')).toBeVisible();
    await expect(page.getByTestId('provenance-disclosure').first()).toBeVisible();
    await page.getByTestId('provenance-disclosure').first().locator('summary').click();
    await expect(page.getByTestId('provenance-disclosure').first()).toContainText('exercise-progress');
  });

  test('manages Database Backups in Settings: creates snapshot, copies restore command, and deletes via inline confirmation', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Settings' }).click();

    const panel = page.getByTestId('database-backups-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Database Backups' })).toBeVisible();

    await panel.getByRole('button', { name: 'Backup Now' }).click();
    const row = panel.getByTestId('backup-snapshot-row').first();
    await expect(row).toBeVisible();
    const filename = (await row.locator('span.font-mono').innerText()).trim();
    expect(filename).toMatch(/^wb2-backup-.*\.sqlite$/);

    await row.getByRole('button', { name: `Copy restore command for ${filename}` }).click();
    await expect(panel.getByRole('status')).toContainText(filename);

    await row.getByRole('button', { name: `Delete snapshot ${filename}` }).click();
    await row.getByRole('button', { name: `Cancel delete ${filename}` }).click();
    await expect(
      panel.getByTestId('backup-snapshot-row').getByText(filename, { exact: true }),
    ).toBeVisible();

    await row.getByRole('button', { name: `Delete snapshot ${filename}` }).click();
    await row.getByRole('button', { name: `Confirm delete ${filename}` }).click();
    await expect(
      panel.getByTestId('backup-snapshot-row').getByText(filename, { exact: true }),
    ).toBeHidden();
  });
});
