import type { Context } from 'hono';
import type { DataSourceId } from '@wb2/core/types';
import { maybeRunPostSyncAutoBackup } from '../backup/engine.js';
import { GOOGLE_DRIVE_SCOPES, type GoogleOAuthConfig } from '../google/config.js';
import { exchangeGoogleAuthCode, type GoogleOAuthTokenSource } from '../google/oauth.js';
import { syncGoogleHealth } from '../google/sync.js';
import {
  discoverFitbodOAuthMetadata,
  exchangeFitbodAuthCode,
  validateFitbodCallbackIssuer,
} from '../fitbod/oauth.js';
import { syncFitbod } from '../fitbod/sync.js';
import { executeOAuthCallback, type OAuthCallbackTarget } from '../shared/oauth-callback.js';
import type { AppRouteContext } from './context.js';

function inferFallbackGoogleSource(path: string): GoogleOAuthTokenSource {
  return path.includes('/google-drive/') ? 'google-drive' : 'google-health';
}

interface GoogleCallbackTargetSpec {
  readonly syncStateSource: DataSourceId | null;
  readonly scopes?: readonly string[];
  readonly scheduleAutoSync?: (
    ctx: AppRouteContext,
    googleConfig: GoogleOAuthConfig,
  ) => Promise<unknown>;
}

// Declarative dispatch keeps 'google-drive' isolated from sync_state and auto-sync (ADR-0002).
const GOOGLE_CALLBACK_TARGETS: Record<GoogleOAuthTokenSource, GoogleCallbackTargetSpec> = {
  'google-health': {
    syncStateSource: 'google-health',
    scheduleAutoSync: (ctx, googleConfig) =>
      syncGoogleHealth(ctx.dbHandle.db, googleConfig, {
        fetchFn: ctx.fetchFn,
        now: ctx.getNow,
        sleep: ctx.sleep,
      })
        .then(() =>
          maybeRunPostSyncAutoBackup(ctx.dbHandle, { env: ctx.env, now: ctx.getNow }),
        )
        .catch(() => undefined),
  },
  'google-drive': {
    syncStateSource: null,
    scopes: GOOGLE_DRIVE_SCOPES,
  },
};

function respondToCallbackOutcome(
  c: Context,
  outcome: Awaited<ReturnType<typeof executeOAuthCallback>>,
): Response {
  if (outcome.kind === 'bad_request') {
    return c.json({ error: outcome.error }, 400);
  }
  return c.redirect(outcome.location, 302);
}

/**
 * Shared OAuth callback handler for `/auth/google/callback` and `/auth/google-drive/callback`.
 * Dispatches strictly on `pending.tokenSource` stored in single-use server state.
 */
export async function handleGoogleOAuthCallback(
  c: Context,
  ctx: AppRouteContext,
): Promise<Response> {
  const { dbHandle, googleStateStore, resolveGoogleConfig, getNow } = ctx;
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

  const fallbackSource = inferFallbackGoogleSource(c.req.path);
  const outcome = await executeOAuthCallback({
    db: dbHandle.db,
    stateStore: googleStateStore,
    webAppUrl: googleConfig.webAppUrl,
    request: {
      oauthError: c.req.query('error'),
      code: c.req.query('code'),
      state: c.req.query('state'),
    },
    fallbackOAuthParam: fallbackSource,
    getNow,
    onAutoSyncScheduled: ctx.onAutoSyncScheduled,
    resolveTarget: (pending): OAuthCallbackTarget => {
      const tokenSource: GoogleOAuthTokenSource = pending?.tokenSource ?? fallbackSource;
      const spec = GOOGLE_CALLBACK_TARGETS[tokenSource];
      return {
        oauthParam: tokenSource,
        displayName: 'Google',
        syncStateSource: spec.syncStateSource,
        exchangeCode: ({ code, pending: entry }) =>
          exchangeGoogleAuthCode(
            dbHandle.db,
            googleConfig,
            { code, pending: entry },
            {
              source: tokenSource,
              scopes: spec.scopes,
              fetchFn: ctx.fetchFn,
              now: getNow,
            },
          ),
        ...(spec.scheduleAutoSync
          ? { scheduleAutoSync: () => spec.scheduleAutoSync!(ctx, googleConfig) }
          : {}),
      };
    },
  });

  return respondToCallbackOutcome(c, outcome);
}

/**
 * OAuth callback handler for `/auth/fitbod/callback`, enforcing single-use state
 * and RFC 9207 §2.4 issuer validation before exchanging the authorization code.
 */
export async function handleFitbodOAuthCallback(
  c: Context,
  ctx: AppRouteContext,
): Promise<Response> {
  const { dbHandle, fitbodStateStore, resolveFitbodConfig, getNow } = ctx;
  const fitbodConfig = resolveFitbodConfig();

  const outcome = await executeOAuthCallback({
    db: dbHandle.db,
    stateStore: fitbodStateStore,
    webAppUrl: fitbodConfig.webAppUrl,
    request: {
      oauthError: c.req.query('error'),
      code: c.req.query('code'),
      state: c.req.query('state'),
      issValues: c.req.queries('iss') ?? [],
    },
    fallbackOAuthParam: 'fitbod',
    getNow,
    onAutoSyncScheduled: ctx.onAutoSyncScheduled,
    resolveTarget: (): OAuthCallbackTarget => ({
      oauthParam: 'fitbod',
      displayName: 'Fitbod',
      syncStateSource: 'fitbod',
      validatePending: (pending, req) => validateFitbodCallbackIssuer(pending, req.issValues ?? []),
      exchangeCode: async ({ code, pending }) => {
        const metadata = await discoverFitbodOAuthMetadata(fitbodConfig, {
          fetchFn: ctx.fetchFn,
          now: getNow,
        });
        return exchangeFitbodAuthCode(
          dbHandle.db,
          fitbodConfig,
          metadata,
          { code, pending },
          {
            fetchFn: ctx.fetchFn,
            now: getNow,
          },
        );
      },
      scheduleAutoSync: () =>
        syncFitbod(dbHandle.db, fitbodConfig, {
          fetchFn: ctx.fetchFn,
          now: getNow,
          sleep: ctx.sleep,
          mcpClientFactory: ctx.fitbodMcpClientFactory,
        })
          .then(() =>
            maybeRunPostSyncAutoBackup(dbHandle, { env: ctx.env, now: getNow }),
          )
          .catch(() => undefined),
    }),
  });

  return respondToCallbackOutcome(c, outcome);
}
