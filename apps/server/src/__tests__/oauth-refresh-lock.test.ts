import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../db/client.js';
import {
  getOAuthToken,
  OAuthRefreshLockTimeoutError,
  upsertOAuthToken,
} from '../db/oauth.js';
import { oauthRefreshLocks } from '../db/schema.js';
import { loadFitbodOAuthConfig } from '../fitbod/config.js';
import { FitbodSyncError } from '../fitbod/errors.js';
import { getValidFitbodAccessToken } from '../fitbod/oauth.js';
import { loadGoogleOAuthConfig } from '../google/config.js';
import { GoogleSyncError } from '../google/errors.js';
import { getValidGoogleAccessToken } from '../google/oauth.js';

const BASE_NOW_MS = Date.parse('2026-12-20T12:00:00.000Z');
const BASE_NOW_ISO = new Date(BASE_NOW_MS).toISOString();
const SERVER_DIR = fileURLToPath(new URL('../..', import.meta.url));
const WORKER_PATH = fileURLToPath(
  new URL('./fixtures/oauth-refresh-worker.ts', import.meta.url),
);

const FITBOD_TEST_CONFIG = loadFitbodOAuthConfig({
  explicitConfig: {
    authUri: 'https://auth.fitbod.me/oauth/authorize',
    tokenUri: 'https://auth.fitbod.me/oauth/token',
  },
});

const GOOGLE_TEST_CONFIG = loadGoogleOAuthConfig({
  explicitConfig: {
    clientId: 'test-client-id.apps.googleusercontent.com',
    clientSecret: 'test-client-secret',
    authUri: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenUri: 'https://oauth2.googleapis.com/token',
  },
})!;

const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-oauth-lock-'));
  tempDirs.push(dir);
  return path.join(dir, 'wb2.sqlite');
}

function runWorker(payload: {
  dbPath: string;
  source: 'fitbod' | 'google-health';
  tokenUri: string;
  nowIso: string;
}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--conditions=@wb2/source', WORKER_PATH, JSON.stringify(payload)],
      { cwd: SERVER_DIR, stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Cross-process SQLite OAuth refresh lock', () => {
  it('serializes concurrent Fitbod refreshes across two DB handles sharing one SQLite file', async () => {
    const dbPath = makeTempDbPath();
    const handleA = createDb(dbPath);
    const handleB = createDb(dbPath);
    try {
      upsertOAuthToken(handleA.db, {
        source: 'fitbod',
        accessToken: 'expired-v1',
        refreshToken: 'refresh-v1',
        expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
        refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });

      let tokenCalls = 0;
      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        tokenCalls += 1;
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (tokenCalls > 1 || params.get('refresh_token') !== 'refresh-v1') {
          return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 });
        }
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          JSON.stringify({
            access_token: 'fresh-access-v2',
            refresh_token: 'refresh-v2',
            expires_in: 300,
          }),
          { status: 200 },
        );
      });

      const [tokenA, tokenB] = await Promise.all([
        getValidFitbodAccessToken(handleA.db, FITBOD_TEST_CONFIG, {
          fetchFn: fetchMock,
          now: () => new Date(BASE_NOW_MS),
          lockOptions: { pollIntervalMs: 10, waitTimeoutMs: 2_000 },
        }),
        getValidFitbodAccessToken(handleB.db, FITBOD_TEST_CONFIG, {
          fetchFn: fetchMock,
          now: () => new Date(BASE_NOW_MS),
          lockOptions: { pollIntervalMs: 10, waitTimeoutMs: 2_000 },
        }),
      ]);

      expect(tokenCalls).toBe(1);
      expect(tokenA).toBe('fresh-access-v2');
      expect(tokenB).toBe('fresh-access-v2');

      const stored = getOAuthToken(handleA.db, 'fitbod');
      expect(stored?.accessToken).toBe('fresh-access-v2');
      expect(stored?.refreshToken).toBe('refresh-v2');
      expect(handleA.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handleA.close();
      handleB.close();
    }
  });

  it('serializes concurrent Google Health refreshes across two DB handles sharing one SQLite file', async () => {
    const dbPath = makeTempDbPath();
    const handleA = createDb(dbPath);
    const handleB = createDb(dbPath);
    try {
      upsertOAuthToken(handleA.db, {
        source: 'google-health',
        accessToken: 'ya29.expired',
        refreshToken: '1//refresh-v1',
        expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
        refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });

      let tokenCalls = 0;
      const fetchMock = vi.fn(async () => {
        tokenCalls += 1;
        await new Promise((r) => setTimeout(r, 40));
        return new Response(
          JSON.stringify({
            access_token: 'ya29.fresh',
            expires_in: 3600,
            token_type: 'Bearer',
          }),
          { status: 200 },
        );
      });

      const [tokenA, tokenB] = await Promise.all([
        getValidGoogleAccessToken(handleA.db, GOOGLE_TEST_CONFIG, {
          fetchFn: fetchMock,
          now: () => new Date(BASE_NOW_MS),
          lockOptions: { pollIntervalMs: 10, waitTimeoutMs: 2_000 },
        }),
        getValidGoogleAccessToken(handleB.db, GOOGLE_TEST_CONFIG, {
          fetchFn: fetchMock,
          now: () => new Date(BASE_NOW_MS),
          lockOptions: { pollIntervalMs: 10, waitTimeoutMs: 2_000 },
        }),
      ]);

      expect(tokenCalls).toBe(1);
      expect(tokenA).toBe('ya29.fresh');
      expect(tokenB).toBe('ya29.fresh');
      expect(handleA.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handleA.close();
      handleB.close();
    }
  });

  it('serializes concurrent Fitbod token refreshes across two separate OS processes', async () => {
    const dbPath = makeTempDbPath();
    const seedHandle = createDb(dbPath);
    try {
      upsertOAuthToken(seedHandle.db, {
        source: 'fitbod',
        accessToken: 'expired-v1',
        refreshToken: 'refresh-v1',
        expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
        refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
    } finally {
      seedHandle.close();
    }

    let requestCount = 0;
    const server = http.createServer(async (req, res) => {
      if (req.method === 'POST' && req.url === '/oauth/token') {
        requestCount += 1;
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        if (requestCount > 1 || params.get('refresh_token') !== 'refresh-v1') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        await new Promise((r) => setTimeout(r, 120));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: 'fresh-v2',
            refresh_token: 'refresh-v2',
            expires_in: 300,
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address() as AddressInfo;
      const tokenUri = `http://127.0.0.1:${address.port}/oauth/token`;
      const payload = { dbPath, source: 'fitbod' as const, tokenUri, nowIso: BASE_NOW_ISO };

      const [resA, resB] = await Promise.all([runWorker(payload), runWorker(payload)]);
      expect(resA.stderr).toBe('');
      expect(resB.stderr).toBe('');
      expect(resA.code).toBe(0);
      expect(resB.code).toBe(0);
      expect(JSON.parse(resA.stdout)).toEqual({ accessToken: 'fresh-v2' });
      expect(JSON.parse(resB.stdout)).toEqual({ accessToken: 'fresh-v2' });
      expect(requestCount).toBe(1);

      const verifyHandle = createDb(dbPath);
      try {
        expect(getOAuthToken(verifyHandle.db, 'fitbod')?.refreshToken).toBe('refresh-v2');
        expect(verifyHandle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
      } finally {
        verifyHandle.close();
      }
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
    }
  });

  it('recovers automatically from a stale lease left by a crashed process', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      let nowMs = BASE_NOW_MS;
      upsertOAuthToken(handle.db, {
        source: 'fitbod',
        accessToken: 'expired-v1',
        refreshToken: 'refresh-v1',
        expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
        refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
      handle.db
        .insert(oauthRefreshLocks)
        .values({
          source: 'fitbod',
          ownerId: 'dead-pid',
          acquiredAtMs: BASE_NOW_MS - 29_900,
          expiresAtMs: BASE_NOW_MS + 100,
        })
        .run();

      const fetchMock = vi.fn(async () =>
        new Response(
          JSON.stringify({
            access_token: 'recovered-v2',
            refresh_token: 'refresh-v2',
            expires_in: 300,
          }),
          { status: 200 },
        ),
      );

      const token = await getValidFitbodAccessToken(handle.db, FITBOD_TEST_CONFIG, {
        fetchFn: fetchMock,
        now: () => new Date(nowMs),
        sleep: async (ms) => {
          nowMs += ms;
        },
        lockOptions: { leaseTtlMs: 30_000, waitTimeoutMs: 1_000, pollIntervalMs: 50 },
      });

      expect(token).toBe('recovered-v2');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);
    } finally {
      handle.close();
    }
  });

  it('classifies lock timeouts as retryable upstream_error without triggering reconnect (immune to 500 regex)', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      for (const source of ['fitbod', 'google-health'] as const) {
        upsertOAuthToken(handle.db, {
          source,
          accessToken: 'expired-v1',
          refreshToken: 'refresh-v1',
          expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
          refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
        });
        handle.db
          .insert(oauthRefreshLocks)
          .values({
            source,
            ownerId: 'active-other-process',
            acquiredAtMs: BASE_NOW_MS,
            expiresAtMs: BASE_NOW_MS + 30_000,
          })
          .run();
      }

      const fetchMock = vi.fn();

      const fitbodErr = await getValidFitbodAccessToken(handle.db, FITBOD_TEST_CONFIG, {
        fetchFn: fetchMock,
        now: () => new Date(BASE_NOW_MS),
        sleep: async () => undefined,
        lockOptions: { waitTimeoutMs: 500, pollIntervalMs: 50 },
      }).catch((err: unknown) => err);

      expect(fitbodErr).toBeInstanceOf(FitbodSyncError);
      expect(fitbodErr).toMatchObject({
        code: 'upstream_error',
        retryable: true,
        requiresReconnect: false,
      });
      expect((fitbodErr as FitbodSyncError).status).toBeUndefined();
      expect((fitbodErr as Error).cause).toBeInstanceOf(OAuthRefreshLockTimeoutError);

      const googleErr = await getValidGoogleAccessToken(handle.db, GOOGLE_TEST_CONFIG, {
        fetchFn: fetchMock,
        now: () => new Date(BASE_NOW_MS),
        sleep: async () => undefined,
        lockOptions: { waitTimeoutMs: 500, pollIntervalMs: 50 },
      }).catch((err: unknown) => err);

      expect(googleErr).toBeInstanceOf(GoogleSyncError);
      expect(googleErr).toMatchObject({
        code: 'upstream_error',
        retryable: true,
        requiresReconnect: false,
      });
      expect((googleErr as Error).cause).toBeInstanceOf(OAuthRefreshLockTimeoutError);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      handle.close();
    }
  });

  it('aborts hung refresh HTTP calls via refreshTimeoutMs and releases the lease', async () => {
    const handle = createDb(makeTempDbPath());
    try {
      upsertOAuthToken(handle.db, {
        source: 'fitbod',
        accessToken: 'expired-v1',
        refreshToken: 'refresh-v1',
        expiresAt: new Date(BASE_NOW_MS - 10_000).toISOString(),
        refreshTokenExpiresAt: new Date(BASE_NOW_MS + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });

      const hangFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('aborted'));
          });
        });
      });

      await expect(
        getValidFitbodAccessToken(handle.db, FITBOD_TEST_CONFIG, {
          fetchFn: hangFetch,
          now: () => new Date(BASE_NOW_MS),
          refreshTimeoutMs: 30,
        }),
      ).rejects.toMatchObject({
        code: 'network_error',
        retryable: true,
        requiresReconnect: false,
      });

      expect(handle.db.select().from(oauthRefreshLocks).all()).toHaveLength(0);

      const okFetch = vi.fn(async () =>
        new Response(
          JSON.stringify({
            access_token: 'after-timeout-v2',
            refresh_token: 'refresh-v2',
            expires_in: 300,
          }),
          { status: 200 },
        ),
      );
      const token = await getValidFitbodAccessToken(handle.db, FITBOD_TEST_CONFIG, {
        fetchFn: okFetch,
        now: () => new Date(BASE_NOW_MS),
      });
      expect(token).toBe('after-timeout-v2');
    } finally {
      handle.close();
    }
  });
});
