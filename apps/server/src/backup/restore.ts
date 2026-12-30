import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createDb, resolveDbPath } from '../db/client.js';
import { DEFAULT_REPO_ROOT } from '../shared/env.js';
import { createBackupSnapshot } from './engine.js';
import {
  assertServerNotRunning,
  defaultIsProcessAlive,
  getServerPidFilePath,
  removeServerPidFile,
  writeServerPidFile,
  type ServerPidFileContent,
} from './pid-guard.js';
import {
  assertNoUserSymlinkComponents,
  assertSafeBackupDirectory,
  BackupValidationError,
  formatUtcTimestampForFilename,
  getOrInitBackupSettings,
  resolveEffectiveBackupDir,
} from './settings.js';

export {
  assertServerNotRunning,
  defaultIsProcessAlive,
  getServerPidFilePath,
  removeServerPidFile,
  writeServerPidFile,
  type ServerPidFileContent,
};

const REQUIRED_WB2_TABLES = [
  '__drizzle_migrations',
  'app_settings',
  'workouts',
  'daily_health_metrics',
  'sync_state',
  'dedup_overrides',
  'conversations',
] as const;

export interface SnapshotInspection {
  snapshotPath: string;
  sizeBytes: number;
  integrity: 'ok';
  migrationCount: number;
  tableCounts: {
    workouts: number;
    activities: number;
    dailyHealthMetrics: number;
    sleepSessions: number;
    bodyMeasurements: number;
    dedupOverrides: number;
    conversations: number;
    pelotonWorkouts?: number;
  };
  earliestWorkoutAt: string | null;
  latestWorkoutAt: string | null;
}

export interface RestoreResult {
  applied: boolean;
  targetDbPath: string;
  preRestoreSnapshotPath: string | null;
  snapshot: SnapshotInspection;
  message: string;
}

function readCount(db: Database.Database, tableName: string): number {
  const exists = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name: string } | undefined;
  if (!exists) {
    return 0;
  }
  const row = db.prepare(`SELECT count(*) AS count FROM ${tableName}`).get() as { count: number };
  return row.count;
}

export function inspectBackupSnapshot(rawSnapshotPath: string): SnapshotInspection {
  if (typeof rawSnapshotPath !== 'string' || rawSnapshotPath.trim().length === 0) {
    throw new BackupValidationError('Snapshot path is required', { code: 'invalid_snapshot' });
  }
  if (rawSnapshotPath.includes('\0')) {
    throw new BackupValidationError('Snapshot path must not contain null bytes', {
      code: 'invalid_snapshot',
    });
  }

  const snapshotPath = path.resolve(rawSnapshotPath.trim());
  assertNoUserSymlinkComponents(snapshotPath, 'Snapshot path', 'invalid_snapshot');
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(snapshotPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new BackupValidationError(`Snapshot file not found: ${snapshotPath}`, {
        status: 404,
        code: 'snapshot_not_found',
      });
    }
    throw err;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new BackupValidationError('Snapshot path must be a regular file (symlinks rejected)', {
      status: 400,
      code: 'invalid_snapshot',
    });
  }

  let db: Database.Database;
  try {
    db = new Database(snapshotPath, { readonly: true, fileMustExist: true });
  } catch (err) {
    throw new BackupValidationError(`Snapshot is not a readable SQLite database: ${snapshotPath}`, {
      status: 400,
      code: 'invalid_snapshot',
      cause: err,
    });
  }

  try {
    const integrity = db.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new BackupValidationError(
        `Snapshot failed PRAGMA integrity_check: ${String(integrity)}`,
        { status: 400, code: 'corrupt_snapshot' },
      );
    }

    const tables = new Set(
      (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
        (r) => r.name,
      ),
    );
    const missing = REQUIRED_WB2_TABLES.filter((t) => !tables.has(t));
    if (missing.length > 0) {
      throw new BackupValidationError(
        `Snapshot is missing required WB2 tables: ${missing.join(', ')}`,
        { status: 400, code: 'invalid_schema' },
      );
    }

    const span = db
      .prepare('SELECT MIN(started_at) AS minAt, MAX(started_at) AS maxAt FROM workouts')
      .get() as { minAt: string | null; maxAt: string | null };

    return {
      snapshotPath,
      sizeBytes: stats.size,
      integrity: 'ok',
      migrationCount: readCount(db, '__drizzle_migrations'),
      tableCounts: {
        workouts: readCount(db, 'workouts'),
        activities: readCount(db, 'activities'),
        dailyHealthMetrics: readCount(db, 'daily_health_metrics'),
        sleepSessions: readCount(db, 'sleep_sessions'),
        bodyMeasurements: readCount(db, 'body_measurements'),
        dedupOverrides: readCount(db, 'dedup_overrides'),
        conversations: readCount(db, 'conversations'),
        pelotonWorkouts: readCount(db, 'peloton_workouts'),
      },
      earliestWorkoutAt: span.minAt,
      latestWorkoutAt: span.maxAt,
    };
  } catch (err) {
    if (err instanceof BackupValidationError) {
      throw err;
    }
    throw new BackupValidationError(`Snapshot verification failed: ${err instanceof Error ? err.message : String(err)}`, {
      status: 400,
      code: 'invalid_snapshot',
      cause: err,
    });
  } finally {
    db.close();
  }
}

function isSqliteCorruptionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'SQLITE_NOTADB' ||
    code === 'SQLITE_CORRUPT' ||
    /not a database|malformed|corrupt/i.test(msg)
  );
}

function isSqliteLockError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'SQLITE_BUSY' ||
    code === 'SQLITE_LOCKED' ||
    /database is locked|busy/i.test(msg)
  );
}

function copyFileStrict0600(srcPath: string, destPath: string): void {
  const isPosix = process.platform !== 'win32';
  const flags =
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    fs.constants.O_WRONLY |
    (isPosix && fs.constants.O_NOFOLLOW ? fs.constants.O_NOFOLLOW : 0);
  const srcFd = fs.openSync(srcPath, fs.constants.O_RDONLY);
  let destFd: number | null = null;
  try {
    destFd = isPosix ? fs.openSync(destPath, flags, 0o600) : fs.openSync(destPath, flags);
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    while (true) {
      const bytesRead = fs.readSync(srcFd, buffer, 0, buffer.length, null);
      if (bytesRead === 0) break;
      let offset = 0;
      while (offset < bytesRead) {
        offset += fs.writeSync(destFd, buffer, offset, bytesRead - offset);
      }
    }
    fs.fsyncSync(destFd);
  } finally {
    if (destFd !== null) fs.closeSync(destFd);
    fs.closeSync(srcFd);
  }
}

function assertSafeTargetDbFile(resolvedTarget: string): boolean {
  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(resolvedTarget);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }
    throw err;
  }
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new BackupValidationError('Target database path must be a regular file (symlinks rejected)', {
      status: 400,
      code: 'invalid_target',
    });
  }
  return true;
}

function assertExclusiveTargetAccess(targetDbPath: string): void {
  if (!fs.existsSync(targetDbPath)) {
    return;
  }
  let probe: Database.Database;
  try {
    probe = new Database(targetDbPath);
  } catch (err) {
    if (isSqliteCorruptionError(err)) {
      return;
    }
    throw err;
  }
  try {
    probe.pragma('busy_timeout = 0');
    probe.exec('BEGIN EXCLUSIVE');
    probe.exec('ROLLBACK');
  } catch (err) {
    if (isSqliteCorruptionError(err)) {
      return;
    }
    if (isSqliteLockError(err)) {
      throw new BackupValidationError(
        'Target SQLite database is currently locked by another process. Stop wb2-server and any active wb2 commands before restoring.',
        { status: 409, code: 'db_locked', cause: err },
      );
    }
    throw err;
  } finally {
    probe.close();
  }
}

function removeSidecarIfExists(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw err;
    }
  }
}

function preserveCorruptTargetCopy(resolvedTarget: string, nowDate: Date): string {
  // Keep raw unscrubbed corrupt DB copies strictly beside the local DB, never in backupDir.
  const localDir = path.dirname(resolvedTarget);
  let cursorMs = nowDate.getTime();
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const bakPath = path.join(
      localDir,
      `wb2-pre-restore-corrupt-${formatUtcTimestampForFilename(new Date(cursorMs))}.bak`,
    );
    if (!fs.existsSync(bakPath)) {
      copyFileStrict0600(resolvedTarget, bakPath);
      return bakPath;
    }
    cursorMs += 1;
  }
  throw new BackupValidationError('Could not allocate unique corrupt target backup filename', {
    status: 500,
    code: 'filename_collision',
  });
}

export async function restoreFromBackupSnapshot(
  rawSnapshotPath: string,
  options?: {
    targetDbPath?: string;
    backupDir?: string;
    repoRoot?: string;
    env?: NodeJS.ProcessEnv;
    yes?: boolean;
    now?: () => Date;
    isProcessAlive?: (pid: number) => 'alive' | 'dead' | 'eperm';
  },
): Promise<RestoreResult> {
  if (options?.targetDbPath !== undefined) {
    if (
      typeof options.targetDbPath !== 'string' ||
      options.targetDbPath.trim().length === 0 ||
      options.targetDbPath.includes('\0')
    ) {
      throw new BackupValidationError(
        'Target database path must be a non-empty path without null bytes',
        { status: 400, code: 'invalid_target' },
      );
    }
  }
  const targetDbPath = resolveDbPath(options?.targetDbPath);
  if (targetDbPath.includes('\0')) {
    throw new BackupValidationError('Target database path must not contain null bytes', {
      status: 400,
      code: 'invalid_target',
    });
  }
  if (targetDbPath === ':memory:') {
    throw new BackupValidationError('Cannot restore onto an :memory: database', {
      status: 400,
      code: 'invalid_target',
    });
  }
  const resolvedTarget = path.resolve(targetDbPath);
  const snapshot = inspectBackupSnapshot(rawSnapshotPath);
  assertNoUserSymlinkComponents(resolvedTarget, 'Target database path', 'invalid_target');
  const targetExists = assertSafeTargetDbFile(resolvedTarget);

  if (targetExists && fs.realpathSync(snapshot.snapshotPath) === fs.realpathSync(resolvedTarget)) {
    throw new BackupValidationError('Cannot restore a database file onto itself', {
      status: 400,
      code: 'invalid_target',
    });
  }

  assertServerNotRunning(resolvedTarget, { isProcessAlive: options?.isProcessAlive });
  if (targetExists) {
    assertExclusiveTargetAccess(resolvedTarget);
  }

  if (!options?.yes) {
    return {
      applied: false,
      targetDbPath: resolvedTarget,
      preRestoreSnapshotPath: null,
      snapshot,
      message: 'Dry-run verification passed. Re-run with --yes to apply this restore.',
    };
  }

  const nowDate = options?.now ? options.now() : new Date();
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  let preRestoreSnapshotPath: string | null = null;

  if (targetExists) {
    try {
      const liveHandle = createDb(resolvedTarget);
      try {
        const storedSettings = getOrInitBackupSettings(liveHandle, {
          env: options?.env,
          repoRoot,
          now: nowDate,
          explicitBackupDir: options?.backupDir,
        });
        const { effectiveBackupDir } = resolveEffectiveBackupDir(
          liveHandle,
          storedSettings.backupDir,
          { env: options?.env, repoRoot, explicitBackupDir: options?.backupDir },
        );
        const safeBackupDir = assertSafeBackupDirectory(effectiveBackupDir, {
          dbPath: resolvedTarget,
          repoRoot,
          createIfMissing: true,
        });
        const safety = await createBackupSnapshot(liveHandle, {
          kind: 'pre-restore',
          trigger: 'manual',
          explicitBackupDir: safeBackupDir,
          env: options?.env,
          repoRoot,
          now: () => nowDate,
        });
        preRestoreSnapshotPath = safety.snapshot.fullPath;
      } finally {
        liveHandle.close();
      }
    } catch (err) {
      if (!isSqliteCorruptionError(err)) {
        throw err;
      }
      preRestoreSnapshotPath = preserveCorruptTargetCopy(resolvedTarget, nowDate);
    }
  }

  const isPosix = process.platform !== 'win32';
  const targetDir = path.dirname(resolvedTarget);
  fs.mkdirSync(targetDir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
  const tempPath = `${resolvedTarget}.restore-${crypto.randomUUID()}.tmp`;
  try {
    copyFileStrict0600(snapshot.snapshotPath, tempPath);
    removeSidecarIfExists(`${resolvedTarget}-wal`);
    removeSidecarIfExists(`${resolvedTarget}-shm`);
    removeSidecarIfExists(`${resolvedTarget}-journal`);
    fs.renameSync(tempPath, resolvedTarget);
  } catch (err) {
    removeSidecarIfExists(tempPath);
    throw err;
  }

  // Open through createDb to apply any forward-only Drizzle migrations and re-enable WAL.
  const migrated = createDb(resolvedTarget);
  migrated.close();

  return {
    applied: true,
    targetDbPath: resolvedTarget,
    preRestoreSnapshotPath,
    snapshot,
    message:
      'Restored Backup Snapshot successfully. Restart wb2-server and reconnect Fitbod / Google Health (and re-enter any SQLite-saved LLM API keys).',
  };
}
