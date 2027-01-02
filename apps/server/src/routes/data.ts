import type { Hono } from 'hono';
import type { HealthResponse } from '@wb2/core/types';
import {
  DashboardQueryError,
  queryDashboard,
  validateDashboardQueryParams,
} from '../dashboard/query.js';
import {
  getOrInitAppSettings,
  getSyncSourceStatuses,
  SettingsValidationError,
  updateAppSettings,
  validateUpdateAppSettingsInput,
} from '../db/settings.js';
import {
  DedupValidationError,
  deleteDedupOverride,
  getDedupGroups,
  listDedupOverrides,
  upsertDedupOverride,
  validateUpsertDedupOverrideInput,
} from '../dedup/engine.js';
import {
  getActivityDetail,
  getWorkoutDetail,
  queryBiometrics,
  queryPersonalRecords,
  queryUnifiedFeed,
  validateBiometricsParams,
  validatePersonalRecordsParams,
  validateUnifiedFeedQueryParams,
  WorkoutsQueryError,
} from '../workouts/query.js';
import { getPelotonConnectionStatus } from '../peloton/oauth.js';
import { readOptionalJsonObject } from '../shared/http-errors.js';
import type { AppRouteContext } from './context.js';

export function registerDataRoutes(app: Hono, ctx: AppRouteContext): void {
  const { dbHandle, resolveGoogleConfig, getNow } = ctx;

  app.get('/api/health', (c) => {
    const nowDate = getNow();
    const googleConfig = resolveGoogleConfig();
    const payload: HealthResponse = {
      status: 'ok',
      service: 'wb2-server',
      version: '0.1.0',
      timestamp: nowDate.toISOString(),
      sources: getSyncSourceStatuses(dbHandle.db, {
        nowMs: nowDate.getTime(),
        googleOAuthConfigured: googleConfig !== null,
        fitbodOAuthConfigured: true,
      }),
      peloton: getPelotonConnectionStatus(dbHandle.db, { nowMs: nowDate.getTime() }),
    };
    return c.json(payload);
  });

  app.get('/api/dashboard', (c) => {
    try {
      const validated = validateDashboardQueryParams(c.req.query('range'), c.req.query('month'));
      const nowDate = getNow();
      const googleConfig = resolveGoogleConfig();
      const payload = queryDashboard(dbHandle.db, {
        range: validated.range,
        month: validated.month,
        now: nowDate,
        googleOAuthConfigured: googleConfig !== null,
        fitbodOAuthConfigured: true,
      });
      return c.json(payload);
    } catch (err) {
      if (err instanceof DashboardQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/settings', (c) => {
    const settings = getOrInitAppSettings(dbHandle.db);
    return c.json(settings);
  });

  app.put('/api/settings', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    try {
      const validated = validateUpdateAppSettingsInput(bodyResult.data);
      const updated = updateAppSettings(dbHandle.db, validated);
      return c.json(updated);
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.get('/api/dedup/groups', (c) => {
    return c.json(getDedupGroups(dbHandle.db));
  });

  app.get('/api/dedup/overrides', (c) => {
    return c.json({ overrides: listDedupOverrides(dbHandle.db) });
  });

  app.put('/api/dedup/overrides', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Dedup override payload must be a JSON object' }, 400);
    }

    try {
      const validated = validateUpsertDedupOverrideInput(bodyResult.data);
      const result = upsertDedupOverride(dbHandle.db, validated, getNow());
      return c.json(result);
    } catch (err) {
      if (err instanceof DedupValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/dedup/overrides/:id', (c) => {
    const id = c.req.param('id');
    const deleted = deleteDedupOverride(dbHandle.db, id);
    if (!deleted) {
      return c.json({ error: `Dedup override not found: ${id}` }, 404);
    }
    return c.json({ deleted: true, id });
  });

  app.get('/api/workouts-activities', (c) => {
    try {
      const validated = validateUnifiedFeedQueryParams({
        range: c.req.query('range'),
        source: c.req.query('source'),
        includeDuplicates: c.req.query('includeDuplicates'),
        from: c.req.query('from'),
        to: c.req.query('to'),
        limit: c.req.query('limit'),
      });
      const result = queryUnifiedFeed(dbHandle.db, {
        range: validated.range,
        source: validated.source,
        includeDuplicates: validated.includeDuplicates,
        from: validated.from,
        to: validated.to,
        limit: validated.limit,
        now: getNow(),
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  // Register /detail routes BEFORE /:id so Hono resolves static path first
  app.get('/api/workouts/detail', (c) => {
    const id = c.req.query('id')?.trim() ?? '';
    if (!id) {
      return c.json({ error: 'Query parameter "id" is required' }, 400);
    }
    try {
      return c.json(getWorkoutDetail(dbHandle.db, id));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/workouts/:id', (c) => {
    const id = c.req.param('id').trim();
    if (!id) {
      return c.json({ error: 'Workout id is required' }, 400);
    }
    try {
      return c.json(getWorkoutDetail(dbHandle.db, id));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/activities/detail', (c) => {
    const id = c.req.query('id')?.trim() ?? '';
    if (!id) {
      return c.json({ error: 'Query parameter "id" is required' }, 400);
    }
    try {
      return c.json(getActivityDetail(dbHandle.db, id));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/activities/:id', (c) => {
    const id = c.req.param('id').trim();
    if (!id) {
      return c.json({ error: 'Activity id is required' }, 400);
    }
    try {
      return c.json(getActivityDetail(dbHandle.db, id));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/personal-records', (c) => {
    try {
      const validated = validatePersonalRecordsParams(
        c.req.query('range'),
        c.req.query('exercise'),
        c.req.query('limit'),
        c.req.query('muscleGroup'),
        c.req.query('q'),
      );
      return c.json(queryPersonalRecords(dbHandle.db, { ...validated, now: getNow() }));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.get('/api/biometrics', (c) => {
    try {
      const validated = validateBiometricsParams(c.req.query('range'));
      return c.json(queryBiometrics(dbHandle.db, { ...validated, now: getNow() }));
    } catch (err) {
      if (err instanceof WorkoutsQueryError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });
}
