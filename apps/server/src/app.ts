import { Hono } from 'hono';
import type { DataSourceId, HealthResponse, SyncTriggerMode } from '@wb2/core/types';
import {
  appendConversationMessage,
  clearAllConversations,
  ConversationValidationError,
  createConversation,
  deleteConversation,
  getConversation,
  getConversationContextWindow,
  listConversations,
  validateAppendMessageInput,
  validateCreateConversationInput,
} from './conversations/store.js';
import { createDb, type Wb2DbHandle } from './db/client.js';
import {
  DashboardQueryError,
  queryDashboard,
  validateDashboardQueryParams,
} from './dashboard/query.js';
import {
  getOrInitAppSettings,
  getSyncSourceStatuses,
  SettingsValidationError,
  updateAppSettings,
  validateUpdateAppSettingsInput,
} from './db/settings.js';
import {
  DedupValidationError,
  deleteDedupOverride,
  getDedupGroups,
  listDedupOverrides,
  queryUnifiedFeed,
  upsertDedupOverride,
  validateUnifiedFeedQueryParams,
  validateUpsertDedupOverrideInput,
} from './dedup/engine.js';
import {
  getActivityDetail,
  getWorkoutDetail,
  queryBiometrics,
  queryPersonalRecords,
  validateBiometricsParams,
  validatePersonalRecordsParams,
  WorkoutsQueryError,
} from './workouts/query.js';
import type { FitbodMcpClient } from './fitbod/client.js';
import {
  loadFitbodOAuthConfig,
  type FitbodOAuthConfig,
} from './fitbod/config.js';
import { FitbodSyncError } from './fitbod/errors.js';
import {
  buildFitbodAuthUrl,
  disconnectFitbod,
  discoverFitbodOAuthMetadata,
  exchangeFitbodAuthCode,
} from './fitbod/oauth.js';
import { syncFitbod } from './fitbod/sync.js';
import {
  loadGoogleOAuthConfig,
  type GoogleOAuthConfig,
} from './google/config.js';
import { GoogleSyncError } from './google/errors.js';
import {
  buildGoogleAuthUrl,
  disconnectGoogleHealth,
  exchangeGoogleAuthCode,
} from './google/oauth.js';
import { syncGoogleHealth } from './google/sync.js';
import {
  assertSafeLlmBaseUrl,
  AskStreamValidationError,
  clearSavedLlmApiKey,
  createLlmProvider,
  discoverOllamaModels,
  getPublicLlmSettings,
  isLanLlmUrlsAllowed,
  isValidByoProviderId,
  LlmSettingsValidationError,
  prepareAskWb2Turn,
  resolveActiveLlmRuntimeConfig,
  runPreparedAskWb2Turn,
  UnsafeLlmUrlError,
  updateLlmSettings,
  validateAskWb2StreamRequest,
  validateUpdateLlmSettingsInput,
  type LlmProvider,
  type LlmProviderDeps,
  type ResolvedLlmRuntimeConfig,
} from './llm/index.js';
import type { LlmProviderId } from '@wb2/core/types';
import {
  isJsonContentType,
  mapSyncErrorCodeToHttpStatus,
  readOptionalJsonObject,
} from './shared/http-errors.js';
import { PendingOAuthStateStore } from './shared/oauth-common.js';
import { recordSyncState } from './shared/sync-state.js';
import { runParallelSync } from './sync/orchestrator.js';

export interface CreateAppOptions {
  dbPath?: string;
  dbHandle?: Wb2DbHandle;
  env?: NodeJS.ProcessEnv;
  googleOAuthConfig?: Partial<GoogleOAuthConfig> | null;
  fitbodOAuthConfig?: Partial<FitbodOAuthConfig> | null;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  llmProviderFactory?: (config: ResolvedLlmRuntimeConfig, deps: LlmProviderDeps) => LlmProvider;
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

export function isAllowedLoopbackOrigin(origin: string, allowedOrigins: ReadonlySet<string>): boolean {
  if (allowedOrigins.has(origin)) {
    return true;
  }
  try {
    const parsed = new URL(origin);
    return (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      (parsed.port === '5173' || parsed.port === '8765')
    );
  } catch {
    return false;
  }
}

export function createApp(options?: CreateAppOptions) {
  const dbHandle = options?.dbHandle ?? createDb(options?.dbPath);
  const googleStateStore = new PendingOAuthStateStore();
  const fitbodStateStore = new PendingOAuthStateStore();
  const resolveGoogleConfig = () =>
    loadGoogleOAuthConfig({ explicitConfig: options?.googleOAuthConfig });
  const resolveFitbodConfig = () =>
    loadFitbodOAuthConfig({ explicitConfig: options?.fitbodOAuthConfig });
  const getNow = () => (options?.now ? options.now() : new Date());

  const app = new Hono();

  // Fail-closed same-origin CSRF and strict JSON Content-Type guard on all mutating localhost endpoints
  app.use('*', async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      const secFetchSite = c.req.header('sec-fetch-site')?.trim().toLowerCase();
      if (secFetchSite === 'cross-site') {
        return c.json({ error: 'Cross-site request blocked', code: 'csrf_blocked' }, 403);
      }

      const origin = c.req.header('origin')?.trim();
      if (origin) {
        const allowedOrigins = new Set<string>();
        const fitbodWeb = resolveFitbodConfig().webAppUrl;
        const googleWeb = resolveGoogleConfig()?.webAppUrl;
        try {
          allowedOrigins.add(new URL(fitbodWeb).origin);
        } catch {
          // ignore invalid URL
        }
        if (googleWeb) {
          try {
            allowedOrigins.add(new URL(googleWeb).origin);
          } catch {
            // ignore invalid URL
          }
        }
        if (!isAllowedLoopbackOrigin(origin, allowedOrigins)) {
          return c.json({ error: 'Cross-origin request blocked', code: 'csrf_blocked' }, 403);
        }
      }

      const contentType = c.req.header('content-type');
      if (contentType !== undefined) {
        if (!isJsonContentType(contentType)) {
          return c.json(
            {
              error: 'Content-Type must be application/json',
              code: 'unsupported_media_type',
            },
            415,
          );
        }
      } else if (c.req.raw.body !== null) {
        const rawText = await c.req.raw.clone().text();
        if (rawText.trim().length > 0) {
          return c.json(
            {
              error: 'Content-Type must be application/json when sending a request body',
              code: 'unsupported_media_type',
            },
            415,
          );
        }
      }
    }
    await next();
  });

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
      if (err instanceof DedupValidationError) {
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

  app.get('/api/conversations', (c) => {
    return c.json({ conversations: listConversations(dbHandle.db) });
  });

  app.post('/api/conversations', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }

    try {
      const validated = validateCreateConversationInput(bodyResult.data);
      const created = createConversation(dbHandle.db, validated, getNow());
      return c.json(created, 201);
    } catch (err) {
      if (err instanceof ConversationValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/conversations', (c) => {
    return c.json(clearAllConversations(dbHandle.db));
  });

  app.get('/api/conversations/:id', (c) => {
    const id = c.req.param('id');
    const detail = getConversation(dbHandle.db, id);
    if (!detail) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json(detail);
  });

  app.get('/api/conversations/:id/context', (c) => {
    const id = c.req.param('id');
    const limitParam = c.req.query('limit');
    let limit = 10;
    if (limitParam !== undefined) {
      if (!/^\d+$/.test(limitParam)) {
        return c.json({ error: 'limit must be an integer between 1 and 50' }, 400);
      }
      const parsed = Number.parseInt(limitParam, 10);
      if (parsed < 1 || parsed > 50) {
        return c.json({ error: 'limit must be an integer between 1 and 50' }, 400);
      }
      limit = parsed;
    }

    const contextWindow = getConversationContextWindow(dbHandle.db, id, limit);
    if (!contextWindow) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json(contextWindow);
  });

  app.post('/api/conversations/:id/messages', async (c) => {
    const id = c.req.param('id');
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Message payload must be a JSON object' }, 400);
    }

    try {
      const validated = validateAppendMessageInput(bodyResult.data);
      const created = appendConversationMessage(dbHandle.db, id, validated, getNow());
      return c.json(created, 201);
    } catch (err) {
      if (err instanceof ConversationValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  app.delete('/api/conversations/:id', (c) => {
    const id = c.req.param('id');
    const deleted = deleteConversation(dbHandle.db, id);
    if (!deleted) {
      return c.json({ error: `Conversation not found: ${id}` }, 404);
    }
    return c.json({ deleted: true, id });
  });

  const llmConfigOpts = { env: options?.env, now: getNow };
  const validLlmProviders: readonly LlmProviderId[] = [
    'none',
    'ollama',
    'gemini',
    'anthropic',
    'openai',
    'openai-compatible',
  ];

  app.get('/api/llm/settings', (c) => {
    return c.json(getPublicLlmSettings(dbHandle.db, llmConfigOpts));
  });

  app.put('/api/llm/settings', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'LLM settings payload must be a JSON object' }, 400);
    }
    try {
      const allowLanHttp = isLanLlmUrlsAllowed(llmConfigOpts);
      const validated = validateUpdateLlmSettingsInput(bodyResult.data, { allowLanHttp });
      const updated = updateLlmSettings(dbHandle.db, validated, llmConfigOpts);
      return c.json(updated);
    } catch (err) {
      if (err instanceof LlmSettingsValidationError) {
        return c.json({ error: err.message }, 400);
      }
      throw err;
    }
  });

  app.delete('/api/llm/settings/api-key/:provider', (c) => {
    const provider = c.req.param('provider');
    if (!isValidByoProviderId(provider)) {
      return c.json(
        { error: 'provider must be one of: gemini, anthropic, openai, openai-compatible' },
        400,
      );
    }
    return c.json(clearSavedLlmApiKey(dbHandle.db, provider, llmConfigOpts));
  });

  app.get('/api/llm/ollama/models', async (c) => {
    const allowLanHttp = isLanLlmUrlsAllowed(llmConfigOpts);
    const current = getPublicLlmSettings(dbHandle.db, llmConfigOpts);
    const rawBaseUrl = c.req.query('baseUrl')?.trim() || current.ollama.baseUrl;
    try {
      assertSafeLlmBaseUrl(rawBaseUrl, { label: 'Ollama', allowLanHttp });
    } catch (err) {
      return c.json(
        { error: err instanceof UnsafeLlmUrlError ? err.message : 'Invalid Ollama base URL' },
        400,
      );
    }
    const result = await discoverOllamaModels(rawBaseUrl, {
      allowLanHttp,
      fetchFn: options?.fetchFn,
      signal: c.req.raw.signal,
    });
    return c.json(result);
  });

  app.post('/api/llm/test', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    let providerOverride: LlmProviderId | undefined;
    if (bodyResult.data?.provider !== undefined) {
      if (!validLlmProviders.includes(bodyResult.data.provider as LlmProviderId)) {
        return c.json(
          { error: `provider must be one of: ${validLlmProviders.join(', ')}` },
          400,
        );
      }
      providerOverride = bodyResult.data.provider as LlmProviderId;
    }

    const resolved = resolveActiveLlmRuntimeConfig(dbHandle.db, {
      ...llmConfigOpts,
      providerOverride,
    });
    if (!resolved.ok) {
      return c.json({ error: resolved.error }, resolved.status);
    }
    const factory = options?.llmProviderFactory ?? createLlmProvider;
    const provider = factory(resolved.config, {
      fetchFn: options?.fetchFn,
      now: getNow,
    });
    const testResult = await provider.testConnection(c.req.raw.signal);
    return c.json(testResult);
  });

  app.post('/api/ask/stream', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    if (!bodyResult.data) {
      return c.json({ error: 'Ask payload must be a JSON object' }, 400);
    }

    let prepared;
    try {
      const validated = validateAskWb2StreamRequest(bodyResult.data);
      prepared = prepareAskWb2Turn(dbHandle.db, validated, {
        ...llmConfigOpts,
        fetchFn: options?.fetchFn,
        llmProviderFactory: options?.llmProviderFactory,
      });
    } catch (err) {
      if (err instanceof AskStreamValidationError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }

    const encoder = new TextEncoder();
    const abortController = new AbortController();
    const onReqAbort = () => abortController.abort(c.req.raw.signal.reason);
    if (c.req.raw.signal.aborted) {
      onReqAbort();
    } else {
      c.req.raw.signal.addEventListener('abort', onReqAbort, { once: true });
    }

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const emit = (event: { type: string } & Record<string, unknown>) => {
          if (abortController.signal.aborted) {
            return;
          }
          const frame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
          try {
            controller.enqueue(encoder.encode(frame));
          } catch {
            // Client disconnected while streaming.
          }
        };

        try {
          await runPreparedAskWb2Turn(
            dbHandle.db,
            prepared,
            (ev) => emit(ev as unknown as { type: string } & Record<string, unknown>),
            { signal: abortController.signal, now: getNow },
          );
        } finally {
          c.req.raw.signal.removeEventListener('abort', onReqAbort);
          try {
            controller.close();
          } catch {
            // Stream already closed by client cancellation.
          }
        }
      },
      cancel() {
        abortController.abort(new DOMException('Client closed SSE stream', 'AbortError'));
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  return app;
}
