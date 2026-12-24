import { describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import { GoogleHealthClient, toCivilDate } from '../google/client.js';
import { loadGoogleOAuthConfig } from '../google/config.js';
import { getValidGoogleAccessToken } from '../google/oauth.js';
import {
  parseBodyMeasurementDataPoint,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
} from '../google/parsers.js';
import { buildReconcileFilter, DAILY_ROLLUP_TYPES, RECONCILE_TYPES } from '../google/sync.js';

const runLive = process.env.WB2_LIVE_GOOGLE_TEST === '1';

describe.skipIf(!runLive)(
  'Google Health API v4 live integration (opt-in WB2_LIVE_GOOGLE_TEST=1)',
  () => {
    it(
      'exercises 1-day dailyRollUp (3 types) and pageSize=1 reconcile (6 types) with local SQLite OAuth token',
      async () => {
        const dbHandle = createDb();
        try {
          const config = loadGoogleOAuthConfig();
          expect(
            config,
            'Configure GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET or client_secret.json first',
          ).not.toBeNull();

          const token = getOAuthToken(dbHandle.db, 'google-health');
          expect(
            token,
            'Connect Google Health in local WB2 first so data/wb2.sqlite has a token',
          ).not.toBeNull();

          const accessToken = await getValidGoogleAccessToken(dbHandle.db, config!);
          const client = new GoogleHealthClient();

          const now = new Date();
          const startDate = toCivilDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
          const endDate = toCivilDate(now);

          for (const dataType of DAILY_ROLLUP_TYPES) {
            const points = await client.fetchDailyRollUp(accessToken, {
              dataType,
              startDate,
              endDate,
              maxPages: 1,
            });
            expect(Array.isArray(points)).toBe(true);
            for (const point of points) {
              const parsed = parseDailyRollUpPoint(dataType, point);
              expect(
                parsed,
                `Failed to parse live Google Health dailyRollUp "${dataType}" point (keys: ${Object.keys(point).join(', ')})`,
              ).not.toBeNull();
              expect(parsed!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
              if (dataType === 'steps') {
                expect(Number.isFinite(parsed!.steps)).toBe(true);
              } else if (dataType === 'active-zone-minutes') {
                expect(Number.isFinite(parsed!.activeZoneMinutes)).toBe(true);
              } else {
                expect(Number.isFinite(parsed!.caloriesKcal)).toBe(true);
              }
            }
          }

          const startIso = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
          for (const dataType of RECONCILE_TYPES) {
            const result = await client.fetchReconcile(accessToken, {
              dataType,
              filter: buildReconcileFilter(dataType, startIso),
              pageSize: 1,
              maxPages: 1,
            });
            expect(Array.isArray(result.dataPoints)).toBe(true);
            expect(result.dataPoints.length).toBeLessThanOrEqual(1);

            for (const point of result.dataPoints) {
              const keys = Object.keys(point).join(', ');
              if (dataType === 'sleep') {
                const parsed = parseSleepDataPoint(point);
                expect(
                  parsed,
                  `Failed to parse live Google Health "sleep" point (keys: ${keys})`,
                ).not.toBeNull();
                expect(parsed!.id).toMatch(/^google-health:sleep:/);
                expect(Number.isFinite(parsed!.durationSec)).toBe(true);
              } else if (dataType === 'exercise') {
                const parsed = parseExerciseDataPoint(point);
                expect(
                  parsed,
                  `Failed to parse live Google Health "exercise" point (keys: ${keys})`,
                ).not.toBeNull();
                expect(parsed!.id).toMatch(/^google-health:exercise:/);
                expect(Number.isFinite(parsed!.durationSec)).toBe(true);
              } else if (dataType === 'weight' || dataType === 'body-fat') {
                const parsed = parseBodyMeasurementDataPoint(dataType, point);
                expect(
                  parsed,
                  `Failed to parse live Google Health "${dataType}" point (keys: ${keys})`,
                ).not.toBeNull();
                expect(parsed!.id).toMatch(new RegExp(`^google-health:${dataType}:`));
                const metric = dataType === 'weight' ? parsed!.weightKg : parsed!.bodyFatPct;
                expect(Number.isFinite(metric)).toBe(true);
              } else {
                const parsed = parseDailyBiometricPoint(dataType, point);
                expect(
                  parsed,
                  `Failed to parse live Google Health "${dataType}" point (keys: ${keys})`,
                ).not.toBeNull();
                expect(parsed!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
                const metric =
                  dataType === 'daily-resting-heart-rate'
                    ? parsed!.restingHeartRateBpm
                    : parsed!.hrvMs;
                expect(Number.isFinite(metric)).toBe(true);
              }
            }
          }
        } finally {
          dbHandle.close();
        }
      },
      60_000,
    );
  },
);
