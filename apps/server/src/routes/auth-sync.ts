import type { Hono } from 'hono';
import type { DataSourceId, SyncTriggerMode } from '@wb2/core/types';
import { getSyncSourceStatuses } from '../db/settings.js';
import { FitbodSyncError } from '../fitbod/errors.js';
import {
  buildFitbodAuthUrl,
  disconnectFitbod,
  discoverFitbodOAuthMetadata,
  exchangeFitbodAuthCode,
} from '../fitbod/oauth.js';
import { syncFitbod } from '../fitbod/sync.js';
import { GoogleSyncError } from '../google/errors.js';
import {
  buildGoogleAuthUrl,
  disconnectGoogleHealth,
  exchangeGoogleAuthCode,
  revokePoisonedGoogleHealthTokenIfNeeded,
} from '../google/oauth.js';
import { syncGoogleHealth } from '../google/sync.js';
import { mapSyncErrorCodeToHttpStatus, readOptionalJsonObject } from '../shared/http-errors.js';
import { recordSyncState } from '../shared/sync-state.js';
import { runParallelSync } from '../sync/orchestrator.js';
import { buildWebRedirectUrl, type AppRouteContext } from './context.js';

export function registerAuthAndSyncRoutes(app: Hono, ctx: AppRouteContext): void {
  const {
    dbHandle,
    googleStateStore,
    fitbodStateStore,
    resolveGoogleConfig,
    resolveFitbodConfig,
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

  app.get('/auth/google/callback', async (c) => {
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

    const oauthError = c.req.query('error');
    const state = c.req.query('state');
    if (oauthError) {
      const validPending = state ? googleStateStore.consume(state, getNow().getTime()) : null;
      if (validPending) {
        const nowIso = getNow().toISOString();
        recordSyncState(dbHandle.db, 'google-health', {
          status: 'needs-reconnect',
          lastAttemptAt: nowIso,
          lastErrorCode: 'auth_revoked',
          lastErrorMessage: `Google OAuth denied (${oauthError}) — Reconnect required`,
          updatedAt: nowIso,
        });
      }
      return c.redirect(
        buildWebRedirectUrl(googleConfig.webAppUrl, validPending?.returnPath ?? '/', {
          oauth: 'google-health',
          status: 'error',
          reason: oauthError,
        }),
        302,
      );
    }

    const code = c.req.query('code');
    if (!code || !state) {
      return c.json({ error: 'Missing OAuth code or state parameter' }, 400);
    }

    const pending = googleStateStore.consume(state, getNow().getTime());
    if (!pending) {
      return c.redirect(
        buildWebRedirectUrl(googleConfig.webAppUrl, '/', {
          oauth: 'google-health',
          status: 'error',
          reason: 'invalid_state',
        }),
        302,
      );
    }

    try {
      const { returnPath } = await exchangeGoogleAuthCode(
        dbHandle.db,
        googleConfig,
        { code, pending },
        {
          fetchFn: options?.fetchFn,
          now: getNow,
        },
      );

      // Trigger automatic sync immediately after OAuth callback without blocking browser redirect
      const syncPromise = syncGoogleHealth(dbHandle.db, googleConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
        sleep: options?.sleep,
      }).catch(() => undefined);
      options?.onAutoSyncScheduled?.(syncPromise);

      return c.redirect(
        buildWebRedirectUrl(googleConfig.webAppUrl, returnPath, {
          oauth: 'google-health',
          status: 'connected',
        }),
        302,
      );
    } catch (err) {
      const message =
        err instanceof GoogleSyncError ? err.userMessage : 'Google OAuth callback failed';
      const nowIso = getNow().toISOString();
      recordSyncState(dbHandle.db, 'google-health', {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err instanceof GoogleSyncError ? err.code : 'auth_revoked',
        lastErrorMessage: message,
        updatedAt: nowIso,
      });
      return c.redirect(
        buildWebRedirectUrl(googleConfig.webAppUrl, pending.returnPath, {
          oauth: 'google-health',
          status: 'error',
        }),
        302,
      );
    }
  });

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

  app.get('/auth/fitbod/callback', async (c) => {
    const fitbodConfig = resolveFitbodConfig();
    const oauthError = c.req.query('error');
    const state = c.req.query('state');

    if (oauthError) {
      const validPending = state ? fitbodStateStore.consume(state, getNow().getTime()) : null;
      if (validPending) {
        const nowIso = getNow().toISOString();
        recordSyncState(dbHandle.db, 'fitbod', {
          status: 'needs-reconnect',
          lastAttemptAt: nowIso,
          lastErrorCode: 'auth_revoked',
          lastErrorMessage: `Fitbod OAuth denied (${oauthError}) — Reconnect required`,
          updatedAt: nowIso,
        });
      }
      return c.redirect(
        buildWebRedirectUrl(fitbodConfig.webAppUrl, validPending?.returnPath ?? '/', {
          oauth: 'fitbod',
          status: 'error',
          reason: oauthError,
        }),
        302,
      );
    }

    const code = c.req.query('code');
    if (!code || !state) {
      return c.json({ error: 'Missing OAuth code or state parameter' }, 400);
    }

    const pending = fitbodStateStore.consume(state, getNow().getTime());
    if (!pending) {
      return c.redirect(
        buildWebRedirectUrl(fitbodConfig.webAppUrl, '/', {
          oauth: 'fitbod',
          status: 'error',
          reason: 'invalid_state',
        }),
        302,
      );
    }

    // RFC 9207 §2.4: reject duplicate, mismatched, or missing required issuer before exchanging the code.
    const issValues = c.req.queries('iss') ?? [];
    const callbackIss = issValues[0];
    if (
      pending.expectedIssuer !== undefined &&
      (issValues.length > 1 ||
        (pending.requireIssuerParam && !callbackIss) ||
        (callbackIss !== undefined && callbackIss !== pending.expectedIssuer))
    ) {
      const nowIso = getNow().toISOString();
      recordSyncState(dbHandle.db, 'fitbod', {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: 'auth_revoked',
        lastErrorMessage: 'Fitbod OAuth issuer mismatch — Reconnect required',
        updatedAt: nowIso,
      });
      return c.redirect(
        buildWebRedirectUrl(fitbodConfig.webAppUrl, pending.returnPath, {
          oauth: 'fitbod',
          status: 'error',
          reason: 'invalid_issuer',
        }),
        302,
      );
    }

    try {
      const metadata = await discoverFitbodOAuthMetadata(fitbodConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
      });
      const { returnPath } = await exchangeFitbodAuthCode(
        dbHandle.db,
        fitbodConfig,
        metadata,
        { code, pending },
        {
          fetchFn: options?.fetchFn,
          now: getNow,
        },
      );

      // Trigger automatic sync immediately after OAuth callback without blocking browser redirect
      const syncPromise = syncFitbod(dbHandle.db, fitbodConfig, {
        fetchFn: options?.fetchFn,
        now: getNow,
        sleep: options?.sleep,
        mcpClientFactory: options?.fitbodMcpClientFactory,
      }).catch(() => undefined);
      options?.onAutoSyncScheduled?.(syncPromise);

      return c.redirect(
        buildWebRedirectUrl(fitbodConfig.webAppUrl, returnPath, {
          oauth: 'fitbod',
          status: 'connected',
        }),
        302,
      );
    } catch (err) {
      const message =
        err instanceof FitbodSyncError ? err.userMessage : 'Fitbod OAuth callback failed';
      const nowIso = getNow().toISOString();
      recordSyncState(dbHandle.db, 'fitbod', {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err instanceof FitbodSyncError ? err.code : 'auth_revoked',
        lastErrorMessage: message,
        updatedAt: nowIso,
      });
      return c.redirect(
        buildWebRedirectUrl(fitbodConfig.webAppUrl, pending.returnPath, {
          oauth: 'fitbod',
          status: 'error',
        }),
        302,
      );
    }
  });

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
      fetchFn: options?.fetchFn,
      now: getNow,
      sleep: options?.sleep,
      fitbodMcpClientFactory: options?.fitbodMcpClientFactory,
    });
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
