import { Hono } from 'hono';
import type { HealthResponse } from '@wb2/core/types';
import { createDb, type Wb2DbHandle } from './db/client.js';
import {
  getOrInitAppSettings,
  getSyncSourceStatuses,
  SettingsValidationError,
  updateAppSettings,
  validateUpdateAppSettingsInput,
} from './db/settings.js';

export interface CreateAppOptions {
  dbPath?: string;
  dbHandle?: Wb2DbHandle;
}

export function createApp(options?: CreateAppOptions) {
  const dbHandle = options?.dbHandle ?? createDb(options?.dbPath);
  const app = new Hono();

  app.get('/api/health', (c) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'wb2-server',
      version: '0.1.0',
      timestamp: new Date().toISOString(),
      sources: getSyncSourceStatuses(dbHandle.db),
    };
    return c.json(payload);
  });

  app.get('/api/settings', (c) => {
    const settings = getOrInitAppSettings(dbHandle.db);
    return c.json(settings);
  });

  app.put('/api/settings', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    try {
      const validated = validateUpdateAppSettingsInput(rawBody);
      const updated = updateAppSettings(dbHandle.db, validated);
      return c.json(updated);
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.get('/auth/health', (c) => {
    return c.json({
      status: 'ok',
      oauthRoutesReady: ['fitbod', 'google'],
    });
  });

  return app;
}
