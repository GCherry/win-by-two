import { describe, expect, it } from 'vitest';
import type { HealthResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb } from '../db/client.js';

describe('@wb2/server HTTP endpoints', () => {
  it('returns healthy status and source slots on GET /api/health', async () => {
    const dbHandle = createDb(':memory:');
    try {
      const app = createApp({ dbHandle });
      const res = await app.request('/api/health');
      expect(res.status).toBe(200);

      const body = (await res.json()) as HealthResponse;
      expect(body.status).toBe('ok');
      expect(body.service).toBe('wb2-server');
      expect(body.sources.map((s) => s.source)).toEqual(['fitbod', 'google-health']);
    } finally {
      dbHandle.close();
    }
  });

  it('returns OAuth route readiness on GET /auth/health', async () => {
    const dbHandle = createDb(':memory:');
    try {
      const app = createApp({ dbHandle });
      const res = await app.request('/auth/health');
      expect(res.status).toBe(200);

      const body = (await res.json()) as { status: string; oauthRoutesReady: string[] };
      expect(body.status).toBe('ok');
      expect(body.oauthRoutesReady).toEqual(['fitbod', 'google']);
    } finally {
      dbHandle.close();
    }
  });
});
