import type { Context } from 'hono';
import { GOOGLE_DRIVE_SCOPES } from '../google/config.js';
import { GoogleSyncError } from '../google/errors.js';
import { exchangeGoogleAuthCode, type GoogleOAuthTokenSource } from '../google/oauth.js';
import { syncGoogleHealth } from '../google/sync.js';
import { recordSyncState } from '../shared/sync-state.js';
import { buildWebRedirectUrl, type AppRouteContext } from './context.js';

function inferFallbackSource(path: string): GoogleOAuthTokenSource {
  return path.includes('/google-drive/') ? 'google-drive' : 'google-health';
}

/**
 * Shared OAuth callback handler for `/auth/google/callback` and `/auth/google-drive/callback`.
 * Dispatches strictly on `pending.tokenSource` stored in single-use server state so `'google-drive'`
 * never touches `sync_state` or triggers `syncGoogleHealth` (ADR-0002).
 */
export async function handleGoogleOAuthCallback(c: Context, ctx: AppRouteContext): Promise<Response> {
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

  const oauthError = c.req.query('error');
  const state = c.req.query('state');
  const fallbackSource = inferFallbackSource(c.req.path);

  if (oauthError) {
    const validPending = state ? googleStateStore.consume(state, getNow().getTime()) : null;
    const tokenSource: GoogleOAuthTokenSource = validPending?.tokenSource ?? fallbackSource;
    if (validPending && tokenSource === 'google-health') {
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
        oauth: tokenSource,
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
        oauth: fallbackSource,
        status: 'error',
        reason: 'invalid_state',
      }),
      302,
    );
  }

  const tokenSource: GoogleOAuthTokenSource = pending.tokenSource ?? fallbackSource;

  try {
    const { returnPath } = await exchangeGoogleAuthCode(
      dbHandle.db,
      googleConfig,
      { code, pending },
      {
        source: tokenSource,
        scopes: tokenSource === 'google-drive' ? GOOGLE_DRIVE_SCOPES : undefined,
        fetchFn: ctx.fetchFn,
        now: getNow,
      },
    );

    if (tokenSource === 'google-health') {
      // Trigger automatic sync immediately after OAuth callback without blocking browser redirect
      const syncPromise = syncGoogleHealth(dbHandle.db, googleConfig, {
        fetchFn: ctx.fetchFn,
        now: getNow,
        sleep: ctx.sleep,
      }).catch(() => undefined);
      ctx.onAutoSyncScheduled?.(syncPromise);
    }

    return c.redirect(
      buildWebRedirectUrl(googleConfig.webAppUrl, returnPath, {
        oauth: tokenSource,
        status: 'connected',
      }),
      302,
    );
  } catch (err) {
    const message =
      err instanceof GoogleSyncError ? err.userMessage : 'Google OAuth callback failed';
    if (tokenSource === 'google-health') {
      const nowIso = getNow().toISOString();
      recordSyncState(dbHandle.db, 'google-health', {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: err instanceof GoogleSyncError ? err.code : 'auth_revoked',
        lastErrorMessage: message,
        updatedAt: nowIso,
      });
    }
    return c.redirect(
      buildWebRedirectUrl(googleConfig.webAppUrl, pending.returnPath, {
        oauth: tokenSource,
        status: 'error',
      }),
      302,
    );
  }
}
