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
              if (parsed !== null) {
                expect(parsed.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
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
              if (dataType === 'sleep') {
                parseSleepDataPoint(point);
              } else if (dataType === 'exercise') {
                parseExerciseDataPoint(point);
              } else if (dataType === 'weight' || dataType === 'body-fat') {
                parseBodyMeasurementDataPoint(dataType, point);
              } else {
                parseDailyBiometricPoint(dataType, point);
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
