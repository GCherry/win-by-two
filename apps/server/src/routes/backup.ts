import type { Hono } from 'hono';
import {
  createBackupSnapshot,
  deleteBackupSnapshot,
  getBackupStatus,
} from '../backup/engine.js';
import { BackupValidationError, updateBackupSettings } from '../backup/settings.js';
import { readOptionalJsonObject } from '../shared/http-errors.js';
import type { AppRouteContext } from './context.js';

export function registerBackupRoutes(app: Hono, ctx: AppRouteContext): void {
  const { dbHandle, env, getNow } = ctx;

  app.get('/api/backups', (c) => {
    const status = getBackupStatus(dbHandle, {
      env,
      now: getNow(),
    });
    return c.json(status);
  });

  app.put('/api/backups/settings', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Backup settings payload must be a JSON object' }, 400);
    }

    try {
      updateBackupSettings(dbHandle, bodyResult.data, {
        env,
        now: getNow(),
      });
      return c.json(getBackupStatus(dbHandle, { env, now: getNow() }));
    } catch (err) {
      if (err instanceof BackupValidationError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      throw err;
    }
  });

  app.post('/api/backups/run', async (c) => {
    try {
      const result = await createBackupSnapshot(dbHandle, {
        kind: 'backup',
        trigger: 'manual',
        env,
        now: getNow,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof BackupValidationError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/backups/snapshots/:filename', (c) => {
    const filename = c.req.param('filename');
    try {
      const deleted = deleteBackupSnapshot(dbHandle, filename, {
        env,
        now: getNow(),
      });
      return c.json(deleted);
    } catch (err) {
      if (err instanceof BackupValidationError) {
        return c.json({ error: err.message, code: err.code }, err.status);
      }
      throw err;
    }
  });
}
