import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createDb, resolveDbPath } from '../db/client.js';
import { DEFAULT_REPO_ROOT } from '../shared/env.js';
import { createBackupSnapshot } from './engine.js';
import {
  assertSafeBackupDirectory,
  BackupValidationError,
  getOrInitBackupSettings,
  resolveEffectiveBackupDir,
} from './settings.js';

const REQUIRED_WB2_TABLES = [
  '__drizzle_migrations',
  'app_settings',
  'workouts',
  'daily_health_metrics',
  'sync_state',
  'dedup_overrides',
  'conversations',
] as const;

export interface ServerPidFileContent {
  pid: number;
  startedAt: string;
  dbPath: string;
}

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

export function getServerPidFilePath(dbPath: string): string {
  return `${path.resolve(dbPath)}.server.pid`;
}

export function writeServerPidFile(
  dbPath: string,
  meta?: { pid?: number; startedAt?: string },
): string | null {
  if (dbPath === ':memory:') {
    return null;
  }
  const resolvedDbPath = path.resolve(dbPath);
  const pidPath = getServerPidFilePath(resolvedDbPath);
  const payload: ServerPidFileContent = {
    pid: meta?.pid ?? process.pid,
    startedAt: meta?.startedAt ?? new Date().toISOString(),
    dbPath: resolvedDbPath,
  };
  const dir = path.dirname(pidPath);
  const isPosix = process.platform !== 'win32';
  fs.mkdirSync(dir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
  fs.writeFileSync(pidPath, JSON.stringify(payload, null, 2), {
    encoding: 'utf8',
    ...(isPosix ? { mode: 0o600 } : {}),
  });
  return pidPath;
}

export function removeServerPidFile(dbPath: string, expectedPid = process.pid): void {
  if (dbPath === ':memory:') {
    return;
  }
  const pidPath = getServerPidFilePath(dbPath);
  try {
    const raw = fs.readFileSync(pidPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ServerPidFileContent>;
    if (parsed.pid !== expectedPid) {
      return;
    }
    fs.unlinkSync(pidPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Ignore stale/malformed PID cleanup errors on shutdown.
    }
  }
}

export function defaultIsProcessAlive(pid: number): 'alive' | 'dead' | 'eperm' {
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ESRCH') {
      return 'dead';
    }
    if (code === 'EPERM') {
      return 'eperm';
    }
    return 'alive';
  }
}

export function assertServerNotRunning(
  targetDbPath: string,
  options?: { isProcessAlive?: (pid: number) => 'alive' | 'dead' | 'eperm' },
): void {
  if (targetDbPath === ':memory:') {
    return;
  }
  const pidPath = getServerPidFilePath(targetDbPath);
  if (!fs.existsSync(pidPath)) {
    return;
  }
  let parsed: Partial<ServerPidFileContent>;
  try {
    parsed = JSON.parse(fs.readFileSync(pidPath, 'utf8')) as Partial<ServerPidFileContent>;
  } catch {
    return;
  }
  if (typeof parsed.pid !== 'number' || !Number.isInteger(parsed.pid) || parsed.pid <= 0) {
    return;
  }
  const probe = options?.isProcessAlive ?? defaultIsProcessAlive;
  const state = probe(parsed.pid);
  if (state === 'alive' || state === 'eperm') {
    throw new BackupValidationError(
      `wb2-server appears to be running (PID ${parsed.pid}, ${pidPath}). Stop wb2-server before running wb2 restore.`,
      { status: 409, code: 'server_running' },
    );
  }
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

function formatUtcBakTimestamp(date: Date): string {
  return date.toISOString().replace(/:/g, '-').replace('.', '-');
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

function preserveCorruptTargetCopy(
  resolvedTarget: string,
  nowDate: Date,
  options: { backupDir?: string; env?: NodeJS.ProcessEnv; repoRoot: string },
): string {
  const envDir = (options.env !== undefined ? options.env : process.env).WB2_BACKUP_DIR?.trim();
  const rawDir =
    options.backupDir?.trim() ||
    (envDir && envDir.length > 0 ? envDir : path.join(path.dirname(resolvedTarget), 'backups'));
  const safeBackupDir = assertSafeBackupDirectory(rawDir, {
    dbPath: resolvedTarget,
    repoRoot: options.repoRoot,
    createIfMissing: true,
  });
  const isPosix = process.platform !== 'win32';
  const bakPath = path.join(
    safeBackupDir,
    `wb2-pre-restore-corrupt-${formatUtcBakTimestamp(nowDate)}.bak`,
  );
  fs.copyFileSync(resolvedTarget, bakPath);
  if (isPosix) {
    fs.chmodSync(bakPath, 0o600);
  }
  return bakPath;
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
  const targetDbPath = resolveDbPath(options?.targetDbPath);
  if (targetDbPath === ':memory:') {
    throw new BackupValidationError('Cannot restore onto an :memory: database', {
      status: 400,
      code: 'invalid_target',
    });
  }
  const resolvedTarget = path.resolve(targetDbPath);
  const snapshot = inspectBackupSnapshot(rawSnapshotPath);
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
      preRestoreSnapshotPath = preserveCorruptTargetCopy(resolvedTarget, nowDate, {
        backupDir: options?.backupDir,
        env: options?.env,
        repoRoot,
      });
    }
  }

  const isPosix = process.platform !== 'win32';
  const targetDir = path.dirname(resolvedTarget);
  fs.mkdirSync(targetDir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
  const tempPath = `${resolvedTarget}.restore-${crypto.randomUUID()}.tmp`;
  try {
    fs.copyFileSync(snapshot.snapshotPath, tempPath);
    if (isPosix) {
      fs.chmodSync(tempPath, 0o600);
    }
    removeSidecarIfExists(`${resolvedTarget}-wal`);
    removeSidecarIfExists(`${resolvedTarget}-shm`);
    removeSidecarIfExists(`${resolvedTarget}-journal`);
    fs.renameSync(tempPath, resolvedTarget);
    if (isPosix) {
      fs.chmodSync(resolvedTarget, 0o600);
    }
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
