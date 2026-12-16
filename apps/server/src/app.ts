import { Hono } from 'hono';
import type { HealthResponse } from '@wb2/core/types';

export function createApp() {
  const app = new Hono();

  app.get('/api/health', (c) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'wb2-server',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      sources: [
        {
          source: 'fitbod',
          label: 'Fitbod MCP',
          state: 'disconnected',
          lastSyncedAt: null,
          detail: 'Not connected yet',
        },
        {
          source: 'google-health',
          label: 'Google Health',
          state: 'disconnected',
          lastSyncedAt: null,
          detail: 'Not connected yet',
        },
      ],
    };
    return c.json(payload);
  });

  app.get('/auth/health', (c) => {
    return c.json({
      status: 'ok',
      oauthRoutesReady: ['fitbod', 'google'],
    });
  });

  return app;
}
