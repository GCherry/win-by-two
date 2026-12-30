import { describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import { createPelotonApiClient } from '../peloton/client.js';
import { loadPelotonConfig } from '../peloton/config.js';
import { parsePelotonMe, parsePelotonWorkoutList, parsePelotonWorkoutRecord } from '../peloton/parsers.js';

const runLive = process.env.WB2_LIVE_PELOTON_TEST === '1';

describe.skipIf(!runLive)('Peloton live REST API integration (opt-in WB2_LIVE_PELOTON_TEST=1)', () => {
  it('verifies /api/me and parses the most recent completed workout detail & graph', async () => {
    const dbHandle = createDb();
    try {
      const token = getOAuthToken(dbHandle.db, 'peloton');
      expect(token, 'Connect Peloton in local WB2 first so data/wb2.sqlite has a token').not.toBeNull();

      const client = await createPelotonApiClient(dbHandle.db, loadPelotonConfig());
      const me = parsePelotonMe(await client.getMe());
      expect(me.userId.length).toBeGreaterThan(0);

      const page = parsePelotonWorkoutList(await client.listWorkoutsPage(me.userId, 0, 5));
      const completed = page.items.find((i) => i.status === 'COMPLETE');
      expect(completed, 'Expected at least one COMPLETE Peloton workout').toBeDefined();

      const detail = await client.getWorkoutDetail(completed!.externalId);
      const graph = await client.getPerformanceGraph(completed!.externalId, 60);
      const record = parsePelotonWorkoutRecord(completed!.raw, detail, graph);
      expect(record.id).toBe(`peloton:${completed!.externalId}`);
      expect(record.durationSec).toBeGreaterThanOrEqual(0);
    } finally {
      dbHandle.close();
    }
  });
});
