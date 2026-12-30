import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import {
  conversations,
  conversationMessages,
  dedupOverrides,
  llmSettings,
  oauthRefreshLocks,
  oauthTokens,
  syncState,
  workouts,
  workoutSets,
} from '../db/schema.js';
import {
  createBackupSnapshot,
  deleteBackupSnapshot,
  getBackupStatus,
  listBackupSnapshots,
  maybeRunPostSyncAutoBackup,
} from '../backup/engine.js';
import {
  assertSafeBackupDirectory,
  BACKUP_RETENTION_MAX,
  BACKUP_RETENTION_MIN,
  BackupValidationError,
  DEFAULT_BACKUP_RETENTION,
  getOrInitBackupSettings,
  updateBackupSettings,
} from '../backup/settings.js';

const tempDirs: string[] = [];
const handles: Wb2DbHandle[] = [];

function makeTempSandbox() {
  const realTmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(realTmp, 'wb2-backup-test-'));
  tempDirs.push(root);
  const dataDir = path.join(root, 'data');
  const dbPath = path.join(dataDir, 'wb2.sqlite');
  const backupDir = path.join(root, 'backups');
  const repoRoot = path.join(root, 'fake-repo');
  fs.mkdirSync(repoRoot, { recursive: true });
  return { root, dataDir, dbPath, backupDir, repoRoot };
}

function openTestDb(dbPath: string): Wb2DbHandle {
  const handle = createDb(dbPath);
  handles.push(handle);
  return handle;
}

function seedRichDatabase(handle: Wb2DbHandle, nowIso: string) {
  handle.db
    .insert(workouts)
    .values({
      id: 'w-1',
      externalId: 'fitbod-1',
      startedAt: '2026-12-20T10:00:00.000Z',
      endedAt: '2026-12-20T11:00:00.000Z',
      durationSec: 3600,
      totalVolumeKg: 5000,
      muscleGroupsJson: '["Chest","Triceps"]',
      dedupGroupId: 'grp-1',
      isDuplicate: false,
      rawJson: '{"id":"fitbod-1"}',
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  handle.db
    .insert(workoutSets)
    .values({
      id: 'ws-1',
      workoutId: 'w-1',
      exerciseName: 'Bench Press',
      setOrder: 1,
      reps: 5,
      weightKg: 100,
      durationSec: null,
      distanceM: null,
      rawJson: '{}',
    })
    .run();

  handle.db
    .insert(dedupOverrides)
    .values({
      id: 'do-1',
      primaryRecordId: 'w-1',
      secondaryRecordId: 'act-1',
      action: 'keep-both',
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  handle.db
    .insert(conversations)
    .values({
      id: 'conv-1',
      title: 'Weekly Progress',
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  handle.db
    .insert(conversationMessages)
    .values({
      id: 'msg-1',
      conversationId: 'conv-1',
      role: 'user',
      content: 'How did my bench press trend?',
      metadataJson: null,
      createdAt: nowIso,
    })
    .run();

  handle.db
    .insert(oauthTokens)
    .values({
      source: 'fitbod',
      accessToken: 'secret-access-token',
      refreshToken: 'secret-refresh-token',
      tokenType: 'Bearer',
      scope: 'read',
      expiresAt: '2026-12-31T00:00:00.000Z',
      refreshTokenExpiresAt: '2027-01-31T00:00:00.000Z',
      updatedAt: nowIso,
    })
    .run();

  handle.db
    .insert(oauthRefreshLocks)
    .values({
      source: 'fitbod',
      ownerId: 'owner-1',
      acquiredAtMs: 1000,
      expiresAtMs: 2000,
    })
    .run();

  handle.db
    .insert(syncState)
    .values([
      {
        source: 'fitbod',
        status: 'connected',
        syncCursor: 'cursor-fitbod-42',
        lastSyncedAt: '2026-12-28T12:00:00.000Z',
        lastAttemptAt: '2026-12-28T12:00:00.000Z',
        lastErrorCode: 'rate_limited',
        lastErrorMessage: 'Retry later',
        updatedAt: nowIso,
      },
      {
        source: 'google-health',
        status: 'needs-reconnect',
        syncCursor: '{"sleep":"tok-9"}',
        lastSyncedAt: '2026-12-27T12:00:00.000Z',
        lastAttemptAt: '2026-12-28T12:00:00.000Z',
        lastErrorCode: 'token_expired',
        lastErrorMessage: 'Expired',
        updatedAt: nowIso,
      },
    ])
    .run();

  handle.db
    .insert(llmSettings)
    .values({
      id: 1,
      activeProvider: 'gemini',
      ollamaBaseUrl: 'http://localhost:11434',
      ollamaModel: 'qwen2.5:7b',
      geminiModel: 'gemini-2.5-flash',
      anthropicModel: 'claude-sonnet-4-20250514',
      openaiModel: 'gpt-4o-mini',
      openaiCompatibleBaseUrl: 'https://llm.example.com/v1',
      openaiCompatibleModel: 'custom-model',
      geminiApiKey: 'secret-gemini-key',
      anthropicApiKey: 'secret-anthropic-key',
      openaiApiKey: 'secret-openai-key',
      openaiCompatibleApiKey: 'secret-compat-key',
      updatedAt: nowIso,
    })
    .run();
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Backup settings, directory guardrails, and bounds', () => {
  it('initializes defaults and honours retentionCount boundary values (1, 14, 365) while rejecting invalid inputs', () => {
    const { dbPath, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    const now = new Date('2026-12-30T12:00:00.000Z');

    const initial = getOrInitBackupSettings(handle, { env: {}, repoRoot, now });
    expect(initial.autoBackupEnabled).toBe(true);
    expect(initial.retentionCount).toBe(DEFAULT_BACKUP_RETENTION);
    expect(initial.retentionCount).toBe(14);
    expect(initial.backupDir).toBeNull();
    expect(initial.isEnvOverride).toBe(false);
    expect(initial.effectiveBackupDir).toBe(path.join(path.dirname(dbPath), 'backups'));

    const minUpdated = updateBackupSettings(
      handle,
      { retentionCount: BACKUP_RETENTION_MIN, autoBackupEnabled: false },
      { env: {}, repoRoot, now },
    );
    expect(minUpdated.retentionCount).toBe(1);
    expect(minUpdated.autoBackupEnabled).toBe(false);

    const maxUpdated = updateBackupSettings(
      handle,
      { retentionCount: BACKUP_RETENTION_MAX, autoBackupEnabled: true },
      { env: {}, repoRoot, now },
    );
    expect(maxUpdated.retentionCount).toBe(365);
    expect(maxUpdated.autoBackupEnabled).toBe(true);

    for (const invalid of [0, -1, 366, 14.5, Number.NaN, '14' as unknown as number]) {
      expect(() =>
        updateBackupSettings(handle, { retentionCount: invalid }, { env: {}, repoRoot, now }),
      ).toThrow(BackupValidationError);
    }
  });

  it('supports custom directory creation (0o700), reset to null, WB2_BACKUP_DIR override, and rejects unsafe paths', () => {
    const { root, dataDir, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    const now = new Date('2026-12-30T12:00:00.000Z');

    const custom = updateBackupSettings(handle, { backupDir }, { env: {}, repoRoot, now });
    expect(custom.backupDir).toBe(path.resolve(backupDir));
    expect(custom.effectiveBackupDir).toBe(path.resolve(backupDir));
    expect(fs.existsSync(backupDir)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(backupDir).mode & 0o777).toBe(0o700);
    }

    // Pre-existing directory keeps its existing POSIX permissions (must not be chmodded to 0o700)
    const preExistingDir = path.join(root, 'pre-existing-backups');
    fs.mkdirSync(preExistingDir, { recursive: true, mode: 0o755 });
    if (process.platform !== 'win32') {
      fs.chmodSync(preExistingDir, 0o755);
    }
    assertSafeBackupDirectory(preExistingDir, { dbPath, repoRoot, createIfMissing: true });
    if (process.platform !== 'win32') {
      expect(fs.statSync(preExistingDir).mode & 0o777).toBe(0o755);
    }

    const envOverrideDir = path.join(root, 'env-backups');
    const overridden = getOrInitBackupSettings(handle, {
      env: { WB2_BACKUP_DIR: envOverrideDir },
      repoRoot,
      now,
    });
    expect(overridden.isEnvOverride).toBe(true);
    expect(overridden.effectiveBackupDir).toBe(path.resolve(envOverrideDir));

    const reset = updateBackupSettings(handle, { backupDir: null }, { env: {}, repoRoot, now });
    expect(reset.backupDir).toBeNull();
    expect(reset.effectiveBackupDir).toBe(path.join(dataDir, 'backups'));

    const symlinkTarget = path.join(root, 'real-dir');
    const symlinkPath = path.join(root, 'link-dir');
    fs.mkdirSync(symlinkTarget, { recursive: true });
    fs.symlinkSync(symlinkTarget, symlinkPath);
    const nestedUnderSymlink = path.join(symlinkPath, 'nested');

    for (const badPath of [
      '',
      '   ',
      path.join(root, 'bad\0dir'),
      path.parse(root).root,
      repoRoot,
      dataDir,
      dbPath,
      symlinkPath,
      nestedUnderSymlink,
    ]) {
      expect(() =>
        assertSafeBackupDirectory(badPath, { dbPath, repoRoot, createIfMissing: false }),
      ).toThrow(BackupValidationError);
    }
  });
});

describe('Backup creation, secret scrubbing, retention, deletion, and post-sync auto-backup', () => {
  it('creates a crash-consistent, secret-scrubbed single-file snapshot with integrity_check=ok and mode 0o600', async () => {
    const { dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    const now = new Date('2026-12-30T12:00:00.000Z');
    // Insert and remove an earlier token so rotated credentials sit on live-DB freelist pages.
    handle.db
      .insert(oauthTokens)
      .values({
        source: 'fitbod',
        accessToken: 'rotated-old-access-token-xyz',
        refreshToken: 'rotated-old-refresh-token-xyz',
        tokenType: 'Bearer',
        scope: 'read',
        expiresAt: '2026-12-29T00:00:00.000Z',
        refreshTokenExpiresAt: '2027-01-29T00:00:00.000Z',
        updatedAt: '2026-12-29T00:00:00.000Z',
      })
      .run();
    handle.db.delete(oauthTokens).run();
    seedRichDatabase(handle, now.toISOString());

    const result = await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => now,
    });

    expect(result.snapshot.filename).toBe('wb2-backup-2026-12-30T12-00-00-000Z.sqlite');
    expect(result.snapshot.kind).toBe('backup');
    expect(fs.existsSync(result.snapshot.fullPath)).toBe(true);
    expect(fs.existsSync(`${result.snapshot.fullPath}-wal`)).toBe(false);
    expect(fs.existsSync(`${result.snapshot.fullPath}-shm`)).toBe(false);
    if (process.platform !== 'win32') {
      expect(fs.statSync(result.snapshot.fullPath).mode & 0o777).toBe(0o600);
    }

    const rawBytes = fs.readFileSync(result.snapshot.fullPath);
    for (const secret of [
      'secret-access-token',
      'secret-refresh-token',
      'rotated-old-access-token-xyz',
      'rotated-old-refresh-token-xyz',
      'secret-gemini-key',
      'secret-anthropic-key',
      'secret-openai-key',
      'secret-compat-key',
    ]) {
      expect(rawBytes.includes(Buffer.from(secret))).toBe(false);
    }

    const snapDb = new Database(result.snapshot.fullPath, { readonly: true });
    try {
      expect(snapDb.pragma('journal_mode', { simple: true })).toBe('delete');
      expect(snapDb.pragma('integrity_check', { simple: true })).toBe('ok');

      expect((snapDb.prepare('SELECT count(*) as c FROM workouts').get() as { c: number }).c).toBe(1);
      expect((snapDb.prepare('SELECT count(*) as c FROM workout_sets').get() as { c: number }).c).toBe(1);
      expect((snapDb.prepare('SELECT count(*) as c FROM dedup_overrides').get() as { c: number }).c).toBe(1);
      expect((snapDb.prepare('SELECT count(*) as c FROM conversations').get() as { c: number }).c).toBe(1);
      expect((snapDb.prepare('SELECT count(*) as c FROM conversation_messages').get() as { c: number }).c).toBe(1);

      expect((snapDb.prepare('SELECT count(*) as c FROM oauth_tokens').get() as { c: number }).c).toBe(0);
      expect((snapDb.prepare('SELECT count(*) as c FROM oauth_refresh_locks').get() as { c: number }).c).toBe(0);

      const llm = snapDb.prepare('SELECT * FROM llm_settings WHERE id = 1').get() as Record<string, unknown>;
      expect(llm.active_provider).toBe('gemini');
      expect(llm.gemini_model).toBe('gemini-2.5-flash');
      expect(llm.openai_compatible_base_url).toBe('https://llm.example.com/v1');
      expect(llm.gemini_api_key).toBeNull();
      expect(llm.anthropic_api_key).toBeNull();
      expect(llm.openai_api_key).toBeNull();
      expect(llm.openai_compatible_api_key).toBeNull();

      const states = snapDb
        .prepare('SELECT source, status, sync_cursor, last_synced_at, last_error_code, last_error_message FROM sync_state ORDER BY source')
        .all() as Array<Record<string, unknown>>;
      expect(states).toEqual([
        {
          source: 'fitbod',
          status: 'disconnected',
          sync_cursor: 'cursor-fitbod-42',
          last_synced_at: '2026-12-28T12:00:00.000Z',
          last_error_code: null,
          last_error_message: null,
        },
        {
          source: 'google-health',
          status: 'disconnected',
          sync_cursor: '{"sleep":"tok-9"}',
          last_synced_at: '2026-12-27T12:00:00.000Z',
          last_error_code: null,
          last_error_message: null,
        },
      ]);

      // Live DB secrets remain untouched
      expect(handle.db.select().from(oauthTokens).all()).toHaveLength(1);
      expect(handle.db.select().from(llmSettings).all()[0]?.geminiApiKey).toBe('secret-gemini-key');
    } finally {
      snapDb.close();
    }
  });

  it('prunes oldest wb2-backup files beyond retentionCount without touching pre-restore or unrelated files', async () => {
    const { dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    fs.mkdirSync(backupDir, { recursive: true });
    fs.writeFileSync(path.join(backupDir, 'notes.txt'), 'keep me');

    updateBackupSettings(handle, { backupDir, retentionCount: 2 }, { env: {}, repoRoot });

    const preRestore = await createBackupSnapshot(handle, {
      kind: 'pre-restore',
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
    });

    await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-28T01:00:00.000Z'),
    });
    await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-29T01:00:00.000Z'),
    });
    const third = await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-30T01:00:00.000Z'),
    });

    expect(third.prunedFilenames).toEqual(['wb2-backup-2026-12-28T01-00-00-000Z.sqlite']);
    expect(fs.existsSync(preRestore.snapshot.fullPath)).toBe(true);
    expect(fs.existsSync(path.join(backupDir, 'notes.txt'))).toBe(true);

    const listed = listBackupSnapshots(backupDir);
    expect(listed.map((s) => s.filename)).toEqual([
      'wb2-backup-2026-12-30T01-00-00-000Z.sqlite',
      'wb2-backup-2026-12-29T01-00-00-000Z.sqlite',
      'wb2-pre-restore-2026-12-28T00-00-00-000Z.sqlite',
    ]);
  });

  it('cleans up temporary files when backup creation fails', async () => {
    const { dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    const originalBackup = handle.sqlite.backup.bind(handle.sqlite);
    handle.sqlite.backup = (async () => {
      throw new Error('simulated disk error');
    }) as typeof handle.sqlite.backup;
    try {
      await expect(
        createBackupSnapshot(handle, {
          trigger: 'manual',
          explicitBackupDir: backupDir,
          env: {},
          repoRoot,
          now: () => new Date('2026-12-30T12:00:00.000Z'),
        }),
      ).rejects.toThrow('simulated disk error');
    } finally {
      handle.sqlite.backup = originalBackup;
    }

    expect(fs.readdirSync(backupDir)).toEqual([]);
    const status = getBackupStatus(handle, { env: {}, repoRoot });
    expect(status.settings.lastErrorMessage).toContain('simulated disk error');
  });

  it('deletes allowlisted snapshots, rejects traversal/symlinks (400) and missing (404), and preserves metadata honestly', async () => {
    const { root, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    const earlierAt = new Date('2026-12-29T12:00:00.000Z');
    const runAt = new Date('2026-12-30T12:00:00.000Z');
    updateBackupSettings(handle, { backupDir }, { env: {}, repoRoot, now: earlierAt });

    const preRestore = await createBackupSnapshot(handle, {
      kind: 'pre-restore',
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-28T12:00:00.000Z'),
    });
    const older = await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => earlierAt,
    });
    const created = await createBackupSnapshot(handle, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => runAt,
    });

    expect(() =>
      deleteBackupSnapshot(handle, '../wb2.sqlite', { env: {}, repoRoot }),
    ).toThrow(BackupValidationError);
    expect(() =>
      deleteBackupSnapshot(handle, 'notes.txt', { env: {}, repoRoot }),
    ).toThrow(BackupValidationError);

    const missingName = 'wb2-backup-2025-01-01T00-00-00-000Z.sqlite';
    try {
      deleteBackupSnapshot(handle, missingName, { env: {}, repoRoot });
      expect.unreachable('Expected 404 for missing snapshot');
    } catch (err) {
      expect(err).toBeInstanceOf(BackupValidationError);
      expect((err as BackupValidationError).status).toBe(404);
    }

    // Symlink matching backup filename regex must be rejected with 400
    const outsideFile = path.join(root, 'outside.sqlite');
    fs.writeFileSync(outsideFile, 'dummy');
    const symlinkName = 'wb2-backup-2025-02-02T00-00-00-000Z.sqlite';
    fs.symlinkSync(outsideFile, path.join(backupDir, symlinkName));
    try {
      deleteBackupSnapshot(handle, symlinkName, { env: {}, repoRoot });
      expect.unreachable('Expected 400 for symlink snapshot');
    } catch (err) {
      expect(err).toBeInstanceOf(BackupValidationError);
      expect((err as BackupValidationError).status).toBe(400);
    }
    expect(fs.existsSync(outsideFile)).toBe(true);

    // Deleting a non-latest or pre-restore snapshot keeps lastBackupFilename and lastBackupAt intact
    const afterOlderDelete = deleteBackupSnapshot(handle, older.snapshot.filename, {
      env: {},
      repoRoot,
    });
    expect(afterOlderDelete.settings.lastBackupFilename).toBe(created.snapshot.filename);
    expect(afterOlderDelete.settings.lastBackupAt).toBe(runAt.toISOString());

    const afterPreRestoreDelete = deleteBackupSnapshot(handle, preRestore.snapshot.filename, {
      env: {},
      repoRoot,
    });
    expect(afterPreRestoreDelete.settings.lastBackupFilename).toBe(created.snapshot.filename);
    expect(afterPreRestoreDelete.settings.lastBackupAt).toBe(runAt.toISOString());

    const deleted = deleteBackupSnapshot(handle, created.snapshot.filename, { env: {}, repoRoot });
    expect(deleted.deleted).toBe(true);
    expect(deleted.settings.lastBackupFilename).toBeNull();
    expect(deleted.settings.lastBackupSizeBytes).toBeNull();
    expect(deleted.settings.lastBackupAt).toBe(runAt.toISOString());
    expect(fs.existsSync(created.snapshot.fullPath)).toBe(false);
  });

  it('debounces post-sync auto-backups to 24h, honours autoBackupEnabled=false, skips :memory:, deduplicates concurrency, and records non-blocking errors', async () => {
    const { root, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const handle = openTestDb(dbPath);
    updateBackupSettings(handle, { backupDir }, { env: {}, repoRoot });

    const t0 = new Date('2026-12-30T00:00:00.000Z');
    const [r1, r2] = await Promise.all([
      maybeRunPostSyncAutoBackup(handle, { env: {}, repoRoot, now: () => t0 }),
      maybeRunPostSyncAutoBackup(handle, { env: {}, repoRoot, now: () => t0 }),
    ]);
    expect(r1.ran || r2.ran).toBe(true);
    expect(listBackupSnapshots(backupDir)).toHaveLength(1);

    // Within 24h: skipped
    const t12h = new Date('2026-12-30T12:00:00.000Z');
    const skippedSoon = await maybeRunPostSyncAutoBackup(handle, {
      env: {},
      repoRoot,
      now: () => t12h,
    });
    expect(skippedSoon.ran).toBe(false);
    expect(listBackupSnapshots(backupDir)).toHaveLength(1);

    // Disabled: skipped even after 24h
    const t25h = new Date('2026-12-31T01:00:00.000Z');
    updateBackupSettings(handle, { autoBackupEnabled: false }, { env: {}, repoRoot, now: t25h });
    const skippedDisabled = await maybeRunPostSyncAutoBackup(handle, {
      env: {},
      repoRoot,
      now: () => t25h,
    });
    expect(skippedDisabled.ran).toBe(false);
    expect(listBackupSnapshots(backupDir)).toHaveLength(1);

    // Re-enabled after 24h: runs
    updateBackupSettings(handle, { autoBackupEnabled: true }, { env: {}, repoRoot, now: t25h });
    const ranAgain = await maybeRunPostSyncAutoBackup(handle, {
      env: {},
      repoRoot,
      now: () => t25h,
    });
    expect(ranAgain.ran).toBe(true);
    expect(listBackupSnapshots(backupDir)).toHaveLength(2);

    // :memory: DB without explicit/env/stored backup dir skips silently
    const memHandle = openTestDb(':memory:');
    const memSkip = await maybeRunPostSyncAutoBackup(memHandle, {
      env: {},
      repoRoot,
      now: () => t25h,
    });
    expect(memSkip.ran).toBe(false);

    // Non-blocking error capture when env points to a file instead of a directory
    const blockingFile = path.join(root, 'not-a-dir');
    fs.writeFileSync(blockingFile, 'file');
    const t50h = new Date('2027-01-01T02:00:00.000Z');
    const failed = await maybeRunPostSyncAutoBackup(handle, {
      env: { WB2_BACKUP_DIR: blockingFile },
      repoRoot,
      now: () => t50h,
    });
    expect(failed.ran).toBe(false);
    expect(failed.error).toBeTruthy();

    const status = getBackupStatus(handle, {
      env: { WB2_BACKUP_DIR: blockingFile },
      repoRoot,
    });
    expect(status.directoryWritable).toBe(false);
    expect(status.settings.lastErrorMessage).toBeTruthy();
  });
});
