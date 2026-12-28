import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { oauthRefreshLocks, syncState } from '../db/schema.js';
import { getSyncSourceStatuses } from '../db/settings.js';
import {
  getGoogleDriveExportStatus,
  GoogleDriveExportError,
  uploadWorkbookToGoogleSheets,
} from '../export/google-drive.js';
import { GOOGLE_DRIVE_SCOPES, loadGoogleOAuthConfig } from '../google/config.js';
import { GoogleSyncError } from '../google/errors.js';
import { getValidGoogleAccessToken } from '../google/oauth.js';
import { recordSyncState } from '../shared/sync-state.js';

const NOW_ISO = '2026-12-20T12:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const NOW_DATE = new Date(NOW_ISO);

const GOOGLE_TEST_CONFIG = loadGoogleOAuthConfig({
  explicitConfig: {
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    authUri: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUri: 'https://oauth2.googleapis.com/token',
    revokeUri: 'https://oauth2.googleapis.com/revoke',
    driveUploadUri: 'https://www.googleapis.com/upload/drive/v3/files',
    redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
    webAppUrl: 'http://127.0.0.1:5173',
  },
})!;

const handles: Wb2DbHandle[] = [];

function makeDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Unified OAuth token lifecycle parity and invariants (#98)', () => {
  it('returns fresh Google access tokens via pre-lock fast-path without acquiring oauth_refresh_locks', async () => {
    const handle = makeDb();
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.fresh',
      refreshToken: 'ref-1',
      expiresAt: new Date(NOW_MS + 10 * 60 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    handle.db
      .insert(oauthRefreshLocks)
      .values({
        source: 'google-health',
        ownerId: 'other-worker',
        acquiredAtMs: NOW_MS,
        expiresAtMs: NOW_MS + 30_000,
      })
      .run();

    const fetchMock = vi.fn(async () => new Response('unexpected', { status: 500 }));
    const token = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
      fetchFn: fetchMock,
      now: () => NOW_DATE,
      sleep: async () => undefined,
      lockOptions: { waitTimeoutMs: 50, pollIntervalMs: 10 },
    });

    expect(token).toBe('ya29.fresh');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent forced Google refreshes when staleAccessToken has already rotated', async () => {
    const handle = makeDb();
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.new',
      refreshToken: 'ref-2',
      expiresAt: new Date(NOW_MS + 10 * 60 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          access_token: 'ya29.rotated',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200 },
      ),
    );
    const dedupedToken = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
      fetchFn: fetchMock,
      now: () => NOW_DATE,
      forceRefresh: true,
      staleAccessToken: 'ya29.old',
    });

    expect(dedupedToken).toBe('ya29.new');
    expect(fetchMock).not.toHaveBeenCalled();

    const refreshedToken = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
      fetchFn: fetchMock,
      now: () => NOW_DATE,
      forceRefresh: true,
      staleAccessToken: 'ya29.new',
    });
    expect(refreshedToken).toBe('ya29.rotated');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears stale token_expired sync_state transactionally when Google Health refresh succeeds', async () => {
    const handle = makeDb();
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.old',
      refreshToken: 'ref-ok',
      expiresAt: new Date(NOW_MS - 60_000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    recordSyncState(handle.db, 'google-health', {
      status: 'needs-reconnect',
      lastErrorCode: 'token_expired',
      lastErrorMessage: 'Token expired — Reconnect required',
      updatedAt: new Date(NOW_MS - 60_000).toISOString(),
    });

    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          access_token: 'ya29.recovered',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200 },
      ),
    );

    const token = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
      fetchFn: fetchMock,
      now: () => NOW_DATE,
    });

    expect(token).toBe('ya29.recovered');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const stateRow = handle.db.select().from(syncState).all()[0]!;
    expect(stateRow.status).toBe('connected');
    expect(stateRow.lastErrorCode).toBeNull();
    expect(stateRow.lastErrorMessage).toBeNull();
  });

  it('evaluates Google isRefreshTokenExpired only after the pre-lock access-token fast-path (A1)', async () => {
    const handle = makeDb();
    const fetchMock = vi.fn(async () => new Response('unexpected', { status: 500 }));

    // Fresh accessToken + locally expired refreshTokenExpiresAt -> fast-path succeeds
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.still-good',
      refreshToken: 'ref-exp',
      expiresAt: new Date(NOW_MS + 10 * 60 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS - 1_000).toISOString(),
    });
    const fastToken = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
      fetchFn: fetchMock,
      now: () => NOW_DATE,
    });
    expect(fastToken).toBe('ya29.still-good');
    expect(fetchMock).not.toHaveBeenCalled();

    // Expired accessToken + locally expired refreshTokenExpiresAt -> fail fast with token_expired
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.stale',
      refreshToken: 'ref-exp',
      expiresAt: new Date(NOW_MS - 1_000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS - 1_000).toISOString(),
    });
    await expect(
      getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
        fetchFn: fetchMock,
        now: () => NOW_DATE,
      }),
    ).rejects.toMatchObject({ code: 'token_expired', requiresReconnect: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(handle.db.select().from(syncState).all()[0]?.status).toBe('needs-reconnect');

    // Google Drive fails fast with 0 HTTP calls and leaves sync_state untouched
    const driveHandle = makeDb();
    upsertOAuthToken(driveHandle.db, {
      source: 'google-drive',
      accessToken: 'drv-stale',
      refreshToken: 'drv-ref-exp',
      scope: GOOGLE_DRIVE_SCOPES.join(' '),
      expiresAt: new Date(NOW_MS - 1_000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS - 1_000).toISOString(),
    });
    await expect(
      getValidGoogleAccessToken(driveHandle.db, GOOGLE_TEST_CONFIG, {
        source: 'google-drive',
        fetchFn: fetchMock,
        now: () => NOW_DATE,
      }),
    ).rejects.toMatchObject({ code: 'token_expired', requiresReconnect: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(driveHandle.db.select().from(syncState).all()).toHaveLength(0);
  });

  it('rejects Google refresh HTTP 200 missing access_token without corrupting stored credentials', async () => {
    const handle = makeDb();
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'ya29.old',
      refreshToken: 'ref-ok',
      expiresAt: new Date(NOW_MS - 60_000).toISOString(),
      refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });

    const fetchMock = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    await expect(
      getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
        fetchFn: fetchMock,
        now: () => NOW_DATE,
      }),
    ).rejects.toMatchObject({
      name: 'GoogleSyncError',
      code: 'upstream_error',
      requiresReconnect: true,
    });

    expect(getOAuthToken(handle.db, 'google-health')?.accessToken).toBe('ya29.old');
  });

  it('throws GoogleDriveExportError directly on refresh failure without wrapping GoogleSyncError', async () => {
    const cases = [
      {
        name: '400 invalid_grant',
        refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
        fetchImpl: async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
        expected: { code: 'auth_revoked', status: 403, requiresReconnect: true },
      },
      {
        name: '401 unauthorized',
        refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
        fetchImpl: async () => new Response('unauthorized', { status: 401 }),
        expected: { code: 'auth_revoked', status: 403, requiresReconnect: true },
      },
      {
        name: '429 rate limited',
        refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
        fetchImpl: async () => new Response('slow down', { status: 429 }),
        expected: { code: 'rate_limited', status: 429, requiresReconnect: false },
      },
      {
        name: 'network error',
        refreshTokenExpiresAt: new Date(NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
        fetchImpl: async () => {
          throw new TypeError('socket hang up');
        },
        expected: { code: 'network_error', status: 502, requiresReconnect: false },
      },
      {
        name: 'expired refresh token',
        refreshTokenExpiresAt: new Date(NOW_MS - 1_000).toISOString(),
        fetchImpl: async () => new Response('unexpected', { status: 500 }),
        expected: { code: 'token_expired', status: 401, requiresReconnect: true },
      },
    ];

    for (const tc of cases) {
      const handle = makeDb();
      upsertOAuthToken(handle.db, {
        source: 'google-drive',
        accessToken: 'drv-old',
        refreshToken: 'drv-ref',
        scope: GOOGLE_DRIVE_SCOPES.join(' '),
        expiresAt: new Date(NOW_MS - 60_000).toISOString(),
        refreshTokenExpiresAt: tc.refreshTokenExpiresAt,
      });

      let caught: unknown;
      try {
        await uploadWorkbookToGoogleSheets(
          handle.db,
          GOOGLE_TEST_CONFIG,
          { buffer: Buffer.from('xlsx'), title: 'WB2 Test' },
          { fetchFn: vi.fn(tc.fetchImpl), now: () => NOW_DATE },
        );
      } catch (err) {
        caught = err;
      }

      expect(caught, tc.name).toBeInstanceOf(GoogleDriveExportError);
      const exportErr = caught as GoogleDriveExportError;
      expect(exportErr.code, tc.name).toBe(tc.expected.code);
      expect(exportErr.status, tc.name).toBe(tc.expected.status);
      expect(exportErr.requiresReconnect, tc.name).toBe(tc.expected.requiresReconnect);
      expect(exportErr.cause instanceof GoogleSyncError, tc.name).toBe(false);
      expect(handle.db.select().from(syncState).all(), tc.name).toHaveLength(0);
    }
  });

  it('projects OAuth refresh-token expiry identically across Sync Source and Google Drive statuses', () => {
    const scenarios = [
      { label: 'missing', seed: null, state: 'disconnected', expiringSoon: false },
      {
        label: 'fresh',
        seed: new Date(NOW_MS + 48 * 60 * 60 * 1000).toISOString(),
        state: 'connected',
        expiringSoon: false,
      },
      {
        label: 'expiring-soon',
        seed: new Date(NOW_MS + 12 * 60 * 60 * 1000).toISOString(),
        state: 'connected',
        expiringSoon: true,
      },
      {
        label: 'expired',
        seed: new Date(NOW_MS - 60_000).toISOString(),
        state: 'needs-reconnect',
        expiringSoon: false,
      },
    ] as const;

    for (const s of scenarios) {
      const handle = makeDb();
      if (s.seed !== null) {
        for (const source of ['fitbod', 'google-health', 'google-drive'] as const) {
          upsertOAuthToken(handle.db, {
            source,
            accessToken: `${source}-tok`,
            refreshToken: `${source}-ref`,
            refreshTokenExpiresAt: s.seed,
          });
        }
      }

      const syncStatuses = getSyncSourceStatuses(handle.db, {
        nowMs: NOW_MS,
        googleOAuthConfigured: true,
        fitbodOAuthConfigured: true,
      });
      const driveStatus = getGoogleDriveExportStatus(handle.db, GOOGLE_TEST_CONFIG, NOW_MS);

      for (const status of syncStatuses) {
        expect(status.state, `${s.label}:${status.source}`).toBe(s.state);
        expect(status.expiringSoon, `${s.label}:${status.source}`).toBe(s.expiringSoon);
      }
      expect(driveStatus.state, `${s.label}:google-drive`).toBe(s.state);
      expect(driveStatus.expiringSoon, `${s.label}:google-drive`).toBe(s.expiringSoon);
    }
  });

  it('consumes single-use OAuth state before side effects and enforces ADR-0002 & RFC 9207 callback rules', async () => {
    const handle = makeDb();
    let tokenCalls = 0;
    const onAutoSyncScheduled = vi.fn();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/.well-known/oauth-protected-resource')) {
        return new Response(JSON.stringify({ authorization_servers: ['https://auth.fitbod.me'] }), {
          status: 200,
        });
      }
      if (url.includes('/.well-known/oauth-authorization-server')) {
        return new Response(
          JSON.stringify({
            issuer: 'https://auth.fitbod.me',
            authorization_endpoint: 'https://auth.fitbod.me/oauth/authorize',
            token_endpoint: 'https://auth.fitbod.me/oauth/token',
            authorization_response_iss_parameter_supported: true,
          }),
          { status: 200 },
        );
      }
      if (url.includes('token')) {
        tokenCalls += 1;
        return new Response('exchange failed', { status: 500 });
      }
      return new Response('unexpected', { status: 404 });
    });

    const app = createApp({
      dbHandle: handle,
      googleOAuthConfig: GOOGLE_TEST_CONFIG,
      fetchFn: fetchMock,
      now: () => NOW_DATE,
      onAutoSyncScheduled,
    });

    // 1. Fitbod error= with valid state mutates sync_state once; replay is ignored
    const fbStart = await app.request('/auth/fitbod/start?returnTo=/settings');
    const fbState = new URL(fbStart.headers.get('location')!).searchParams.get('state')!;
    const fbErr = await app.request(`/auth/fitbod/callback?error=access_denied&state=${fbState}`);
    expect(fbErr.status).toBe(302);
    expect(fbErr.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=error&reason=access_denied',
    );
    expect(handle.db.select().from(syncState).all()).toHaveLength(1);
    const fbAfterErr = handle.db.select().from(syncState).all()[0]!;
    expect(fbAfterErr.status).toBe('needs-reconnect');

    recordSyncState(handle.db, 'fitbod', {
      status: 'connected',
      lastErrorCode: null,
      lastErrorMessage: null,
      updatedAt: NOW_ISO,
    });
    const fbReplay = await app.request(`/auth/fitbod/callback?error=access_denied&state=${fbState}`);
    expect(fbReplay.status).toBe(302);
    expect(fbReplay.headers.get('location')).toBe(
      'http://127.0.0.1:5173/?oauth=fitbod&status=error&reason=access_denied',
    );
    expect(handle.db.select().from(syncState).all()[0]?.status).toBe('connected');

    // 2. Fitbod RFC 9207 iss mismatch, missing required, and duplicate rejected before token exchange
    for (const issQuery of [
      `&iss=${encodeURIComponent('https://evil.example')}`,
      '',
      `&iss=${encodeURIComponent('https://auth.fitbod.me')}&iss=${encodeURIComponent('https://evil.example')}`,
    ]) {
      const start = await app.request('/auth/fitbod/start?returnTo=/settings');
      const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
      const res = await app.request(`/auth/fitbod/callback?code=c1&state=${state}${issQuery}`);
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toContain('reason=invalid_issuer');
    }
    expect(tokenCalls).toBe(0);

    // 3. Google Drive error= and exchange failure leave sync_state untouched and schedule zero auto-syncs
    const drvHandle = makeDb();
    const drvApp = createApp({
      dbHandle: drvHandle,
      googleOAuthConfig: GOOGLE_TEST_CONFIG,
      fetchFn: fetchMock,
      now: () => NOW_DATE,
      onAutoSyncScheduled,
    });

    const drvStart1 = await drvApp.request('/auth/google-drive/start?returnTo=/export');
    const drvState1 = new URL(drvStart1.headers.get('location')!).searchParams.get('state')!;
    const drvErr = await drvApp.request(
      `/auth/google/callback?error=access_denied&state=${drvState1}`,
    );
    expect(drvErr.status).toBe(302);
    expect(drvErr.headers.get('location')).toBe(
      'http://127.0.0.1:5173/export?oauth=google-drive&status=error&reason=access_denied',
    );
    expect(drvHandle.db.select().from(syncState).all()).toHaveLength(0);

    const drvStart2 = await drvApp.request('/auth/google-drive/start?returnTo=/export');
    const drvState2 = new URL(drvStart2.headers.get('location')!).searchParams.get('state')!;
    const drvFail = await drvApp.request(
      `/auth/google-drive/callback?code=c2&state=${drvState2}`,
    );
    expect(drvFail.status).toBe(302);
    expect(drvFail.headers.get('location')).toBe(
      'http://127.0.0.1:5173/export?oauth=google-drive&status=error',
    );
    expect(drvHandle.db.select().from(syncState).all()).toHaveLength(0);
    expect(onAutoSyncScheduled).not.toHaveBeenCalled();

    // 4. Google Health error= with valid state records needs-reconnect; replayed error= is ignored
    const ghStart = await drvApp.request('/auth/google/start?returnTo=/settings');
    const ghState = new URL(ghStart.headers.get('location')!).searchParams.get('state')!;
    const ghErr = await drvApp.request(
      `/auth/google/callback?error=access_denied&state=${ghState}`,
    );
    expect(ghErr.status).toBe(302);
    expect(ghErr.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=google-health&status=error&reason=access_denied',
    );
    expect(drvHandle.db.select().from(syncState).all()).toHaveLength(1);
    expect(drvHandle.db.select().from(syncState).all()[0]?.source).toBe('google-health');
  });

  it('enforces unified OAuth structural invariants and strict fitbod <-> google isolation', () => {
    const serverSrc = path.resolve(import.meta.dirname, '..');

    const walkTs = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === '__tests__') continue;
          out.push(...walkTs(full));
        } else if (entry.name.endsWith('.ts')) {
          out.push(full);
        }
      }
      return out;
    };

    const fitbodFiles = walkTs(path.join(serverSrc, 'fitbod'));
    const googleFiles = walkTs(path.join(serverSrc, 'google'));
    const allProdFiles = walkTs(serverSrc);

    for (const file of fitbodFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/from\s+['"][^'"]*\/google\//);
    }
    for (const file of googleFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, file).not.toMatch(/from\s+['"][^'"]*\/fitbod\//);
    }

    for (const file of allProdFiles) {
      const text = fs.readFileSync(file, 'utf8');
      expect(text, file).not.toContain('mapGoogleSyncErrorToDriveError');
      expect(text, file).not.toContain('recordGoogleSyncStateIfApplicable');
    }

    expect(fs.existsSync(path.join(serverSrc, 'routes/google-callback.ts'))).toBe(false);
    expect(fs.existsSync(path.join(serverSrc, 'routes/oauth-callback.ts'))).toBe(true);

    const googleOAuthSrc = fs.readFileSync(path.join(serverSrc, 'google/oauth.ts'), 'utf8');
    expect(googleOAuthSrc).not.toMatch(/if\s*\([^)]*===\s*['"]google-health['"]/);
    expect(googleOAuthSrc).not.toMatch(/===\s*['"]google-health['"]\s*\?/);

    const oauthCallbackSrc = fs.readFileSync(
      path.join(serverSrc, 'routes/oauth-callback.ts'),
      'utf8',
    );
    expect(oauthCallbackSrc).not.toMatch(/===\s*['"]google-health['"]/);
  });
});
