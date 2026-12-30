import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackupStatusResponse, DeleteBackupSnapshotResponse, RunBackupResponse } from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../app.js';
import { runCli } from '../cli.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { upsertOAuthToken } from '../db/oauth.js';
import type { FitbodMcpClient } from '../fitbod/client.js';
import { GOOGLE_HEALTH_SCOPES } from '../google/config.js';
import { listBackupSnapshots } from '../backup/engine.js';
import { updateBackupSettings } from '../backup/settings.js';

const tempDirs: string[] = [];
const handles: Wb2DbHandle[] = [];
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';
const GOOGLE_TEST_CONFIG = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
  webAppUrl: 'http://127.0.0.1:5173',
};

function makeEmptyGoogleFetch() {
  return vi.fn(async (input: string | URL | Request) => {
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
      return new Response(JSON.stringify({ dataPoints: [], nextSyncToken: 'tok-initial' }), {
        status: 200,
      });
    }
    return new Response('Not found', { status: 404 });
  }) as unknown as typeof fetch;
}

function makeTestEnv() {
  const realTmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(realTmp, 'wb2-backup-routes-'));
  tempDirs.push(root);
  const dbPath = path.join(root, 'data', 'wb2.sqlite');
  const backupDir = path.join(root, 'backups');
  const dbHandle = createDb(dbPath);
  handles.push(dbHandle);
  return { root, dbPath, backupDir, dbHandle };
}

function makeEmptyFitbodClient(): FitbodMcpClient {
  return {
    listTools: async () => [],
    callTool: async (name: string) => {
      if (name === 'get_workout_history') return { workouts: [] };
      if (name === 'get_personal_records') return { records: [] };
      if (name === 'get_muscle_group_balance') return { muscle_groups: [] };
      if (name === 'get_muscle_strength_scores') return { overall_score: 0, muscle_scores: {} };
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

describe('Backup HTTP routes and post-sync auto-backup hooks', () => {
  it('supports GET /api/backups, PUT /api/backups/settings, POST /api/backups/run, and DELETE /api/backups/snapshots/:filename', async () => {
    const { backupDir, dbHandle } = makeTestEnv();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const app = createApp({ dbHandle, env: {}, now: () => now });

    const getRes = await app.request('/api/backups');
    expect(getRes.status).toBe(200);
    const initial = (await getRes.json()) as BackupStatusResponse;
    expect(initial.settings.autoBackupEnabled).toBe(true);
    expect(initial.settings.retentionCount).toBe(14);
    expect(initial.snapshots).toEqual([]);

    const badPut = await app.request('/api/backups/settings', {
      method: 'PUT',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ retentionCount: 0 }),
    });
    expect(badPut.status).toBe(400);

    const putRes = await app.request('/api/backups/settings', {
      method: 'PUT',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ backupDir, retentionCount: 5, autoBackupEnabled: true }),
    });
    expect(putRes.status).toBe(200);
    const updated = (await putRes.json()) as BackupStatusResponse;
    expect(updated.settings.effectiveBackupDir).toBe(path.resolve(backupDir));
    expect(updated.settings.retentionCount).toBe(5);

    const runRes = await app.request('/api/backups/run', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(runRes.status).toBe(200);
    const ran = (await runRes.json()) as RunBackupResponse;
    expect(ran.snapshot.filename).toBe('wb2-backup-2026-12-30T12-00-00-000Z.sqlite');
    expect(ran.snapshots).toHaveLength(1);

    const badDelete = await app.request('/api/backups/snapshots/not-a-snapshot.txt', {
      method: 'DELETE',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(badDelete.status).toBe(400);

    const delRes = await app.request(`/api/backups/snapshots/${encodeURIComponent(ran.snapshot.filename)}`, {
      method: 'DELETE',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(delRes.status).toBe(200);
    const deleted = (await delRes.json()) as DeleteBackupSnapshotResponse;
    expect(deleted.deleted).toBe(true);
    expect(deleted.snapshots).toHaveLength(0);
  });

  it('triggers non-blocking post-sync auto-backup after POST /api/sync/fitbod, POST /api/sync, and wb2 sync', async () => {
    const { root, backupDir, dbHandle } = makeTestEnv();
    const now = new Date('2026-12-30T12:00:00.000Z');
    updateBackupSettings(dbHandle, { backupDir }, { env: {}, now });
    upsertOAuthToken(dbHandle.db, {
      source: 'fitbod',
      accessToken: 'tok-123',
      expiresAt: '2026-12-31T00:00:00.000Z',
      now: now.toISOString(),
    });

    const app = createApp({
      dbHandle,
      env: {},
      now: () => now,
      fitbodMcpClientFactory: async () => makeEmptyFitbodClient(),
    });

    const syncRes = await app.request('/api/sync/fitbod', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(syncRes.status).toBe(200);
    expect(listBackupSnapshots(backupDir)).toHaveLength(1);

    // Second sync within 24h via /api/sync should not create a duplicate
    const parallelRes = await app.request('/api/sync', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources: ['fitbod'] }),
    });
    expect(parallelRes.status).toBe(200);
    expect(listBackupSnapshots(backupDir)).toHaveLength(1);

    // CLI sync 25h later with writable backupDir creates second snapshot
    const later = new Date('2026-12-31T14:00:00.000Z');
    const makeSyncedResult = (ts: string) => ({
      triggeredAt: ts,
      onlyStale: false,
      results: {
        fitbod: {
          source: 'fitbod' as const,
          outcome: 'synced' as const,
          status: {
            source: 'fitbod' as const,
            label: 'Fitbod MCP',
            state: 'connected' as const,
            lastSyncedAt: ts,
            lastAttemptAt: ts,
            refreshTokenExpiresAt: null,
            expiringSoon: false,
            errorCode: null,
            detail: 'Synced',
          },
        },
        'google-health': {
          source: 'google-health' as const,
          outcome: 'skipped' as const,
          reason: 'not_requested' as const,
          status: {
            source: 'google-health' as const,
            label: 'Google Health',
            state: 'disconnected' as const,
            lastSyncedAt: null,
            lastAttemptAt: null,
            refreshTokenExpiresAt: null,
            expiringSoon: false,
            errorCode: null,
            detail: 'Not connected yet',
          },
        },
      },
    });
    const cliRes = await runCli(['sync', '--source', 'fitbod'], {
      dbHandle,
      env: {},
      now: () => later,
      runSyncFn: async () => makeSyncedResult(later.toISOString()),
    });
    expect(cliRes.exitCode).toBe(0);
    expect(listBackupSnapshots(backupDir)).toHaveLength(2);

    // CLI sync 50h later against an unwritable backup dir must still exit 0 and record error
    const blockingFile = path.join(root, 'blocking-file');
    fs.writeFileSync(blockingFile, 'x');
    const muchLater = new Date('2027-01-01T16:00:00.000Z');
    const cliFailBackupRes = await runCli(['sync', '--source', 'fitbod'], {
      dbHandle,
      env: { WB2_BACKUP_DIR: blockingFile },
      now: () => muchLater,
      runSyncFn: async () => makeSyncedResult(muchLater.toISOString()),
    });
    expect(cliFailBackupRes.exitCode).toBe(0);
    expect(listBackupSnapshots(backupDir)).toHaveLength(2);
    const statusAfterFail = (await (await app.request('/api/backups')).json()) as BackupStatusResponse;
    expect(statusAfterFail.settings.lastErrorMessage).toBeTruthy();
  });

  it('triggers fresh post-sync auto-backup from POST /api/sync, POST /api/sync/google-health, and OAuth callback scheduleAutoSync', async () => {
    const now = new Date('2026-12-30T12:00:00.000Z');

    // 1. Fresh POST /api/sync
    const env1 = makeTestEnv();
    updateBackupSettings(env1.dbHandle, { backupDir: env1.backupDir }, { env: {}, now });
    upsertOAuthToken(env1.dbHandle.db, {
      source: 'fitbod',
      accessToken: 'tok-parallel',
      expiresAt: '2026-12-31T00:00:00.000Z',
      now: now.toISOString(),
    });
    const app1 = createApp({
      dbHandle: env1.dbHandle,
      env: {},
      now: () => now,
      fitbodMcpClientFactory: async () => makeEmptyFitbodClient(),
    });
    const res1 = await app1.request('/api/sync', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sources: ['fitbod'] }),
    });
    expect(res1.status).toBe(200);
    expect(listBackupSnapshots(env1.backupDir)).toHaveLength(1);

    // 2. Fresh POST /api/sync/google-health
    const env2 = makeTestEnv();
    updateBackupSettings(env2.dbHandle, { backupDir: env2.backupDir }, { env: {}, now });
    upsertOAuthToken(env2.dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.fresh',
      refreshToken: '1//ref',
      expiresAt: '2026-12-31T00:00:00.000Z',
      refreshTokenExpiresAt: '2027-01-07T00:00:00.000Z',
      now: now.toISOString(),
    });
    const app2 = createApp({
      dbHandle: env2.dbHandle,
      env: {},
      now: () => now,
      googleOAuthConfig: GOOGLE_TEST_CONFIG,
      fetchFn: makeEmptyGoogleFetch(),
      sleep: async () => undefined,
    });
    const res2 = await app2.request('/api/sync/google-health', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(res2.status).toBe(200);
    expect(listBackupSnapshots(env2.backupDir)).toHaveLength(1);

    // 3. OAuth callback scheduleAutoSync
    const env3 = makeTestEnv();
    updateBackupSettings(env3.dbHandle, { backupDir: env3.backupDir }, { env: {}, now });
    const scheduledSyncs: Promise<unknown>[] = [];
    const app3 = createApp({
      dbHandle: env3.dbHandle,
      env: {},
      now: () => now,
      googleOAuthConfig: GOOGLE_TEST_CONFIG,
      fetchFn: makeEmptyGoogleFetch(),
      sleep: async () => undefined,
      onAutoSyncScheduled: (p) => scheduledSyncs.push(p),
    });
    const startRes = await app3.request('/auth/google/start?returnTo=/settings');
    expect(startRes.status).toBe(302);
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    const cbRes = await app3.request(
      `/auth/google/callback?code=auth-code-123&state=${encodeURIComponent(state)}`,
    );
    expect(cbRes.status).toBe(302);
    expect(scheduledSyncs).toHaveLength(1);
    await Promise.all(scheduledSyncs);
    expect(listBackupSnapshots(env3.backupDir)).toHaveLength(1);
  });
});
