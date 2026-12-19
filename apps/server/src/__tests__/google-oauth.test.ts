import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HealthResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { dailyHealthMetrics } from '../db/schema.js';
import { GOOGLE_HEALTH_SCOPES, loadGoogleOAuthConfig } from '../google/config.js';
import { getValidGoogleAccessToken } from '../google/oauth.js';

const TEST_CONFIG = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
  webAppUrl: 'http://127.0.0.1:5173',
};

describe('Google OAuth config, loopback flow, refresh, expiry, and disconnect', () => {
  const handles: Wb2DbHandle[] = [];
  const tempDirs: string[] = [];

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()!.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeDb() {
    const handle = createDb(':memory:');
    handles.push(handle);
    return handle;
  }

  it('loads OAuth credentials from client_secret.json (installed) or .env without leaking secrets', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-oauth-cfg-'));
    tempDirs.push(dir);

    fs.writeFileSync(
      path.join(dir, 'client_secret.json'),
      JSON.stringify({
        installed: {
          client_id: 'file-client-id',
          client_secret: 'file-client-secret',
          auth_uri: 'https://evil.example/auth',
          token_uri: 'https://evil.example/token',
        },
      }),
    );

    const fromFile = loadGoogleOAuthConfig({ repoRoot: dir, env: {} });
    expect(fromFile?.clientId).toBe('file-client-id');
    expect(fromFile?.clientSecret).toBe('file-client-secret');
    expect(fromFile?.authUri).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(fromFile?.tokenUri).toBe('https://oauth2.googleapis.com/token');

    fs.writeFileSync(
      path.join(dir, '.env'),
      'GOOGLE_CLIENT_ID=dotenv-client-id\nGOOGLE_CLIENT_SECRET=dotenv-client-secret\n',
    );
    const fromDotEnv = loadGoogleOAuthConfig({ repoRoot: dir, env: {} });
    expect(fromDotEnv?.clientId).toBe('dotenv-client-id');
    expect(fromDotEnv?.clientSecret).toBe('dotenv-client-secret');
  });

  it('runs /auth/google/start -> /auth/google/callback with PKCE, persists tokens atomically, triggers auto-sync, and rejects replayed state', async () => {
    const dbHandle = makeDb();
    const fixedNow = new Date('2026-12-15T12:00:00.000Z');
    const scheduledSyncs: Promise<unknown>[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'ya29.test-access',
            refresh_token: '1//test-refresh',
            expires_in: 3599,
            refresh_token_expires_in: 604799,
            scope: GOOGLE_HEALTH_SCOPES.join(' '),
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes(':dailyRollUp')) {
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 });
      }
      if (url.includes(':reconcile')) {
        return new Response(
          JSON.stringify({ dataPoints: [], nextSyncToken: 'tok-initial' }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp({
      dbHandle,
      googleOAuthConfig: TEST_CONFIG,
      fetchFn: fetchMock as typeof fetch,
      now: () => fixedNow,
      sleep: async () => {},
      onAutoSyncScheduled: (p) => scheduledSyncs.push(p),
    });

    const startRes = await app.request('/auth/google/start?returnTo=/settings');
    expect(startRes.status).toBe(302);
    const location = startRes.headers.get('location')!;
    const authUrl = new URL(location);
    expect(authUrl.origin).toBe('https://accounts.google.com');
    expect(authUrl.searchParams.get('access_type')).toBe('offline');
    expect(authUrl.searchParams.get('prompt')).toBe('consent');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authUrl.searchParams.get('code_challenge')).toBeTruthy();

    const grantedScopes = authUrl.searchParams.get('scope')!.split(' ');
    for (const scope of GOOGLE_HEALTH_SCOPES) {
      expect(grantedScopes).toContain(scope);
    }
    expect(
      grantedScopes.every((scope) =>
        scope.startsWith('https://www.googleapis.com/auth/googlehealth.'),
      ),
    ).toBe(true);
    expect(grantedScopes).not.toContain('https://www.googleapis.com/auth/drive.file');
    expect(authUrl.searchParams.get('include_granted_scopes')).toBeNull();

    const state = authUrl.searchParams.get('state')!;
    const callbackRes = await app.request(
      `/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=google-health&status=connected',
    );

    // Wait for automatic post-callback sync to finish
    expect(scheduledSyncs).toHaveLength(1);
    await Promise.all(scheduledSyncs);

    const savedToken = getOAuthToken(dbHandle.db, 'google-health');
    expect(savedToken?.accessToken).toBe('ya29.test-access');
    expect(savedToken?.refreshToken).toBe('1//test-refresh');
    expect(savedToken?.refreshTokenExpiresAt).toBe(
      new Date(fixedNow.getTime() + 604799 * 1000).toISOString(),
    );

    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as HealthResponse;
    const googleStatus = health.sources.find((s) => s.source === 'google-health')!;
    expect(googleStatus.state).toBe('connected');
    expect(googleStatus.lastSyncedAt).toBe(fixedNow.toISOString());
    expect(googleStatus.expiringSoon).toBe(false);
    expect(googleStatus.oauthConfigured).toBe(true);

    // Replaying the same state must redirect with error and NOT corrupt the connected session
    const replayRes = await app.request(
      `/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
    );
    expect(replayRes.status).toBe(302);
    expect(replayRes.headers.get('location')).toContain('status=error');

    // Unauthenticated ?error=access_denied without valid state must NOT clobber connected state
    const spoofedErrorRes = await app.request('/auth/google/callback?error=access_denied');
    expect(spoofedErrorRes.status).toBe(302);
    expect(spoofedErrorRes.headers.get('location')).toContain('status=error');

    const healthAfterRes = await app.request('/api/health');
    const healthAfter = (await healthAfterRes.json()) as HealthResponse;
    expect(healthAfter.sources.find((s) => s.source === 'google-health')?.state).toBe('connected');
  });

  it('surfaces proactive <= 24h expiry badge and elevates expired refresh tokens to needs-reconnect', async () => {
    const dbHandle = makeDb();
    let currentNow = new Date('2026-12-15T12:00:00.000Z');
    const app = createApp({
      dbHandle,
      googleOAuthConfig: TEST_CONFIG,
      now: () => currentNow,
    });

    // Token expires in 12 hours -> expiringSoon = true
    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.valid',
      refreshToken: '1//refresh',
      expiresAt: '2026-12-15T13:00:00.000Z',
      refreshTokenExpiresAt: '2026-12-16T00:00:00.000Z',
    });

    const soonRes = await app.request('/api/health');
    const soonBody = (await soonRes.json()) as HealthResponse;
    const soonGoogle = soonBody.sources.find((s) => s.source === 'google-health')!;
    expect(soonGoogle.state).toBe('connected');
    expect(soonGoogle.expiringSoon).toBe(true);

    // Advance clock past refresh_token_expires_at -> needs-reconnect + token_expired
    currentNow = new Date('2026-12-16T00:01:00.000Z');
    const expiredRes = await app.request('/api/health');
    const expiredBody = (await expiredRes.json()) as HealthResponse;
    const expiredGoogle = expiredBody.sources.find((s) => s.source === 'google-health')!;
    expect(expiredGoogle.state).toBe('needs-reconnect');
    expect(expiredGoogle.errorCode).toBe('token_expired');
    expect(expiredGoogle.detail).toContain('Token expired');
    expect(expiredGoogle.expiringSoon).toBe(false);
  });

  it('refreshes expired access tokens atomically and classifies invalid_grant as auth_revoked', async () => {
    const dbHandle = makeDb();
    const fixedNow = new Date('2026-12-15T12:00:00.000Z');
    const fullConfig = loadGoogleOAuthConfig({ explicitConfig: TEST_CONFIG })!;

    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.stale',
      refreshToken: '1//refresh-old',
      expiresAt: '2026-12-15T11:55:00.000Z',
      refreshTokenExpiresAt: '2026-12-20T12:00:00.000Z',
    });

    const refreshFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          access_token: 'ya29.fresh',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200 },
      ),
    );

    const freshToken = await getValidGoogleAccessToken(dbHandle.db, fullConfig, {
      fetchFn: refreshFetch as typeof fetch,
      now: () => fixedNow,
    });
    expect(freshToken).toBe('ya29.fresh');
    expect(getOAuthToken(dbHandle.db, 'google-health')?.refreshToken).toBe('1//refresh-old');

    // Now expire access token again and simulate 400 invalid_grant
    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.stale-again',
      refreshToken: '1//refresh-revoked',
      expiresAt: '2026-12-15T11:55:00.000Z',
      refreshTokenExpiresAt: '2026-12-20T12:00:00.000Z',
    });

    const revokedFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );

    await expect(
      getValidGoogleAccessToken(dbHandle.db, fullConfig, {
        fetchFn: revokedFetch as typeof fetch,
        now: () => fixedNow,
      }),
    ).rejects.toMatchObject({
      code: 'auth_revoked',
      requiresReconnect: true,
    });
  });

  it('disconnects Google Health by clearing tokens and sync_state while preserving cached SQLite health metrics', async () => {
    const dbHandle = makeDb();
    const fixedNow = new Date('2026-12-15T12:00:00.000Z');
    const revokeSpy = vi.fn(async () => new Response('', { status: 200 }));

    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.active',
      refreshToken: '1//active-refresh',
      expiresAt: '2026-12-15T13:00:00.000Z',
      refreshTokenExpiresAt: '2026-12-22T12:00:00.000Z',
    });

    dbHandle.db
      .insert(dailyHealthMetrics)
      .values({
        date: '2026-12-15',
        steps: 9420,
        activeZoneMinutes: 42,
        caloriesKcal: 2350,
        restingHeartRateBpm: 58,
        hrvMs: 49,
        rawJson: '{}',
        updatedAt: fixedNow.toISOString(),
      })
      .run();

    const app = createApp({
      dbHandle,
      googleOAuthConfig: TEST_CONFIG,
      fetchFn: revokeSpy as typeof fetch,
      now: () => fixedNow,
    });

    const disconnectRes = await app.request('/auth/google/disconnect', { method: 'POST' });
    expect(disconnectRes.status).toBe(200);
    const status = await disconnectRes.json();
    expect(status.state).toBe('disconnected');
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(getOAuthToken(dbHandle.db, 'google-health')).toBeNull();

    // Cached SQLite health rows remain intact per Wave 0 decision
    const cachedRows = dbHandle.db.select().from(dailyHealthMetrics).all();
    expect(cachedRows).toHaveLength(1);
    expect(cachedRows[0]?.steps).toBe(9420);
  });
});
