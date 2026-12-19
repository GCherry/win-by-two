import { describe, expect, it } from 'vitest';
import { createDb } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import { createFitbodMcpClient } from '../fitbod/client.js';
import { loadFitbodOAuthConfig } from '../fitbod/config.js';
import { parseFitbodWorkoutList } from '../fitbod/parsers.js';

const runLive = process.env.WB2_LIVE_FITBOD_TEST === '1';

describe.skipIf(!runLive)('Fitbod live MCP integration (opt-in WB2_LIVE_FITBOD_TEST=1)', () => {
  it('calls live Fitbod MCP read-only tools with local SQLite OAuth token', async () => {
    const dbHandle = createDb();
    try {
      const token = getOAuthToken(dbHandle.db, 'fitbod');
      expect(token, 'Connect Fitbod in local WB2 first so data/wb2.sqlite has a token').not.toBeNull();

      const config = loadFitbodOAuthConfig();
      const client = await createFitbodMcpClient(dbHandle.db, config);
      try {
        const to = new Date().toISOString();
        const from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
        const rawList = await client.callTool('get_workout_history', {
          from,
          to,
          limit: 5,
        });
        const { summaries } = parseFitbodWorkoutList(rawList, new Date().toISOString());
        expect(Array.isArray(summaries)).toBe(true);
      } finally {
        await client.close();
      }
    } finally {
      dbHandle.close();
    }
  });
});
