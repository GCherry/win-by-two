import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { pelotonWorkouts, syncState } from '../db/schema.js';
import { loadPelotonConfig } from '../peloton/config.js';
import {
  connectPelotonWithPassword,
  connectPelotonWithToken,
  disconnectPeloton,
  getPelotonConnectionStatus,
  getValidPelotonAccessToken,
} from '../peloton/oauth.js';

const FIXED_NOW_ISO = '2026-12-30T18:00:00.000Z';
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);
const FIXED_EXP_SEC = Math.floor((FIXED_NOW_MS + 48 * 3600 * 1000) / 1000);

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

const handles: Wb2DbHandle[] = [];

function makeDb(): Wb2DbHandle {
  const h = createDb(':memory:');
  handles.push(h);
  return h;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Peloton Auth0 dual-mode OAuth lifecycle & security contracts', () => {
  it('exchanges email/password via JSON POST, stores only tokens, and never persists or echoes the password', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const secretPassword = 'super-secret-password-xyz-999';
    const jwt = makeJwt({
      sub: 'auth0|123',
      'http://onepeloton.com/user_id': 'pel-user-1',
      exp: FIXED_EXP_SEC,
    });

    let capturedBody = '';
    let capturedContentType = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === config.tokenUrl) {
        capturedContentType = new Headers(init?.headers).get('content-type') ?? '';
        capturedBody = String(init?.body ?? '');
        return new Response(
          JSON.stringify({
            access_token: jwt,
            refresh_token: 'pel-refresh-1',
            token_type: 'Bearer',
            expires_in: 172_800,
            scope: 'openid offline_access',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Unexpected URL', { status: 500 });
    });

    const status = await connectPelotonWithPassword(
      handle.db,
      config,
      { username: 'rider@example.com', password: secretPassword },
      { fetchFn: fetchMock, now: () => new Date(FIXED_NOW_ISO) },
    );

    expect(status.state).toBe('connected');
    expect(status.hasRefreshToken).toBe(true);
    expect(capturedContentType).toContain('application/json');
    expect(JSON.parse(capturedBody)).toMatchObject({
      grant_type: 'password',
      client_id: config.clientId,
      scope: 'openid offline_access',
      username: 'rider@example.com',
      password: secretPassword,
    });

    const storedToken = getOAuthToken(handle.db, 'peloton');
    expect(storedToken?.accessToken).toBe(jwt);
    expect(storedToken?.refreshToken).toBe('pel-refresh-1');
    expect(JSON.stringify(storedToken)).not.toContain(secretPassword);
    expect(JSON.stringify(status)).not.toContain(secretPassword);
    expect(JSON.stringify(handle.db.select().from(syncState).all())).not.toContain(secretPassword);
  });

  it('classifies mfa_required, wrong credentials, 429/1015, and 5xx cleanly without leaking password or raw upstream body', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const pw = 'never-leak-me-password';

    const mfaFetch = vi.fn(async () =>
      new Response(JSON.stringify({ error: 'mfa_required', error_description: `bad ${pw}` }), {
        status: 403,
      }),
    );
    await expect(
      connectPelotonWithPassword(
        handle.db,
        config,
        { username: 'a@b.com', password: pw },
        { fetchFn: mfaFetch, now: () => new Date(FIXED_NOW_ISO) },
      ),
    ).rejects.toMatchObject({
      code: 'mfa_required',
      requiresReconnect: false,
    });

    const badCredsFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ error: 'invalid_grant', error_description: 'Wrong email or password.' }),
        { status: 403 },
      ),
    );
    await expect(
      connectPelotonWithPassword(
        handle.db,
        config,
        { username: 'a@b.com', password: pw },
        { fetchFn: badCredsFetch, now: () => new Date(FIXED_NOW_ISO) },
      ),
    ).rejects.toMatchObject({
      code: 'invalid_credentials',
    });

    const cf1015Fetch = vi.fn(async () =>
      new Response('error code: 1015', { status: 429, headers: { 'Retry-After': '12' } }),
    );
    await expect(
      connectPelotonWithPassword(
        handle.db,
        config,
        { username: 'a@b.com', password: pw },
        { fetchFn: cf1015Fetch, now: () => new Date(FIXED_NOW_ISO) },
      ),
    ).rejects.toMatchObject({
      code: 'rate_limited',
      retryable: true,
      retryAfterMs: 12_000,
    });

    const err500Fetch = vi.fn(async () =>
      new Response(`upstream stack ${pw}`, { status: 502 }),
    );
    try {
      await connectPelotonWithPassword(
        handle.db,
        config,
        { username: 'a@b.com', password: pw },
        { fetchFn: err500Fetch, now: () => new Date(FIXED_NOW_ISO) },
      );
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(String((err as Error).message)).not.toContain(pw);
      expect(JSON.stringify(err)).not.toContain(pw);
    }
  });

  it('preserves reusable refresh_token when omitted on refresh and deduplicates concurrent 401 refreshes', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const staleJwt = makeJwt({
      'http://onepeloton.com/user_id': 'pel-u1',
      exp: Math.floor((FIXED_NOW_MS - 60_000) / 1000),
    });
    const freshJwt = makeJwt({
      'http://onepeloton.com/user_id': 'pel-u1',
      exp: FIXED_EXP_SEC,
    });

    upsertOAuthToken(handle.db, {
      source: 'peloton',
      accessToken: staleJwt,
      refreshToken: 'reusable-refresh-keep',
      expiresAt: new Date(FIXED_NOW_MS - 60_000).toISOString(),
    });

    let refreshCalls = 0;
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      refreshCalls += 1;
      expect(new Headers(init?.headers).get('content-type')).toContain('application/json');
      await new Promise((resolve) => setTimeout(resolve, 15));
      return new Response(
        JSON.stringify({
          access_token: freshJwt,
          expires_in: 172_800,
          // intentionally omit refresh_token to assert preservation
        }),
        { status: 200 },
      );
    });

    const [t1, t2] = await Promise.all([
      getValidPelotonAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(FIXED_NOW_ISO),
        forceRefresh: true,
        staleAccessToken: staleJwt,
      }),
      getValidPelotonAccessToken(handle.db, config, {
        fetchFn: fetchMock,
        now: () => new Date(FIXED_NOW_ISO),
        forceRefresh: true,
        staleAccessToken: staleJwt,
      }),
    ]);

    expect(refreshCalls).toBe(1);
    expect(t1).toBe(freshJwt);
    expect(t2).toBe(freshJwt);
    expect(getOAuthToken(handle.db, 'peloton')?.refreshToken).toBe('reusable-refresh-keep');
  });

  it('verifies pasted Bearer access_token and refresh_token against /api/me and rejects invalid tokens', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();
    const bearerJwt = makeJwt({
      'http://onepeloton.com/user_id': 'pel-u2',
      exp: FIXED_EXP_SEC,
    });

    const okMeFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${config.apiBaseUrl}/api/me`) {
        expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${bearerJwt}`);
        expect(new Headers(init?.headers).get('peloton-platform')).toBe('web');
        return new Response(JSON.stringify({ id: 'pel-u2', username: 'test_rider' }), {
          status: 200,
        });
      }
      return new Response('Not found', { status: 404 });
    });

    const connected = await connectPelotonWithToken(
      handle.db,
      config,
      { token: `Bearer ${bearerJwt}`, tokenKind: 'access_token' },
      { fetchFn: okMeFetch, now: () => new Date(FIXED_NOW_ISO) },
    );
    expect(connected.state).toBe('connected');
    expect(connected.hasRefreshToken).toBe(false);
    expect(getOAuthToken(handle.db, 'peloton')?.refreshToken).toBeNull();

    const badMeFetch = vi.fn(async () => new Response('Unauthorized', { status: 401 }));
    await expect(
      connectPelotonWithToken(
        handle.db,
        config,
        { token: 'bad-token-value', tokenKind: 'access_token' },
        { fetchFn: badMeFetch, now: () => new Date(FIXED_NOW_ISO) },
      ),
    ).rejects.toMatchObject({
      code: 'token_expired',
    });
  });

  it('calls best-effort JSON revoke on Disconnect without failing locally and preserves cached peloton_workouts', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();

    upsertOAuthToken(handle.db, {
      source: 'peloton',
      accessToken: 'pel-acc',
      refreshToken: 'pel-ref',
      expiresAt: new Date(FIXED_NOW_MS + 3600_000).toISOString(),
    });
    handle.db
      .insert(pelotonWorkouts)
      .values({
        id: 'peloton:keep-1',
        externalId: 'keep-1',
        discipline: 'cycling',
        startedAt: '2026-12-29T12:00:00.000Z',
        endedAt: '2026-12-29T12:30:00.000Z',
        durationSec: 1800,
        rawJson: '{}',
        createdAt: FIXED_NOW_ISO,
        updatedAt: FIXED_NOW_ISO,
      })
      .run();

    let revokeContentType = '';
    const revokeFailFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === config.revokeUrl) {
        revokeContentType = new Headers(init?.headers).get('content-type') ?? '';
        throw new Error('network down');
      }
      return new Response('', { status: 500 });
    });

    const status = await disconnectPeloton(handle.db, config, {
      fetchFn: revokeFailFetch,
      now: () => new Date(FIXED_NOW_ISO),
    });

    expect(revokeContentType).toContain('application/json');
    expect(status.state).toBe('disconnected');
    expect(status.cachedWorkoutsCount).toBe(1);
    expect(getOAuthToken(handle.db, 'peloton')).toBeNull();
    expect(getPelotonConnectionStatus(handle.db, { nowMs: FIXED_NOW_MS }).cachedWorkoutsCount).toBe(1);
  });

  it('classifies HTTP 403 unauthorized_client and plain 403 during refresh as upstream_error without forcing reconnect', async () => {
    const handle = makeDb();
    const config = loadPelotonConfig();

    upsertOAuthToken(handle.db, {
      source: 'peloton',
      accessToken: 'expired-acc',
      refreshToken: 'pel-ref-valid',
      expiresAt: new Date(FIXED_NOW_MS - 60_000).toISOString(),
    });

    const unauthorizedClientFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ error: 'unauthorized_client' }), { status: 403 }),
    );
    await expect(
      getValidPelotonAccessToken(handle.db, config, {
        fetchFn: unauthorizedClientFetch,
        now: () => new Date(FIXED_NOW_ISO),
      }),
    ).rejects.toMatchObject({
      code: 'upstream_error',
      requiresReconnect: false,
    });

    const waf403Fetch = vi.fn(async () => new Response('Forbidden', { status: 403 }));
    await expect(
      getValidPelotonAccessToken(handle.db, config, {
        fetchFn: waf403Fetch,
        now: () => new Date(FIXED_NOW_ISO),
      }),
    ).rejects.toMatchObject({
      code: 'upstream_error',
      requiresReconnect: false,
    });
  });
});
