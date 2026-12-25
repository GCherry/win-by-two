import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { syncState, workouts } from '../db/schema.js';
import { assertSafeOAuthEndpoint, loadFitbodOAuthConfig } from '../fitbod/config.js';
import {
  buildFitbodAuthUrl,
  discoverFitbodOAuthMetadata,
  exchangeFitbodAuthCode,
  getValidFitbodAccessToken,
  refreshFitbodAccessToken,
} from '../fitbod/oauth.js';
import { PendingOAuthStateStore } from '../shared/oauth-common.js';
import { recordSyncState } from '../shared/sync-state.js';

const handles: Wb2DbHandle[] = [];

function createTestDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Fitbod OAuth 2.1 + PKCE S256 + RFC 8707 + CIMD (unit)', () => {
  it('pins remote OAuth endpoints to HTTPS and rejects non-HTTPS remote URLs', () => {
    expect(assertSafeOAuthEndpoint('https://fitbod-mcp.fitbod.me/mcp', 'MCP')).toBe(
      'https://fitbod-mcp.fitbod.me/mcp',
    );
    expect(() =>
      assertSafeOAuthEndpoint('http://evil.example.com/oauth/token', 'token'),
    ).toThrow(/HTTPS/);
    expect(() =>
      assertSafeOAuthEndpoint('https://user:pass@fitbod-mcp.fitbod.me/mcp', 'MCP'),
    ).toThrow(/credentials/);
    expect(
      assertSafeOAuthEndpoint('http://127.0.0.1:9999/token', 'token', true),
    ).toBe('http://127.0.0.1:9999/token');
  });

  it('allows bracketed IPv6 loopback and preserves fail-closed checks when local endpoints are opted in', () => {
    expect(assertSafeOAuthEndpoint('http://[::1]:9999/token', 'token', true)).toBe(
      'http://[::1]:9999/token',
    );
    expect(assertSafeOAuthEndpoint('http://[0:0:0:0:0:0:0:1]:9999/token', 'token', true)).toBe(
      'http://[::1]:9999/token',
    );
    expect(assertSafeOAuthEndpoint('http://LOCALHOST:9999/token', 'token', true)).toBe(
      'http://localhost:9999/token',
    );

    expect(() => assertSafeOAuthEndpoint('http://[::1]:9999/token', 'token')).toThrow(/HTTPS/);
    expect(() => assertSafeOAuthEndpoint('http://[::1]:9999/token', 'token', false)).toThrow(
      /HTTPS/,
    );
    expect(() =>
      assertSafeOAuthEndpoint('http://user:pass@[::1]:9999/token', 'token', true),
    ).toThrow(/credentials/);
    expect(() => assertSafeOAuthEndpoint('ftp://[::1]:9999/token', 'token', true)).toThrow(
      /HTTPS/,
    );
    expect(() => assertSafeOAuthEndpoint('http://[::2]:9999/token', 'token', true)).toThrow(
      /HTTPS/,
    );
    expect(() => assertSafeOAuthEndpoint('http://[::]:9999/token', 'token', true)).toThrow(
      /HTTPS/,
    );
    expect(() =>
      assertSafeOAuthEndpoint('http://[::ffff:127.0.0.1]:9999/token', 'token', true),
    ).toThrow(/HTTPS/);
    expect(() =>
      assertSafeOAuthEndpoint('http://169.254.169.254/latest', 'token', true),
    ).toThrow(/HTTPS/);
    expect(() =>
      assertSafeOAuthEndpoint('http://evil.example.com/oauth/token', 'token', true),
    ).toThrow(/HTTPS/);
  });

  it('discovers RFC 9728 / RFC 8414 metadata and builds PKCE S256 + RFC 8707 + CIMD auth URL', async () => {
    const config = loadFitbodOAuthConfig();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/.well-known/oauth-protected-resource')) {
        return new Response(
          JSON.stringify({ authorization_servers: ['https://auth.fitbod.me'] }),
          { status: 200 },
        );
      }
      if (url.includes('/.well-known/oauth-authorization-server')) {
        return new Response(
          JSON.stringify({
            authorization_endpoint: 'https://auth.fitbod.me/oauth/authorize',
            token_endpoint: 'https://auth.fitbod.me/oauth/token',
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const metadata = await discoverFitbodOAuthMetadata(config, { fetchFn: fetchMock });
    expect(metadata.authorizationEndpoint).toBe('https://auth.fitbod.me/oauth/authorize');
    expect(metadata.tokenEndpoint).toBe('https://auth.fitbod.me/oauth/token');

    const store = new PendingOAuthStateStore();
    const { url, state } = buildFitbodAuthUrl(config, metadata, store, {
      returnPath: 'https://evil.example/steal',
      nowMs: Date.parse('2026-12-18T12:00:00.000Z'),
    });

    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://auth.fitbod.me/oauth/authorize');
    expect(parsed.searchParams.get('client_id')).toBe(
      'https://gcherry.github.io/win-by-two/oauth-client.json',
    );
    expect(parsed.searchParams.get('redirect_uri')).toBe(
      'http://127.0.0.1:8765/auth/fitbod/callback',
    );
    expect(parsed.searchParams.get('scope')).toBe('workouts:read');
    expect(parsed.searchParams.get('resource')).toBe('https://fitbod-mcp.fitbod.me/mcp');
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');

    const pending = store.consume(state, Date.parse('2026-12-18T12:01:00.000Z'));
    expect(pending).not.toBeNull();
    expect(pending!.returnPath).toBe('/');
    const expectedChallenge = createHash('sha256')
      .update(pending!.codeVerifier)
      .digest('base64url');
    expect(parsed.searchParams.get('code_challenge')).toBe(expectedChallenge);
  });

  it('atomically persists rotating refresh tokens and deduplicates concurrent refreshes', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const config = loadFitbodOAuthConfig({
      explicitConfig: {
        authUri: 'https://auth.fitbod.me/oauth/authorize',
        tokenUri: 'https://auth.fitbod.me/oauth/token',
      },
    });

    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'expired-access',
      refreshToken: 'refresh-v1',
      expiresAt: new Date(nowMs - 5_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs + 5 * 24 * 60 * 60 * 1000).toISOString(),
    });

    let tokenCalls = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      tokenCalls += 1;
      const params = new URLSearchParams(String(init?.body ?? ''));
      expect(params.get('grant_type')).toBe('refresh_token');
      expect(params.get('refresh_token')).toBe('refresh-v1');
      expect(params.get('client_id')).toBe(
        'https://gcherry.github.io/win-by-two/oauth-client.json',
      );
      expect(params.get('resource')).toBe('https://fitbod-mcp.fitbod.me/mcp');

      await new Promise((r) => setTimeout(r, 15));
      return new Response(
        JSON.stringify({
          access_token: 'fresh-access-v2',
          refresh_token: 'refresh-v2-rotated',
          expires_in: 300,
        }),
        { status: 200 },
      );
    });

    const [t1, t2, t3] = await Promise.all([
      getValidFitbodAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(nowMs),
      }),
      getValidFitbodAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(nowMs),
      }),
      getValidFitbodAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(nowMs),
      }),
    ]);

    expect(tokenCalls).toBe(1);
    expect(t1).toBe('fresh-access-v2');
    expect(t2).toBe('fresh-access-v2');
    expect(t3).toBe('fresh-access-v2');

    const stored = getOAuthToken(handle.db, 'fitbod');
    expect(stored?.accessToken).toBe('fresh-access-v2');
    expect(stored?.refreshToken).toBe('refresh-v2-rotated');
    expect(stored?.expiresAt).toBe(new Date(nowMs + 300_000).toISOString());
  });

  it('completes callback, triggers non-blocking auto-sync, flags <= 24h expiry, and preserves cached workouts on disconnect', async () => {
    const handle = createTestDb();
    let nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const scheduled: Promise<unknown>[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'https://auth.fitbod.me/oauth/token') {
        return new Response(
          JSON.stringify({
            access_token: 'fitbod-acc-1',
            refresh_token: 'fitbod-ref-1',
            expires_in: 300,
            refresh_token_expires_in: 7 * 24 * 60 * 60,
            scope: 'workouts:read',
          }),
          { status: 200 },
        );
      }
      return new Response('Unexpected', { status: 404 });
    });

    const app = createApp({
      dbHandle: handle,
      fitbodOAuthConfig: {
        authUri: 'https://auth.fitbod.me/oauth/authorize',
        tokenUri: 'https://auth.fitbod.me/oauth/token',
      },
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
      onAutoSyncScheduled: (p) => scheduled.push(p),
      fitbodMcpClientFactory: async () => ({
        callTool: async (name) => {
          if (name === 'get_workout_history') return { data: [], meta: {} };
          if (name === 'get_personal_records') return { records: [] };
          if (name === 'get_muscle_group_balance') return { groups: [] };
          if (name === 'get_muscle_strength_scores') {
            return { summary: { overall_strength: 74, muscle_group_data: [] } };
          }
          return {};
        },
        close: async () => undefined,
      }),
    });

    const startRes = await app.request('/auth/fitbod/start?returnTo=/settings');
    expect(startRes.status).toBe(302);
    const location = startRes.headers.get('location')!;
    const state = new URL(location).searchParams.get('state')!;
    expect(state).toBeTruthy();

    const callbackRes = await app.request(`/auth/fitbod/callback?code=abc123&state=${state}`);
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=connected',
    );
    expect(scheduled).toHaveLength(1);
    await Promise.all(scheduled);

    // Advance to 6.5 days later -> expiringSoon <= 24h
    nowMs += 6.5 * 24 * 60 * 60 * 1000;
    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as {
      sources: Array<{ source: string; state: string; expiringSoon?: boolean }>;
    };
    const fitbodStatus = health.sources.find((s) => s.source === 'fitbod')!;
    expect(fitbodStatus.state).toBe('connected');
    expect(fitbodStatus.expiringSoon).toBe(true);

    // Seed a cached workout and verify Disconnect retains it
    handle.db
      .insert(workouts)
      .values({
        id: 'fitbod:w-cached',
        externalId: 'w-cached',
        startedAt: '2026-12-18T10:00:00.000Z',
        endedAt: '2026-12-18T10:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 3500,
        muscleGroupsJson: '["chest"]',
        rawJson: '{}',
        createdAt: '2026-12-18T12:00:00.000Z',
        updatedAt: '2026-12-18T12:00:00.000Z',
      })
      .run();

    const disconnectRes = await app.request('/auth/fitbod/disconnect', { method: 'POST' });
    expect(disconnectRes.status).toBe(200);
    expect(getOAuthToken(handle.db, 'fitbod')).toBeNull();
    expect(handle.db.select().from(workouts).all()).toHaveLength(1);
  });

  it('blocks cross-site/cross-origin mutating requests and non-JSON sync payloads (CSRF & Content-Type guard)', async () => {
    const handle = createTestDb();
    const app = createApp({ dbHandle: handle });

    const crossSite = await app.request('/auth/fitbod/disconnect', {
      method: 'POST',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(crossSite.status).toBe(403);

    const crossOrigin = await app.request('/api/sync', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
    });
    expect(crossOrigin.status).toBe(403);

    const badContentType = await app.request('/api/sync/fitbod', {
      method: 'POST',
      headers: {
        Origin: 'http://127.0.0.1:5173',
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ mode: 'full' }),
    });
    expect(badContentType.status).toBe(415);

    const allowedOrigin = await app.request('/api/sync', {
      method: 'POST',
      headers: { Origin: 'http://127.0.0.1:5173' },
    });
    expect(allowedOrigin.status).toBe(200);
  });

  it('caches RFC 9728 / RFC 8414 discovery metadata per fetchFn for 1h TTL and isolates distinct fetch mocks', async () => {
    const config = loadFitbodOAuthConfig();
    let nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const makeFetch = (authBase: string) =>
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/.well-known/oauth-protected-resource')) {
          return new Response(JSON.stringify({ authorization_servers: [authBase] }), {
            status: 200,
          });
        }
        if (url.includes('/.well-known/oauth-authorization-server')) {
          return new Response(
            JSON.stringify({
              issuer: authBase,
              authorization_endpoint: `${authBase}/oauth/authorize`,
              token_endpoint: `${authBase}/oauth/token`,
              authorization_response_iss_parameter_supported: true,
            }),
            { status: 200 },
          );
        }
        return new Response('Not found', { status: 404 });
      });

    const fetchA = makeFetch('https://auth-a.fitbod.me');
    const fetchB = makeFetch('https://auth-b.fitbod.me');

    const firstA = await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchA,
      now: () => new Date(nowMs),
    });
    expect(firstA.issuer).toBe('https://auth-a.fitbod.me');
    expect(firstA.authorizationResponseIssParameterSupported).toBe(true);
    expect(fetchA).toHaveBeenCalledTimes(2);

    // Cache hit within 1h TTL
    nowMs += 30 * 60 * 1000;
    const secondA = await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchA,
      now: () => new Date(nowMs),
    });
    expect(secondA.authorizationEndpoint).toBe('https://auth-a.fitbod.me/oauth/authorize');
    expect(fetchA).toHaveBeenCalledTimes(2);

    // Distinct fetchFn reference must NOT share cached entry
    const firstB = await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchB,
      now: () => new Date(nowMs),
    });
    expect(firstB.issuer).toBe('https://auth-b.fitbod.me');
    expect(fetchB).toHaveBeenCalledTimes(2);

    // After 1h TTL expires, re-discovers
    nowMs += 31 * 60 * 1000;
    await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchA,
      now: () => new Date(nowMs),
    });
    expect(fetchA).toHaveBeenCalledTimes(4);
  });

  it('stores null refreshTokenExpiresAt when omitted, clears stale expiry on rotation, and invalidates discovery cache on token error', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    const config = loadFitbodOAuthConfig();

    let discoveryCalls = 0;
    let shouldFailRefresh = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/.well-known/oauth-protected-resource')) {
        discoveryCalls += 1;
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
          }),
          { status: 200 },
        );
      }
      if (url === 'https://auth.fitbod.me/oauth/token') {
        if (shouldFailRefresh) {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        return new Response(
          JSON.stringify({
            access_token: 'acc-no-refresh-exp',
            refresh_token: 'ref-no-refresh-exp',
            expires_in: 300,
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const metadata = await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
    });
    expect(discoveryCalls).toBe(1);

    const store = new PendingOAuthStateStore();
    const { state } = buildFitbodAuthUrl(config, metadata, store, { nowMs });
    const pending = store.consume(state, nowMs)!;

    await exchangeFitbodAuthCode(
      handle.db,
      config,
      metadata,
      { code: 'code-1', pending },
      { fetchFn: fetchMock, now: () => new Date(nowMs) },
    );
    expect(getOAuthToken(handle.db, 'fitbod')?.refreshTokenExpiresAt).toBeNull();

    // Seed stale refreshTokenExpiresAt and rotate refresh token without refresh_token_expires_in
    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'acc-old',
      refreshToken: 'ref-old',
      expiresAt: new Date(nowMs - 10_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs + 24 * 60 * 60 * 1000).toISOString(),
    });
    const rotated = await refreshFitbodAccessToken(handle.db, config, {
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
      force: true,
    });
    expect(rotated.refreshToken).toBe('ref-no-refresh-exp');
    expect(rotated.refreshTokenExpiresAt).toBeNull();
    expect(discoveryCalls).toBe(1); // Reused cached discovery metadata

    // Token error invalidates cached discovery metadata
    shouldFailRefresh = true;
    await expect(
      refreshFitbodAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(nowMs),
        force: true,
      }),
    ).rejects.toMatchObject({ code: 'auth_revoked', requiresReconnect: true });

    await discoverFitbodOAuthMetadata(config, {
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
    });
    expect(discoveryCalls).toBe(2);
  });

  it('attempts real refresh even past local refreshTokenExpiresAt and clears stale token_expired on success', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-25T12:00:00.000Z');
    const config = loadFitbodOAuthConfig({
      explicitConfig: {
        authUri: 'https://auth.fitbod.me/oauth/authorize',
        tokenUri: 'https://auth.fitbod.me/oauth/token',
      },
    });

    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'acc-stale',
      refreshToken: 'ref-still-valid-upstream',
      expiresAt: new Date(nowMs - 60_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs - 3_600_000).toISOString(),
    });
    recordSyncState(handle.db, 'fitbod', {
      status: 'needs-reconnect',
      lastErrorCode: 'token_expired',
      lastErrorMessage: 'Token expired — Reconnect required',
      updatedAt: new Date(nowMs - 60_000).toISOString(),
    });

    const okFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          access_token: 'acc-recovered',
          refresh_token: 'ref-rotated-2',
          expires_in: 300,
        }),
        { status: 200 },
      ),
    );
    const recovered = await getValidFitbodAccessToken(handle.db, config, {
      fetchFn: okFetch,
      now: () => new Date(nowMs),
    });
    expect(recovered).toBe('acc-recovered');
    expect(okFetch).toHaveBeenCalledTimes(1);
    const stateAfterOk = handle.db.select().from(syncState).all()[0]!;
    expect(stateAfterOk.status).toBe('connected');
    expect(stateAfterOk.lastErrorCode).toBeNull();
    expect(stateAfterOk.lastErrorMessage).toBeNull();

    // When upstream actually rejects refresh, transitions cleanly to needs-reconnect
    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'acc-stale-2',
      refreshToken: 'ref-dead',
      expiresAt: new Date(nowMs - 60_000).toISOString(),
      refreshTokenExpiresAt: new Date(nowMs - 3_600_000).toISOString(),
    });
    const deadFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }),
    );
    await expect(
      getValidFitbodAccessToken(handle.db, config, {
        fetchFn: deadFetch,
        now: () => new Date(nowMs),
      }),
    ).rejects.toMatchObject({ code: 'auth_revoked', requiresReconnect: true });
    expect(handle.db.select().from(syncState).all()[0]?.status).toBe('needs-reconnect');
  });

  it('validates RFC 9207 iss fail-closed on /auth/fitbod/callback before exchanging the auth code', async () => {
    const handle = createTestDb();
    const nowMs = Date.parse('2026-12-18T12:00:00.000Z');
    let tokenCalls = 0;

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
      if (url === 'https://auth.fitbod.me/oauth/token') {
        tokenCalls += 1;
        return new Response(
          JSON.stringify({ access_token: 'fitbod-ok', refresh_token: 'fitbod-ref', expires_in: 300 }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const app = createApp({
      dbHandle: handle,
      fetchFn: fetchMock,
      now: () => new Date(nowMs),
      onAutoSyncScheduled: () => undefined,
      fitbodMcpClientFactory: async () => ({
        listTools: async () => [],
        callTool: async () => ({ data: [], meta: {} }),
        close: async () => undefined,
      }),
    });

    // 1. Mismatched iss rejected before code exchange
    const start1 = await app.request('/auth/fitbod/start?returnTo=/settings');
    const state1 = new URL(start1.headers.get('location')!).searchParams.get('state')!;
    const badIssRes = await app.request(
      `/auth/fitbod/callback?code=c1&state=${state1}&iss=${encodeURIComponent('https://evil.example')}`,
    );
    expect(badIssRes.status).toBe(302);
    expect(badIssRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=error&reason=invalid_issuer',
    );
    expect(tokenCalls).toBe(0);

    // 2. Missing iss rejected when server advertises authorization_response_iss_parameter_supported
    const start2 = await app.request('/auth/fitbod/start?returnTo=/settings');
    const state2 = new URL(start2.headers.get('location')!).searchParams.get('state')!;
    const missingIssRes = await app.request(`/auth/fitbod/callback?code=c2&state=${state2}`);
    expect(missingIssRes.status).toBe(302);
    expect(missingIssRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=error&reason=invalid_issuer',
    );
    expect(tokenCalls).toBe(0);

    // 2b. Duplicate iss rejected per RFC 9207 §2.4
    const start2b = await app.request('/auth/fitbod/start?returnTo=/settings');
    const state2b = new URL(start2b.headers.get('location')!).searchParams.get('state')!;
    const dupIssRes = await app.request(
      `/auth/fitbod/callback?code=c2b&state=${state2b}&iss=${encodeURIComponent('https://auth.fitbod.me')}&iss=${encodeURIComponent('https://evil.example')}`,
    );
    expect(dupIssRes.status).toBe(302);
    expect(dupIssRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=error&reason=invalid_issuer',
    );
    expect(tokenCalls).toBe(0);

    // 3. Exact matching iss succeeds
    const start3 = await app.request('/auth/fitbod/start?returnTo=/settings');
    const state3 = new URL(start3.headers.get('location')!).searchParams.get('state')!;
    const goodIssRes = await app.request(
      `/auth/fitbod/callback?code=c3&state=${state3}&iss=${encodeURIComponent('https://auth.fitbod.me')}`,
    );
    expect(goodIssRes.status).toBe(302);
    expect(goodIssRes.headers.get('location')).toBe(
      'http://127.0.0.1:5173/settings?oauth=fitbod&status=connected',
    );
    expect(tokenCalls).toBe(1);
  });
});
