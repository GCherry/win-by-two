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
import {
  loadGoogleOAuthConfig,
  type GoogleOAuthConfig,
} from './google/config.js';
import { GoogleSyncError } from './google/errors.js';
import {
  buildGoogleAuthUrl,
  disconnectGoogleHealth,
  exchangeGoogleAuthCode,
  PendingOAuthStateStore,
  recordGoogleSyncState,
} from './google/oauth.js';
import { syncGoogleHealth } from './google/sync.js';

export interface CreateAppOptions {
  dbPath?: string;
  dbHandle?: Wb2DbHandle;
  googleOAuthConfig?: Partial<GoogleOAuthConfig> | null;
  fetchFn?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  onAutoSyncScheduled?: (promise: Promise<unknown>) => void;
}

function buildWebRedirectUrl(
  webAppUrl: string,
  returnPath: string,
  params: Record<string, string>,
): string {
  const target = new URL(returnPath, `${webAppUrl}/`);
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

export function createApp(options?: CreateAppOptions) {
  const dbHandle = options?.dbHandle ?? createDb(options?.dbPath);
  const stateStore = new PendingOAuthStateStore();
  const resolveGoogleConfig = () =>
    loadGoogleOAuthConfig({ explicitConfig: options?.googleOAuthConfig });
  const getNow = () => (options?.now ? options.now() : new Date());

  const app = new Hono();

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
      }),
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

  app.get('/auth/google/start', (c) => {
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

    const returnPath = c.req.query('returnTo');
    const { url } = buildGoogleAuthUrl(googleConfig, stateStore, {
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
      const validPending = state ? stateStore.consume(state, getNow().getTime()) : null;
      if (validPending) {
        const nowIso = getNow().toISOString();
        recordGoogleSyncState(dbHandle.db, {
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

    const pending = stateStore.consume(state, getNow().getTime());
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
      recordGoogleSyncState(dbHandle.db, {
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
        const httpStatus =
          err.code === 'auth_revoked' || err.code === 'token_expired'
            ? 401
            : err.code === 'rate_limited'
              ? 429
              : err.code === 'missing_credentials'
                ? 503
                : 502;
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

  return app;
}
