import { Hono } from 'hono';
import { createDb, type Wb2DbHandle } from './db/client.js';
import type { FitbodMcpClient } from './fitbod/client.js';
import { loadFitbodOAuthConfig, type FitbodOAuthConfig } from './fitbod/config.js';
import { loadGoogleOAuthConfig, type GoogleOAuthConfig } from './google/config.js';
import type { LlmProvider, LlmProviderDeps, ResolvedLlmRuntimeConfig } from './llm/index.js';
import { loadPelotonConfig, type PelotonConfig } from './peloton/config.js';
import { isJsonContentType } from './shared/http-errors.js';
import { PendingOAuthStateStore } from './shared/oauth-common.js';
import { registerAskAndLlmRoutes } from './routes/ask-llm.js';
import { registerAuthAndSyncRoutes } from './routes/auth-sync.js';
import { registerBackupRoutes } from './routes/backup.js';
import type { AppRouteContext } from './routes/context.js';
import { registerDataRoutes } from './routes/data.js';
import { registerExportRoutes } from './routes/export.js';
import { registerPelotonRoutes } from './routes/peloton.js';

export interface CreateAppOptions {
  dbPath?: string;
  dbHandle?: Wb2DbHandle;
  env?: NodeJS.ProcessEnv;
  googleOAuthConfig?: Partial<GoogleOAuthConfig> | null;
  fitbodOAuthConfig?: Partial<FitbodOAuthConfig> | null;
  pelotonConfig?: Partial<PelotonConfig> | null;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  llmProviderFactory?: (config: ResolvedLlmRuntimeConfig, deps: LlmProviderDeps) => LlmProvider;
  fetchFn?: typeof fetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  onAutoSyncScheduled?: (promise: Promise<unknown>) => void;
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
  const resolvePelotonConfig = () =>
    loadPelotonConfig({ explicitConfig: options?.pelotonConfig ?? undefined });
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

  const ctx: AppRouteContext = {
    dbHandle,
    env: options?.env,
    googleStateStore,
    fitbodStateStore,
    resolveGoogleConfig,
    resolveFitbodConfig,
    resolvePelotonConfig,
    getNow,
    fitbodMcpClientFactory: options?.fitbodMcpClientFactory,
    llmProviderFactory: options?.llmProviderFactory,
    fetchFn: options?.fetchFn,
    sleep: options?.sleep,
    onAutoSyncScheduled: options?.onAutoSyncScheduled,
  };

  registerDataRoutes(app, ctx);
  registerAuthAndSyncRoutes(app, ctx);
  registerPelotonRoutes(app, ctx);
  registerAskAndLlmRoutes(app, ctx);
  registerExportRoutes(app, ctx);
  registerBackupRoutes(app, ctx);

  return app;
}
