import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { workouts } from '../db/schema.js';
import type { FitbodMcpClient } from '../fitbod/client.js';
import { loadFitbodOAuthConfig } from '../fitbod/config.js';
import { disconnectFitbod } from '../fitbod/oauth.js';
import { syncFitbod } from '../fitbod/sync.js';
import { loadGoogleOAuthConfig } from '../google/config.js';
import { mapSyncErrorCodeToHttpStatus } from '../shared/http-errors.js';
import { assertSafeOAuthEndpoint } from '../shared/oauth-common.js';

const handles: Wb2DbHandle[] = [];
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeMemoryDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

function makeMockFitbodClient(
  onHistoryCall: () => Promise<unknown>,
): FitbodMcpClient {
  return {
    listTools: async () => [],
    callTool: async (name) => {
      if (name === 'get_workout_history') {
        return onHistoryCall();
      }
      if (name === 'get_personal_records') return { records: [] };
      if (name === 'get_muscle_group_balance') return { groups: [] };
      if (name === 'get_muscle_strength_scores') {
        return { summary: { overall_strength: 70, muscle_group_data: [] } };
      }
      return {};
    },
    close: async () => undefined,
  };
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('OAuth, sync, config, and POSIX DB parity contracts', () => {
  it('loads .env and PORT in loadFitbodOAuthConfig with explicit env taking precedence', () => {
    const dir = makeTempDir('wb2-fitbod-env-');
    fs.writeFileSync(
      path.join(dir, '.env'),
      [
        'PORT=9123',
        'FITBOD_MCP_URL=https://custom-mcp.example.com/mcp',
        'FITBOD_CLIENT_ID=https://custom.example.com/client.json',
        'FITBOD_OAUTH_SCOPE="workouts:read custom:scope"',
        'WB2_WEB_URL=http://127.0.0.1:5179/',
      ].join('\n'),
    );

    const fromDotEnv = loadFitbodOAuthConfig({
      repoRoot: dir,
      env: {},
    });

    expect(fromDotEnv.mcpUrl).toBe('https://custom-mcp.example.com/mcp');
    expect(fromDotEnv.clientId).toBe('https://custom.example.com/client.json');
    expect(fromDotEnv.scope).toBe('workouts:read custom:scope');
    expect(fromDotEnv.webAppUrl).toBe('http://127.0.0.1:5179');
    expect(fromDotEnv.redirectUri).toBe('http://127.0.0.1:9123/auth/fitbod/callback');

    const overriddenPort = loadFitbodOAuthConfig({
      repoRoot: dir,
      env: { PORT: '9999' },
    });
    expect(overriddenPort.redirectUri).toBe('http://127.0.0.1:9999/auth/fitbod/callback');
  });

  it('discovers revocationEndpoint best-effort in disconnectFitbod while preserving cached workouts', async () => {
    const handle = makeMemoryDb();
    const config = loadFitbodOAuthConfig({ env: {} });
    const nowIso = '2026-12-21T12:00:00.000Z';

    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'fb-access-1',
      refreshToken: 'fb-refresh-1',
      expiresAt: '2026-12-21T12:05:00.000Z',
      refreshTokenExpiresAt: '2026-12-28T12:00:00.000Z',
    });

    handle.db
      .insert(workouts)
      .values({
        id: 'fitbod:w-keep',
        externalId: 'w-keep',
        startedAt: '2026-12-20T10:00:00.000Z',
        endedAt: '2026-12-20T10:45:00.000Z',
        durationSec: 2700,
        totalVolumeKg: 4000,
        muscleGroupsJson: '["chest"]',
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    const revokeCalls: Array<{ url: string; body: URLSearchParams }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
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
            revocation_endpoint: 'https://auth.fitbod.me/oauth/revoke',
          }),
          { status: 200 },
        );
      }
      if (url === 'https://auth.fitbod.me/oauth/revoke' && init?.method === 'POST') {
        revokeCalls.push({
          url,
          body: new URLSearchParams(String(init.body ?? '')),
        });
        return new Response('', { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    });

    const status = await disconnectFitbod(handle.db, config, {
      fetchFn: fetchMock,
      now: () => new Date(nowIso),
    });

    expect(status.state).toBe('disconnected');
    expect(revokeCalls).toHaveLength(1);
    expect(revokeCalls[0]!.url).toBe('https://auth.fitbod.me/oauth/revoke');
    expect(revokeCalls[0]!.body.get('token')).toBe('fb-refresh-1');
    expect(revokeCalls[0]!.body.get('client_id')).toBe(config.clientId);
    expect(getOAuthToken(handle.db, 'fitbod')).toBeNull();
    expect(handle.db.select().from(workouts).all()).toHaveLength(1);

    // Best-effort resilience: discovery/revocation failure must not block local disconnect
    upsertOAuthToken(handle.db, {
      source: 'fitbod',
      accessToken: 'fb-access-2',
      refreshToken: 'fb-refresh-2',
      expiresAt: '2026-12-21T12:05:00.000Z',
      refreshTokenExpiresAt: '2026-12-28T12:00:00.000Z',
    });

    const failingFetch = vi.fn(async () => {
      throw new Error('network down');
    });

    const failSafeStatus = await disconnectFitbod(handle.db, config, {
      fetchFn: failingFetch,
      now: () => new Date(nowIso),
    });
    expect(failSafeStatus.state).toBe('disconnected');
    expect(getOAuthToken(handle.db, 'fitbod')).toBeNull();
    expect(handle.db.select().from(workouts).all()).toHaveLength(1);
  });

  it('deduplicates concurrent syncFitbod calls per database handle and releases the lock on completion or failure', async () => {
    const handle = makeMemoryDb();
    const config = loadFitbodOAuthConfig({ env: {} });
    let factoryCalls = 0;
    let releaseDeferred!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseDeferred = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });

    const factory = vi.fn(async () => {
      factoryCalls += 1;
      markStarted();
      return makeMockFitbodClient(async () => {
        await gate;
        return { data: [], meta: {} };
      });
    });

    const p1 = syncFitbod(handle.db, config, {
      mcpClientFactory: factory,
      now: () => new Date('2026-12-21T12:00:00.000Z'),
    });
    const p2 = syncFitbod(handle.db, config, {
      mcpClientFactory: factory,
      now: () => new Date('2026-12-21T12:00:00.000Z'),
    });

    await started;
    releaseDeferred();

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(factoryCalls).toBe(1);
    expect(r1).toEqual(r2);

    // Subsequent call after completion runs a fresh sync
    const p3 = await syncFitbod(handle.db, config, {
      mcpClientFactory: async () => {
        factoryCalls += 1;
        return makeMockFitbodClient(async () => ({ data: [], meta: {} }));
      },
      now: () => new Date('2026-12-21T12:05:00.000Z'),
    });
    expect(factoryCalls).toBe(2);
    expect(p3.mode).toBe('incremental');

    // Failure releases the lock so the next retry runs cleanly
    await expect(
      syncFitbod(handle.db, config, {
        mcpClientFactory: async () => {
          throw new Error('boom');
        },
      }),
    ).rejects.toThrow();

    const recovered = await syncFitbod(handle.db, config, {
      mcpClientFactory: async () => {
        factoryCalls += 1;
        return makeMockFitbodClient(async () => ({ data: [], meta: {} }));
      },
      now: () => new Date('2026-12-21T12:10:00.000Z'),
    });
    expect(factoryCalls).toBe(3);
    expect(recovered.status.state).toBe('connected');
  });

  it.skipIf(process.platform === 'win32')(
    'enforces POSIX 0o700 dir and 0o600 DB/WAL/SHM file permissions on create and reopen',
    () => {
      const root = makeTempDir('wb2-perms-');
      const secureDir = path.join(root, 'nested-secure');
      const dbPath = path.join(secureDir, 'wb2.sqlite');

      const handle = createDb(dbPath);
      handles.push(handle);

      expect(fs.statSync(secureDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
        if (fs.existsSync(sidecar)) {
          expect(fs.statSync(sidecar).mode & 0o777).toBe(0o600);
        }
      }

      handle.close();
      handles.pop();

      // Loosen permissions and verify reopening tightens dir, DB, and sidecars again
      fs.chmodSync(secureDir, 0o755);
      fs.chmodSync(dbPath, 0o644);
      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
        if (fs.existsSync(sidecar)) {
          fs.chmodSync(sidecar, 0o644);
        }
      }

      const reopened = createDb(dbPath);
      handles.push(reopened);

      expect(fs.statSync(secureDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
      for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
        expect(fs.existsSync(sidecar)).toBe(true);
        expect(fs.statSync(sidecar).mode & 0o777).toBe(0o600);
      }

      // Placing a DB directly inside os.tmpdir() must tighten the DB file without chmodding tmpdir
      const fakeTmp = makeTempDir('wb2-fake-tmp-');
      fs.chmodSync(fakeTmp, 0o755);
      const tmpSpy = vi.spyOn(os, 'tmpdir').mockReturnValue(fakeTmp);
      try {
        const directDbPath = path.join(fakeTmp, 'direct.sqlite');
        const directHandle = createDb(directDbPath);
        handles.push(directHandle);
        expect(fs.statSync(fakeTmp).mode & 0o777).toBe(0o755);
        expect(fs.statSync(directDbPath).mode & 0o777).toBe(0o600);
      } finally {
        tmpSpy.mockRestore();
      }
    },
  );

  it('validates Google explicitConfig OAuth endpoints with assertSafeOAuthEndpoint', () => {
    expect(() =>
      loadGoogleOAuthConfig({
        env: {},
        explicitConfig: {
          clientId: 'id',
          clientSecret: 'sec',
          tokenUri: 'http://evil.example/token',
        },
      }),
    ).toThrow(/HTTPS/);

    expect(() =>
      loadGoogleOAuthConfig({
        env: {},
        explicitConfig: {
          clientId: 'id',
          clientSecret: 'sec',
          authUri: 'https://user:pass@accounts.google.com/auth',
        },
      }),
    ).toThrow(/credentials/);

    expect(() =>
      loadGoogleOAuthConfig({
        env: {},
        explicitConfig: {
          clientId: 'id',
          clientSecret: 'sec',
          revokeUri: 'http://evil.example/revoke',
        },
      }),
    ).toThrow(/HTTPS/);

    const localAllowed = loadGoogleOAuthConfig({
      env: {},
      explicitConfig: {
        clientId: 'id',
        clientSecret: 'sec',
        tokenUri: 'http://127.0.0.1:9999/token',
        allowInsecureLocalEndpoints: true,
      },
    });
    expect(localAllowed?.tokenUri).toBe('http://127.0.0.1:9999/token');

    expect(assertSafeOAuthEndpoint('http://[::1]:9999/token', 'token', true)).toBe(
      'http://[::1]:9999/token',
    );
    expect(() => assertSafeOAuthEndpoint('http://[::1]:9999/token', 'token')).toThrow(/HTTPS/);
    expect(() => assertSafeOAuthEndpoint('http://[::2]:9999/token', 'token', true)).toThrow(
      /HTTPS/,
    );

    const ipv6LocalAllowed = loadGoogleOAuthConfig({
      env: {},
      explicitConfig: {
        clientId: 'id',
        clientSecret: 'sec',
        tokenUri: 'http://[::1]:9999/token',
        allowInsecureLocalEndpoints: true,
      },
    });
    expect(ipv6LocalAllowed?.tokenUri).toBe('http://[::1]:9999/token');

    expect(() =>
      loadGoogleOAuthConfig({
        env: {},
        explicitConfig: {
          clientId: 'id',
          clientSecret: 'sec',
          tokenUri: 'http://[::1]:9999/token',
        },
      }),
    ).toThrow(/HTTPS/);

    expect(() =>
      loadGoogleOAuthConfig({
        env: {},
        explicitConfig: {
          clientId: 'id',
          clientSecret: 'sec',
          tokenUri: 'http://[::2]:9999/token',
          allowInsecureLocalEndpoints: true,
        },
      }),
    ).toThrow(/HTTPS/);

    // Redirect URIs allow HTTPS and loopback HTTP (RFC 8252) while rejecting non-loopback HTTP and embedded credentials
    const loopbackRedirect = loadGoogleOAuthConfig({
      env: {
        GOOGLE_CLIENT_ID: 'id',
        GOOGLE_CLIENT_SECRET: 'sec',
        GOOGLE_REDIRECT_URI: 'http://[::1]:8765/auth/google/callback',
        GOOGLE_DRIVE_REDIRECT_URI: 'https://example.com/auth/google-drive/callback',
      },
    });
    expect(loopbackRedirect?.redirectUri).toBe('http://[::1]:8765/auth/google/callback');
    expect(loopbackRedirect?.driveRedirectUri).toBe('https://example.com/auth/google-drive/callback');

    expect(() =>
      loadGoogleOAuthConfig({
        env: {
          GOOGLE_CLIENT_ID: 'id',
          GOOGLE_CLIENT_SECRET: 'sec',
          GOOGLE_REDIRECT_URI: 'http://evil.example/auth/google/callback',
        },
      }),
    ).toThrow(/HTTPS/);

    expect(() =>
      loadGoogleOAuthConfig({
        env: {
          GOOGLE_CLIENT_ID: 'id',
          GOOGLE_CLIENT_SECRET: 'sec',
          GOOGLE_DRIVE_REDIRECT_URI: 'https://user:pass@example.com/auth/google-drive/callback',
        },
      }),
    ).toThrow(/credentials/);

    expect(
      loadFitbodOAuthConfig({
        env: { FITBOD_REDIRECT_URI: 'http://127.0.0.1:9000/auth/fitbod/callback' },
      }).redirectUri,
    ).toBe('http://127.0.0.1:9000/auth/fitbod/callback');
    expect(() =>
      loadFitbodOAuthConfig({
        env: { FITBOD_REDIRECT_URI: 'http://evil.example/auth/fitbod/callback' },
      }),
    ).toThrow(/HTTPS/);
    expect(() =>
      loadFitbodOAuthConfig({
        env: { FITBOD_REDIRECT_URI: 'https://user:pass@example.com/auth/fitbod/callback' },
      }),
    ).toThrow(/credentials/);
  });

  it('contains zero ../google/ imports inside apps/server/src/fitbod/', () => {
    const fitbodDir = path.resolve(import.meta.dirname, '../fitbod');
    const files = fs.readdirSync(fitbodDir).filter((f) => f.endsWith('.ts'));
    const offenders: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(path.join(fitbodDir, file), 'utf8');
      if (/from\s+['"]\.\.\/google\//.test(content)) {
        offenders.push(file);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('maps SyncErrorCode values consistently through mapSyncErrorCodeToHttpStatus', () => {
    expect(mapSyncErrorCodeToHttpStatus('auth_revoked')).toBe(401);
    expect(mapSyncErrorCodeToHttpStatus('token_expired')).toBe(401);
    expect(mapSyncErrorCodeToHttpStatus('rate_limited')).toBe(429);
    expect(mapSyncErrorCodeToHttpStatus('missing_credentials')).toBe(503);
    expect(mapSyncErrorCodeToHttpStatus('upstream_error')).toBe(502);
    expect(mapSyncErrorCodeToHttpStatus('network_error')).toBe(502);
  });
});
