import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../cli.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { workouts } from '../db/schema.js';
import { createBackupSnapshot } from '../backup/engine.js';
import {
  assertServerNotRunning,
  getServerPidFilePath,
  inspectBackupSnapshot,
  removeServerPidFile,
  restoreFromBackupSnapshot,
  writeServerPidFile,
} from '../backup/restore.js';
import { BackupValidationError } from '../backup/settings.js';

const tempDirs: string[] = [];
const rawDbs: Database.Database[] = [];
const handles: Wb2DbHandle[] = [];

function makeTempSandbox() {
  const realTmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(realTmp, 'wb2-restore-test-'));
  tempDirs.push(root);
  const dataDir = path.join(root, 'data');
  const dbPath = path.join(dataDir, 'wb2.sqlite');
  const backupDir = path.join(root, 'backups');
  const repoRoot = path.join(root, 'fake-repo');
  fs.mkdirSync(repoRoot, { recursive: true });
  return { root, dataDir, dbPath, backupDir, repoRoot };
}

afterEach(() => {
  while (rawDbs.length > 0) {
    rawDbs.pop()!.close();
  }
  while (handles.length > 0) {
    handles.pop()!.close();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Server PID guard, lock detection, inspection, and offline restore', () => {
  it('blocks restore on live PID / EPERM and ignores stale ESRCH PID files', () => {
    const { dbPath } = makeTempSandbox();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });

    const pidPath = writeServerPidFile(dbPath, { pid: 424242, startedAt: '2026-12-30T00:00:00.000Z' });
    expect(pidPath).toBe(getServerPidFilePath(dbPath));
    expect(fs.existsSync(pidPath)).toBe(true);

    // Live process (kill returns without throwing)
    expect(() =>
      assertServerNotRunning(dbPath, {
        isProcessAlive: () => 'alive',
      }),
    ).toThrow(BackupValidationError);

    // EPERM treated as live
    expect(() =>
      assertServerNotRunning(dbPath, {
        isProcessAlive: () => 'eperm',
      }),
    ).toThrow(BackupValidationError);

    // Dead PID (ESRCH) treated as stale and allowed
    expect(() =>
      assertServerNotRunning(dbPath, {
        isProcessAlive: () => 'dead',
      }),
    ).not.toThrow();

    removeServerPidFile(dbPath, 999999); // different PID must not delete
    expect(fs.existsSync(pidPath)).toBe(true);
    removeServerPidFile(dbPath, 424242);
    expect(fs.existsSync(pidPath)).toBe(false);
  });

  it('rejects corrupt, non-WB2, missing, and symlink snapshots during inspection', () => {
    const { root } = makeTempSandbox();
    const corrupt = path.join(root, 'corrupt.sqlite');
    fs.writeFileSync(corrupt, 'not a sqlite file');
    expect(() => inspectBackupSnapshot(corrupt)).toThrow(BackupValidationError);

    const emptySqlite = path.join(root, 'empty.sqlite');
    const emptyDb = new Database(emptySqlite);
    emptyDb.exec('CREATE TABLE unrelated (id INTEGER PRIMARY KEY)');
    emptyDb.close();
    expect(() => inspectBackupSnapshot(emptySqlite)).toThrow(BackupValidationError);

    const link = path.join(root, 'link.sqlite');
    fs.symlinkSync(emptySqlite, link);
    expect(() => inspectBackupSnapshot(link)).toThrow(BackupValidationError);

    expect(() => inspectBackupSnapshot(path.join(root, 'missing.sqlite'))).toThrow(
      BackupValidationError,
    );
  });

  it('blocks restore when another writer holds BEGIN EXCLUSIVE', async () => {
    const { dbPath, backupDir, repoRoot } = makeTempSandbox();
    const h = createDb(dbPath);
    const snap = await createBackupSnapshot(h, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-30T10:00:00.000Z'),
    });
    h.close();

    const lockHolder = new Database(dbPath);
    rawDbs.push(lockHolder);
    lockHolder.exec('BEGIN EXCLUSIVE');

    await expect(
      restoreFromBackupSnapshot(snap.snapshot.fullPath, {
        targetDbPath: dbPath,
        backupDir,
        repoRoot,
        yes: true,
      }),
    ).rejects.toThrow(BackupValidationError);
  });

  it('previews dry-run without modifying target DB, then applies --yes with pre-restore backup, WAL cleanup, and forward migration', async () => {
    const { root, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const h1 = createDb(dbPath);
    h1.db
      .insert(workouts)
      .values({
        id: 'w-old',
        externalId: 'fb-old',
        startedAt: '2026-12-01T10:00:00.000Z',
        endedAt: '2026-12-01T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 2500,
        muscleGroupsJson: '["Back"]',
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: '2026-12-01T11:00:00.000Z',
        updatedAt: '2026-12-01T11:00:00.000Z',
      })
      .run();

    const snap = await createBackupSnapshot(h1, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-01T12:00:00.000Z'),
    });

    // Mutate live DB to represent newer state that should be preserved in pre-restore safety copy
    h1.db
      .insert(workouts)
      .values({
        id: 'w-new',
        externalId: 'fb-new',
        startedAt: '2026-12-15T10:00:00.000Z',
        endedAt: '2026-12-15T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 4000,
        muscleGroupsJson: '["Legs"]',
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: '2026-12-15T11:00:00.000Z',
        updatedAt: '2026-12-15T11:00:00.000Z',
      })
      .run();
    h1.close();

    // Dry-run preview must not mutate live DB
    const preview = await restoreFromBackupSnapshot(snap.snapshot.fullPath, {
      targetDbPath: dbPath,
      backupDir,
      repoRoot,
      yes: false,
    });
    expect(preview.applied).toBe(false);
    expect(preview.preRestoreSnapshotPath).toBeNull();
    expect(preview.snapshot.tableCounts.workouts).toBe(1);

    const checkLive = createDb(dbPath);
    expect(checkLive.db.select().from(workouts).all()).toHaveLength(2);
    checkLive.close();

    // Simulate older schema snapshot (drop backup_settings + peloton_workouts + remove migrations 0004/0005)
    const olderSnapPath = path.join(root, 'older-schema.sqlite');
    fs.copyFileSync(snap.snapshot.fullPath, olderSnapPath);
    const oldDb = new Database(olderSnapPath);
    oldDb.exec('DROP TABLE peloton_workouts');
    oldDb.exec('DROP TABLE backup_settings');
    oldDb.exec(
      'DELETE FROM __drizzle_migrations WHERE rowid IN (SELECT rowid FROM __drizzle_migrations ORDER BY rowid DESC LIMIT 2)',
    );
    oldDb.close();

    // Leave stale -wal/-shm sidecars behind
    fs.writeFileSync(`${dbPath}-wal`, 'stale-wal');
    fs.writeFileSync(`${dbPath}-shm`, 'stale-shm');

    const applied = await restoreFromBackupSnapshot(olderSnapPath, {
      targetDbPath: dbPath,
      backupDir,
      repoRoot,
      yes: true,
      now: () => new Date('2026-12-30T15:00:00.000Z'),
    });
    expect(applied.applied).toBe(true);
    expect(applied.preRestoreSnapshotPath).toContain('wb2-pre-restore-2026-12-30T15-00-00-000Z.sqlite');
    expect(fs.existsSync(applied.preRestoreSnapshotPath!)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
    }

    // Verify restored DB was migrated forward (backup_settings exists) and holds w-old only
    const restored = createDb(dbPath);
    handles.push(restored);
    const restoredWorkouts = restored.db.select().from(workouts).all();
    expect(restoredWorkouts.map((w) => w.id)).toEqual(['w-old']);
    expect(
      (restored.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='backup_settings'").get() as { name: string } | undefined)?.name,
    ).toBe('backup_settings');

    // Verify pre-restore safety snapshot captured the 2 newer workouts
    const preDb = new Database(applied.preRestoreSnapshotPath!, { readonly: true });
    try {
      expect((preDb.prepare('SELECT count(*) as c FROM workouts').get() as { c: number }).c).toBe(2);
    } finally {
      preDb.close();
    }
  });

  it('supports wb2 backup, wb2 backup --list, and wb2 restore via CLI (json and markdown)', async () => {
    const { dbPath, backupDir } = makeTempSandbox();
    const h = createDb(dbPath);
    h.close();

    const backupRes = await runCli(
      ['backup', '--db', dbPath, '--backup-dir', backupDir, '--format', 'json'],
      { now: () => new Date('2026-12-30T16:00:00.000Z') },
    );
    expect(backupRes.exitCode).toBe(0);
    const parsedBackup = JSON.parse(backupRes.stdout) as { snapshot: { fullPath: string; filename: string } };
    expect(parsedBackup.snapshot.filename).toBe('wb2-backup-2026-12-30T16-00-00-000Z.sqlite');

    const listMd = await runCli([
      'backup',
      '--list',
      '--db',
      dbPath,
      '--backup-dir',
      backupDir,
      '--markdown',
    ]);
    expect(listMd.exitCode).toBe(0);
    expect(listMd.stdout).toContain('wb2-backup-2026-12-30T16-00-00-000Z.sqlite');

    const previewRes = await runCli([
      'restore',
      parsedBackup.snapshot.fullPath,
      '--db',
      dbPath,
      '--backup-dir',
      backupDir,
      '--format',
      'json',
    ]);
    expect(previewRes.exitCode).toBe(0);
    const parsedPreview = JSON.parse(previewRes.stdout) as { applied: boolean };
    expect(parsedPreview.applied).toBe(false);

    const applyMd = await runCli([
      'restore',
      parsedBackup.snapshot.fullPath,
      '--db',
      dbPath,
      '--backup-dir',
      backupDir,
      '--yes',
      '--markdown',
    ]);
    expect(applyMd.exitCode).toBe(0);
    expect(applyMd.stdout).toMatch(/Restored/i);
  });

  it('recovers a corrupted target DB by saving a wb2-pre-restore-corrupt-*.bak copy and rejects symlink target DBs', async () => {
    const { root, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const h = createDb(dbPath);
    h.db
      .insert(workouts)
      .values({
        id: 'w-good',
        externalId: 'fb-good',
        startedAt: '2026-12-20T10:00:00.000Z',
        endedAt: '2026-12-20T11:00:00.000Z',
        durationSec: 1800,
        totalVolumeKg: 1200,
        muscleGroupsJson: '["Chest"]',
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: '2026-12-20T11:00:00.000Z',
        updatedAt: '2026-12-20T11:00:00.000Z',
      })
      .run();
    const snap = await createBackupSnapshot(h, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-20T12:00:00.000Z'),
    });
    h.close();

    // Symlink target DB must be rejected fail-closed
    const symlinkTarget = path.join(root, 'target-link.sqlite');
    fs.symlinkSync(dbPath, symlinkTarget);
    await expect(
      restoreFromBackupSnapshot(snap.snapshot.fullPath, {
        targetDbPath: symlinkTarget,
        backupDir,
        repoRoot,
        yes: true,
      }),
    ).rejects.toThrow(BackupValidationError);

    // Corrupt live DB and verify restore succeeds while preserving raw corrupt file locally (never in backupDir)
    fs.writeFileSync(dbPath, 'corrupted-not-sqlite');
    const recovered = await restoreFromBackupSnapshot(snap.snapshot.fullPath, {
      targetDbPath: dbPath,
      backupDir,
      repoRoot,
      yes: true,
      now: () => new Date('2026-12-30T17:00:00.000Z'),
    });
    expect(recovered.applied).toBe(true);
    expect(recovered.preRestoreSnapshotPath).toMatch(
      /wb2-pre-restore-corrupt-2026-12-30T17-00-00-000Z\.bak$/,
    );
    expect(path.dirname(recovered.preRestoreSnapshotPath!)).toBe(path.dirname(dbPath));
    expect(fs.readdirSync(backupDir).filter((f) => f.endsWith('.bak'))).toEqual([]);
    expect(fs.readFileSync(recovered.preRestoreSnapshotPath!, 'utf8')).toBe('corrupted-not-sqlite');
    if (process.platform !== 'win32') {
      expect(fs.statSync(recovered.preRestoreSnapshotPath!).mode & 0o777).toBe(0o600);
    }

    const reopened = createDb(dbPath);
    handles.push(reopened);
    expect(reopened.db.select().from(workouts).all().map((w) => w.id)).toEqual(['w-good']);
  });

  it('rejects symlinked ancestor dirs, null-byte target paths, malformed PID files, and unknown CLI flags; renders markdown date span and directory warning', async () => {
    const { root, dbPath, backupDir, repoRoot } = makeTempSandbox();
    const h = createDb(dbPath);
    h.db
      .insert(workouts)
      .values({
        id: 'w-span',
        externalId: 'fb-span',
        startedAt: '2026-12-10T10:00:00.000Z',
        endedAt: '2026-12-10T11:00:00.000Z',
        durationSec: 1800,
        totalVolumeKg: 1000,
        muscleGroupsJson: '["Legs"]',
        dedupGroupId: null,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: '2026-12-10T11:00:00.000Z',
        updatedAt: '2026-12-10T11:00:00.000Z',
      })
      .run();
    const snap = await createBackupSnapshot(h, {
      trigger: 'manual',
      explicitBackupDir: backupDir,
      env: {},
      repoRoot,
      now: () => new Date('2026-12-10T12:00:00.000Z'),
    });
    h.close();

    // Symlinked ancestor directory on snapshotPath
    const linkedBackupDir = path.join(root, 'linked-backups');
    fs.symlinkSync(backupDir, linkedBackupDir);
    expect(() =>
      inspectBackupSnapshot(path.join(linkedBackupDir, snap.snapshot.filename)),
    ).toThrow(BackupValidationError);

    // Symlinked ancestor directory on non-existent targetDbPath
    const realTargetParent = path.join(root, 'real-target-dir');
    fs.mkdirSync(realTargetParent, { recursive: true });
    const linkedTargetParent = path.join(root, 'linked-target-dir');
    fs.symlinkSync(realTargetParent, linkedTargetParent);
    await expect(
      restoreFromBackupSnapshot(snap.snapshot.fullPath, {
        targetDbPath: path.join(linkedTargetParent, 'missing.sqlite'),
        backupDir,
        repoRoot,
        yes: true,
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Null byte in targetDbPath
    await expect(
      restoreFromBackupSnapshot(snap.snapshot.fullPath, {
        targetDbPath: path.join(root, 'bad\0.sqlite'),
        backupDir,
        repoRoot,
      }),
    ).rejects.toMatchObject({ status: 400 });

    // Malformed PID file must fail closed (409)
    fs.writeFileSync(getServerPidFilePath(dbPath), '{not valid json', { encoding: 'utf8' });
    expect(() => assertServerNotRunning(dbPath)).toThrow(BackupValidationError);
    try {
      assertServerNotRunning(dbPath);
      expect.unreachable('Expected 409 for malformed PID file');
    } catch (err) {
      expect((err as BackupValidationError).status).toBe(409);
    }
    fs.unlinkSync(getServerPidFilePath(dbPath));

    // Unknown CLI flags rejected
    const badBackupFlag = await runCli(['backup', '--bogus', '--db', dbPath]);
    expect(badBackupFlag.exitCode).toBe(1);
    expect(badBackupFlag.stderr).toContain('--bogus');

    const badRestoreFlag = await runCli([
      'restore',
      snap.snapshot.fullPath,
      '--bogus',
      '--db',
      dbPath,
    ]);
    expect(badRestoreFlag.exitCode).toBe(1);
    expect(badRestoreFlag.stderr).toContain('--bogus');

    // --list --markdown renders directory warning
    const blockingFile = path.join(root, 'blocking-dir-file');
    fs.writeFileSync(blockingFile, 'x');
    const warnList = await runCli([
      'backup',
      '--list',
      '--db',
      dbPath,
      '--backup-dir',
      blockingFile,
      '--markdown',
    ]);
    expect(warnList.exitCode).toBe(0);
    expect(warnList.stdout).toContain('**Directory warning:**');

    // restore --markdown renders workout date span
    const previewMd = await runCli([
      'restore',
      snap.snapshot.fullPath,
      '--db',
      dbPath,
      '--backup-dir',
      backupDir,
      '--markdown',
    ]);
    expect(previewMd.exitCode).toBe(0);
    expect(previewMd.stdout).toContain('**Workout date span:**');
    expect(previewMd.stdout).toContain('2026-12-10T10:00:00.000Z');
  });
});
