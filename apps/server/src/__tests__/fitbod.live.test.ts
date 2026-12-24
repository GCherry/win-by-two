import { describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import { createFitbodMcpClient } from '../fitbod/client.js';
import { FITBOD_READ_ONLY_TOOLS, loadFitbodOAuthConfig } from '../fitbod/config.js';
import {
  parseFitbodMuscleBalance,
  parseFitbodPersonalRecords,
  parseFitbodStrengthScore,
  parseFitbodWorkoutDetails,
  parseFitbodWorkoutList,
} from '../fitbod/parsers.js';

const runLive = process.env.WB2_LIVE_FITBOD_TEST === '1';

describe.skipIf(!runLive)('Fitbod live MCP integration (opt-in WB2_LIVE_FITBOD_TEST=1)', () => {
  it(
    'asserts listTools() and exercises all 5 read-only Fitbod MCP tools with local SQLite OAuth token',
    async () => {
      const dbHandle = createDb();
      try {
        const token = getOAuthToken(dbHandle.db, 'fitbod');
        expect(
          token,
          'Connect Fitbod in local WB2 first so data/wb2.sqlite has a token',
        ).not.toBeNull();

        const config = loadFitbodOAuthConfig();
        const client = await createFitbodMcpClient(dbHandle.db, config);
        try {
          // 1. Verify server advertises all 5 canonical read-only tools
          const tools = await client.listTools();
          const toolNames = tools.map((tool) => tool.name);
          for (const requiredTool of FITBOD_READ_ONLY_TOOLS) {
            expect(toolNames, `Expected Fitbod MCP to advertise "${requiredTool}"`).toContain(
              requiredTool,
            );
          }

          // 2. get_workout_history (widen once to full history if 30d window is empty)
          const nowDate = new Date();
          const nowIso = nowDate.toISOString();
          const thirtyDaysAgoIso = new Date(
            nowDate.getTime() - 30 * 24 * 60 * 60 * 1000,
          ).toISOString();
          let rawList = await client.callTool('get_workout_history', {
            from: thirtyDaysAgoIso,
            to: nowIso,
            limit: 5,
          });
          let { summaries } = parseFitbodWorkoutList(rawList, nowIso);
          if (summaries.length === 0) {
            rawList = await client.callTool('get_workout_history', {
              from: '2010-01-01T00:00:00Z',
              to: nowIso,
              limit: 1,
            });
            ({ summaries } = parseFitbodWorkoutList(rawList, nowIso));
          }
          expect(Array.isArray(summaries)).toBe(true);
          expect(
            summaries.length,
            'Expected at least one Fitbod workout so get_workout_details is exercised',
          ).toBeGreaterThan(0);

          // 3. get_workout_details
          const firstSummary = summaries[0]!;
          const numericId = Number(firstSummary.externalId);
          const workoutIdArg =
            Number.isSafeInteger(numericId) && numericId > 0 ? numericId : firstSummary.externalId;
          const rawDetail = await client.callTool('get_workout_details', {
            workout_id: workoutIdArg,
          });
          const { workout, sets } = parseFitbodWorkoutDetails(rawDetail, firstSummary, nowIso);
          expect(workout.id).toBe(`fitbod:${firstSummary.externalId}`);
          expect(Array.isArray(sets)).toBe(true);

          // 4. get_personal_records
          const rawPrs = await client.callTool('get_personal_records', {
            weeks: 12,
            limit: 10,
          });
          const prs = parseFitbodPersonalRecords(rawPrs, nowIso);
          expect(Array.isArray(prs)).toBe(true);

          // 5. get_muscle_group_balance
          const rawBalance = await client.callTool('get_muscle_group_balance', {
            weeks: 4,
            top_n: 20,
          });
          const balance = parseFitbodMuscleBalance(rawBalance, '4w', nowIso);
          expect(Array.isArray(balance)).toBe(true);

          // 6. get_muscle_strength_scores
          const rawStrength = await client.callTool('get_muscle_strength_scores', {});
          expect(rawStrength).toBeDefined();
          const strength = parseFitbodStrengthScore(rawStrength, nowIso);
          if (strength !== null) {
            expect(Number.isFinite(strength.overallScore)).toBe(true);
          }
        } finally {
          await client.close();
        }
      } finally {
        dbHandle.close();
      }
    },
    60_000,
  );
});
