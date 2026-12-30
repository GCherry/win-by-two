import type { Hono } from 'hono';
import type { DataSourceId, SyncTriggerMode } from '@wb2/core/types';
import { maybeRunPostSyncAutoBackup } from '../backup/engine.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import { FitbodSyncError } from '../fitbod/errors.js';
import {
  buildFitbodAuthUrl,
  disconnectFitbod,
  discoverFitbodOAuthMetadata,
} from '../fitbod/oauth.js';
import { syncFitbod } from '../fitbod/sync.js';
import { GoogleSyncError } from '../google/errors.js';
import {
  buildGoogleAuthUrl,
  disconnectGoogleHealth,
  revokePoisonedGoogleHealthTokenIfNeeded,
} from '../google/oauth.js';
import { syncGoogleHealth } from '../google/sync.js';
import { mapSyncErrorCodeToHttpStatus, readOptionalJsonObject } from '../shared/http-errors.js';
import { runParallelSync } from '../sync/orchestrator.js';
import type { AppRouteContext } from './context.js';
import { handleFitbodOAuthCallback, handleGoogleOAuthCallback } from './oauth-callback.js';

export function registerAuthAndSyncRoutes(app: Hono, ctx: AppRouteContext): void {
  const {
    dbHandle,
    googleStateStore,
    fitbodStateStore,
    resolveGoogleConfig,
    resolveFitbodConfig,
    resolvePelotonConfig,
    getNow,
    ...rest
  } = ctx;
  const options = rest;

  app.get('/auth/health', (c) => {
    return c.json({
      status: 'ok',
      oauthRoutesReady: ['fitbod', 'google'],
    });
  });

  app.get('/auth/google/start', async (c) => {
    const googleConfig = resolveGoogleConfig();
    if (!googleConfig) {
      return c.json(
        {
          error: 'Google OAuth credentials not configured (.env or client_secret.json)',
          code: 'missing_credentials',
        },
        503,
      );
    }

    // Refuse automatic revocation on cross-site, embedded, or non-navigation fetches (CSRF DoS defense).
    const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
    const secFetchMode = c.req.header('sec-fetch-mode')?.trim().toLowerCase();
    const secFetchDest = c.req.header('sec-fetch-dest')?.trim().toLowerCase();
    const isEmbeddedDest =
      secFetchDest === 'iframe' || secFetchDest === 'object' || secFetchDest === 'embed';
    if (
      secFetchSite !== 'cross-site' &&
      !isEmbeddedDest &&
      (secFetchMode === undefined || secFetchMode === 'navigate')
    ) {
      await revokePoisonedGoogleHealthTokenIfNeeded(dbHandle.db, googleConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
      });
    }

    const returnPath = c.req.query('returnTo');
    const { url } = buildGoogleAuthUrl(googleConfig, googleStateStore, {
      returnPath,
      nowMs: getNow().getTime(),
    });
    return c.redirect(url, 302);
  });

  app.get('/auth/google/callback', (c) => handleGoogleOAuthCallback(c, ctx));

  app.post('/auth/google/disconnect', async (c) => {
    const googleConfig = resolveGoogleConfig();
    const status = await disconnectGoogleHealth(dbHandle.db, googleConfig, {
      fetchFn: options?.fetchFn,
      now: getNow,
    });
    return c.json(status);
  });

  app.get('/auth/fitbod/start', async (c) => {
    const fitbodConfig = resolveFitbodConfig();
    try {
      const metadata = await discoverFitbodOAuthMetadata(fitbodConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
      });
      const returnPath = c.req.query('returnTo');
      const { url } = buildFitbodAuthUrl(fitbodConfig, metadata, fitbodStateStore, {
        returnPath,
        nowMs: getNow().getTime(),
      });
      return c.redirect(url, 302);
    } catch (err) {
      const message =
        err instanceof FitbodSyncError ? err.userMessage : 'Fitbod OAuth discovery failed';
      return c.json(
        {
          error: message,
          code: err instanceof FitbodSyncError ? err.code : 'upstream_error',
        },
        502,
      );
    }
  });

  app.get('/auth/fitbod/callback', (c) => handleFitbodOAuthCallback(c, ctx));

  app.post('/auth/fitbod/disconnect', async (c) => {
    const fitbodConfig = resolveFitbodConfig();
    const status = await disconnectFitbod(dbHandle.db, fitbodConfig, {
      fetchFn: options?.fetchFn,
      now: getNow,
    });
    return c.json(status);
  });

  app.post('/api/sync', async (c) => {
    let sources: DataSourceId[] | undefined;
    let onlyStale = false;

    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (bodyResult.data) {
      const obj = bodyResult.data;
      if (obj.sources !== undefined) {
        if (
          !Array.isArray(obj.sources) ||
          !obj.sources.every((s) => s === 'fitbod' || s === 'google-health')
        ) {
          return c.json(
            { error: 'sources must be an array containing "fitbod" and/or "google-health"' },
            400,
          );
        }
        sources = obj.sources as DataSourceId[];
      }
      if (obj.onlyStale !== undefined) {
        if (typeof obj.onlyStale !== 'boolean') {
          return c.json({ error: 'onlyStale must be a boolean' }, 400);
        }
        onlyStale = obj.onlyStale;
      }
    }

    const result = await runParallelSync(dbHandle.db, {
      sources,
      onlyStale,
      googleOAuthConfig: resolveGoogleConfig(),
      fitbodOAuthConfig: resolveFitbodConfig(),
      pelotonConfig: resolvePelotonConfig(),
      fetchFn: options?.fetchFn,
      now: getNow,
      sleep: options?.sleep,
      fitbodMcpClientFactory: options?.fitbodMcpClientFactory,
    });
    if (
      Object.values(result.results).some((r) => r.outcome === 'synced') ||
      result.peloton?.outcome === 'synced'
    ) {
      await maybeRunPostSyncAutoBackup(dbHandle, { env: ctx.env, now: getNow });
    }
    return c.json(result);
  });

  app.post('/api/sync/fitbod', async (c) => {
    const fitbodConfig = resolveFitbodConfig();
    let mode: SyncTriggerMode = 'default';

    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (bodyResult.data) {
      const rawMode = bodyResult.data.mode;
      if (rawMode !== undefined) {
        if (rawMode !== 'default' && rawMode !== 'full') {
          return c.json({ error: 'mode must be "default" or "full"' }, 400);
        }
        mode = rawMode;
      }
    }

    try {
      const result = await syncFitbod(dbHandle.db, fitbodConfig, {
        mode,
        fetchFn: options?.fetchFn,
        now: getNow,
        sleep: options?.sleep,
        mcpClientFactory: options?.fitbodMcpClientFactory,
      });
      await maybeRunPostSyncAutoBackup(dbHandle, { env: ctx.env, now: getNow });
      return c.json(result);
    } catch (err) {
      if (err instanceof FitbodSyncError) {
        const httpStatus = mapSyncErrorCodeToHttpStatus(err.code);
        const statuses = getSyncSourceStatuses(dbHandle.db, {
          nowMs: getNow().getTime(),
          googleOAuthConfigured: resolveGoogleConfig() !== null,
          fitbodOAuthConfigured: true,
        });
        return c.json(
          {
            error: err.userMessage,
            code: err.code,
            status: statuses.find((s) => s.source === 'fitbod'),
          },
          httpStatus,
        );
      }
      throw err;
    }
  });

  app.post('/api/sync/google-health', async (c) => {
    const googleConfig = resolveGoogleConfig();
    try {
      const result = await syncGoogleHealth(dbHandle.db, googleConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
        sleep: options?.sleep,
      });
      await maybeRunPostSyncAutoBackup(dbHandle, { env: ctx.env, now: getNow });
      return c.json(result);
    } catch (err) {
      if (err instanceof GoogleSyncError) {
        const httpStatus = mapSyncErrorCodeToHttpStatus(err.code);
        const statuses = getSyncSourceStatuses(dbHandle.db, {
          nowMs: getNow().getTime(),
          googleOAuthConfigured: googleConfig !== null,
        });
        return c.json(
          {
            error: err.userMessage,
            code: err.code,
            status: statuses.find((s) => s.source === 'google-health'),
          },
          httpStatus,
        );
      }
      throw err;
    }
  });
}
