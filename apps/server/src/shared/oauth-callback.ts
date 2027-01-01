import type { DataSourceId, OAuthTokenSource, SyncErrorCode } from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import {
  sanitizeReturnPath,
  type PendingAuthEntry,
  type PendingOAuthStateStore,
} from './oauth-common.js';
import { ProviderSyncError } from './oauth-errors.js';
import { recordSyncState } from './sync-state.js';

export function buildWebRedirectUrl(
  webAppUrl: string,
  returnPath: string,
  params: Record<string, string>,
): string {
  const safePath = sanitizeReturnPath(returnPath);
  const target = new URL(safePath, `${webAppUrl}/`);
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}

export interface OAuthCallbackRequest {
  oauthError?: string;
  code?: string;
  state?: string;
  issValues?: readonly string[];
}

export type OAuthCallbackPendingValidation =
  | { ok: true }
  | { ok: false; reason: string; errorCode: SyncErrorCode; errorMessage: string };

export type OAuthCallbackParam = OAuthTokenSource | 'google';

export interface OAuthCallbackTarget {
  readonly oauthParam: OAuthCallbackParam;
  readonly displayName: string;
  readonly syncStateSource: DataSourceId | null;
  validatePending?(
    pending: PendingAuthEntry,
    request: OAuthCallbackRequest,
  ): OAuthCallbackPendingValidation;
  exchangeCode(params: { code: string; pending: PendingAuthEntry }): Promise<{ returnPath: string }>;
  scheduleAutoSync?(): Promise<unknown>;
}

export type OAuthCallbackOutcome =
  | { kind: 'redirect'; location: string }
  | { kind: 'bad_request'; error: string };

export interface ExecuteOAuthCallbackParams {
  db: Wb2Database;
  stateStore: PendingOAuthStateStore;
  webAppUrl: string;
  request: OAuthCallbackRequest;
  fallbackOAuthParam: OAuthCallbackParam;
  resolveTarget(pending: PendingAuthEntry): OAuthCallbackTarget;
  getNow: () => Date;
  onAutoSyncScheduled?: (promise: Promise<unknown>) => void;
}

export async function executeOAuthCallback(
  params: ExecuteOAuthCallbackParams,
): Promise<OAuthCallbackOutcome> {
  const {
    db,
    stateStore,
    webAppUrl,
    request,
    fallbackOAuthParam,
    resolveTarget,
    getNow,
    onAutoSyncScheduled,
  } = params;

  if (request.oauthError) {
    // Always consume single-use state before mutating sync_state on error callbacks.
    const validPending = request.state
      ? stateStore.consume(request.state, getNow().getTime())
      : null;
    if (!validPending) {
      return {
        kind: 'redirect',
        location: buildWebRedirectUrl(webAppUrl, '/', {
          oauth: fallbackOAuthParam,
          status: 'error',
          reason: request.oauthError,
        }),
      };
    }
    const target = resolveTarget(validPending);
    if (target.syncStateSource !== null) {
      const nowIso = getNow().toISOString();
      recordSyncState(db, target.syncStateSource, {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: 'auth_revoked',
        lastErrorMessage: `${target.displayName} OAuth denied (${request.oauthError}) — Reconnect required`,
        updatedAt: nowIso,
      });
    }
    return {
      kind: 'redirect',
      location: buildWebRedirectUrl(webAppUrl, validPending.returnPath, {
        oauth: target.oauthParam,
        status: 'error',
        reason: request.oauthError,
      }),
    };
  }

  if (!request.code || !request.state) {
    return { kind: 'bad_request', error: 'Missing OAuth code or state parameter' };
  }

  const pending = stateStore.consume(request.state, getNow().getTime());
  if (!pending) {
    return {
      kind: 'redirect',
      location: buildWebRedirectUrl(webAppUrl, '/', {
        oauth: fallbackOAuthParam,
        status: 'error',
        reason: 'invalid_state',
      }),
    };
  }

  const target = resolveTarget(pending);
  if (target.validatePending) {
    const validation = target.validatePending(pending, request);
    if (!validation.ok) {
      if (target.syncStateSource !== null) {
        const nowIso = getNow().toISOString();
        recordSyncState(db, target.syncStateSource, {
          status: 'needs-reconnect',
          lastAttemptAt: nowIso,
          lastErrorCode: validation.errorCode,
          lastErrorMessage: validation.errorMessage,
          updatedAt: nowIso,
        });
      }
      return {
        kind: 'redirect',
        location: buildWebRedirectUrl(webAppUrl, pending.returnPath, {
          oauth: target.oauthParam,
          status: 'error',
          reason: validation.reason,
        }),
      };
    }
  }

  try {
    const { returnPath } = await target.exchangeCode({ code: request.code, pending });
    if (target.scheduleAutoSync) {
      onAutoSyncScheduled?.(target.scheduleAutoSync());
    }
    return {
      kind: 'redirect',
      location: buildWebRedirectUrl(webAppUrl, returnPath, {
        oauth: target.oauthParam,
        status: 'connected',
      }),
    };
  } catch (err) {
    const message =
      err instanceof ProviderSyncError ? err.userMessage : `${target.displayName} OAuth callback failed`;
    const code = err instanceof ProviderSyncError ? err.code : 'auth_revoked';
    if (target.syncStateSource !== null) {
      const nowIso = getNow().toISOString();
      recordSyncState(db, target.syncStateSource, {
        status: 'needs-reconnect',
        lastAttemptAt: nowIso,
        lastErrorCode: code,
        lastErrorMessage: message,
        updatedAt: nowIso,
      });
    }
    return {
      kind: 'redirect',
      location: buildWebRedirectUrl(webAppUrl, pending.returnPath, {
        oauth: target.oauthParam,
        status: 'error',
      }),
    };
  }
}
