import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type {
  BackupSnapshotInfo,
  BackupSnapshotKind,
  BackupStatusResponse,
  BackupTrigger,
  DeleteBackupSnapshotResponse,
  RunBackupResponse,
} from '@wb2/core/types';
import type { Wb2Database, Wb2DbHandle } from '../db/client.js';
import { DEFAULT_REPO_ROOT } from '../shared/env.js';
import { compareUtf16 } from '../shared/sort.js';
import { createDbSingleFlight } from '../shared/sync-state.js';
import {
  assertSafeBackupDirectory,
  AUTO_BACKUP_INTERVAL_MS,
  BACKUP_FILENAME_RE,
  BackupValidationError,
  clearDeletedLatestBackupFilename,
  formatUtcTimestampForFilename,
  getOrInitBackupSettings,
  recordBackupError,
  recordBackupOutcome,
  resolveEffectiveBackupDir,
  sanitizeBackupErrorMessage,
  type BackupSettingsContextOptions,
} from './settings.js';

export interface CreateBackupOptions extends Omit<BackupSettingsContextOptions, 'now'> {
  kind?: BackupSnapshotKind;
  trigger?: BackupTrigger;
  now?: () => Date;
}

export interface AutoBackupResult {
  ran: boolean;
  snapshot?: BackupSnapshotInfo;
  error?: string;
}

const backupQueueBySqlite = new WeakMap<Database.Database, Promise<unknown>>();
const autoBackupSingleFlight = createDbSingleFlight<AutoBackupResult>();

function parseTimestampFromFilename(filename: string): string {
  const match = /(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.sqlite$/.exec(filename);
  if (!match) {
    return new Date(0).toISOString();
  }
  return `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`;
}

function formatRestoreCommand(fullPath: string): string {
  return `pnpm wb2 restore "${fullPath}" --yes`;
}

function allocateUniqueSnapshotPath(
  backupDir: string,
  kind: BackupSnapshotKind,
  baseDate: Date,
): { filename: string; fullPath: string; createdAt: string } {
  const prefix = kind === 'pre-restore' ? 'wb2-pre-restore-' : 'wb2-backup-';
  let cursorMs = baseDate.getTime();
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    const candidateDate = new Date(cursorMs);
    const filename = `${prefix}${formatUtcTimestampForFilename(candidateDate)}.sqlite`;
    const fullPath = path.join(backupDir, filename);
    if (!fs.existsSync(fullPath)) {
      return { filename, fullPath, createdAt: candidateDate.toISOString() };
    }
    cursorMs += 1;
  }
  throw new BackupValidationError('Could not allocate unique Backup Snapshot filename', {
    status: 500,
    code: 'filename_collision',
  });
}

function removeFileQuietly(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      // Ignore cleanup failures so the original error surfaces cleanly.
    }
  }
}

function hasTable(db: Database.Database, tableName: string): boolean {
  const row = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(tableName) as { name: string } | undefined;
  return row !== undefined;
}

function getTableColumns(db: Database.Database, tableName: string): Set<string> {
  const rows = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  return new Set(rows.map((r) => r.name));
}

function scrubBackupDatabase(tempPath: string): void {
  const tempDb = new Database(tempPath);
  try {
    tempDb.pragma('foreign_keys = ON');
    // Zero deleted rows in-place before VACUUM rebuilds the file from live pages only.
    tempDb.pragma('secure_delete = ON');

    const scrubTx = tempDb.transaction(() => {
      if (hasTable(tempDb, 'oauth_tokens')) {
        tempDb.prepare('DELETE FROM oauth_tokens').run();
      }
      if (hasTable(tempDb, 'oauth_refresh_locks')) {
        tempDb.prepare('DELETE FROM oauth_refresh_locks').run();
      }
      if (hasTable(tempDb, 'llm_settings')) {
        const cols = getTableColumns(tempDb, 'llm_settings');
        const keyCols = [
          'gemini_api_key',
          'anthropic_api_key',
          'openai_api_key',
          'openai_compatible_api_key',
        ].filter((c) => cols.has(c));
        if (keyCols.length > 0) {
          tempDb
            .prepare(`UPDATE llm_settings SET ${keyCols.map((c) => `${c} = NULL`).join(', ')}`)
            .run();
        }
      }
      if (hasTable(tempDb, 'sync_state')) {
        // Keep sync_cursor and last_synced_at so reconnecting resumes incrementally.
        tempDb
          .prepare(
            "UPDATE sync_state SET status = 'disconnected', last_error_code = NULL, last_error_message = NULL",
          )
          .run();
      }
    });
    scrubTx();

    // Convert snapshot to single-file DELETE journal mode so no -wal/-shm sidecars exist.
    tempDb.pragma('journal_mode = DELETE');
    // Rebuild outside any transaction so freelist pages and previously rotated tokens are purged.
    tempDb.exec('VACUUM');
    const integrity = tempDb.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') {
      throw new BackupValidationError(`Backup Snapshot integrity check failed: ${String(integrity)}`, {
        status: 500,
        code: 'integrity_check_failed',
      });
    }
  } finally {
    tempDb.close();
  }
}

async function runSerialized<T>(sqlite: Database.Database, task: () => Promise<T>): Promise<T> {
  const prev = backupQueueBySqlite.get(sqlite) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const tracked = next
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (backupQueueBySqlite.get(sqlite) === tracked) {
        backupQueueBySqlite.delete(sqlite);
      }
    });
  backupQueueBySqlite.set(sqlite, tracked);
  return next;
}

export function listBackupSnapshots(backupDir: string): BackupSnapshotInfo[] {
  const resolvedDir = path.resolve(backupDir);
  if (!fs.existsSync(resolvedDir)) {
    return [];
  }
  const dirStats = fs.lstatSync(resolvedDir);
  if (dirStats.isSymbolicLink() || !dirStats.isDirectory()) {
    return [];
  }
  const realDir = fs.realpathSync(resolvedDir);
  const entries = fs.readdirSync(resolvedDir);
  const snapshots: BackupSnapshotInfo[] = [];

  for (const filename of entries) {
    const match = BACKUP_FILENAME_RE.exec(filename);
    if (!match) {
      continue;
    }
    const candidatePath = path.resolve(resolvedDir, filename);
    if (path.dirname(candidatePath) !== resolvedDir) {
      continue;
    }
    let stats: fs.Stats;
    try {
      stats = fs.lstatSync(candidatePath);
    } catch {
      // Skip entries concurrently deleted or unreadable during directory enumeration.
      continue;
    }
    if (stats.isSymbolicLink() || !stats.isFile()) {
      continue;
    }
    const realFile = fs.realpathSync(candidatePath);
    if (!realFile.startsWith(`${realDir}${path.sep}`)) {
      continue;
    }
    const kind: BackupSnapshotKind = match[1] === 'pre-restore' ? 'pre-restore' : 'backup';
    snapshots.push({
      filename,
      fullPath: candidatePath,
      kind,
      sizeBytes: stats.size,
      createdAt: parseTimestampFromFilename(filename),
      restoreCommand: formatRestoreCommand(candidatePath),
    });
  }

  snapshots.sort(
    (a, b) => compareUtf16(b.createdAt, a.createdAt) || compareUtf16(b.filename, a.filename),
  );
  return snapshots;
}

export function pruneBackupSnapshots(backupDir: string, retentionCount: number): string[] {
  const backups = listBackupSnapshots(backupDir).filter((s) => s.kind === 'backup');
  if (backups.length <= retentionCount) {
    return [];
  }
  const resolvedDir = path.resolve(backupDir);
  const realDir = fs.realpathSync(resolvedDir);
  const toPrune = backups.slice(retentionCount);
  const pruned: string[] = [];

  for (const snap of toPrune) {
    const candidatePath = path.resolve(resolvedDir, snap.filename);
    if (path.dirname(candidatePath) !== resolvedDir) {
      continue;
    }
    try {
      const stats = fs.lstatSync(candidatePath);
      if (stats.isSymbolicLink() || !stats.isFile()) {
        continue;
      }
      if (!fs.realpathSync(candidatePath).startsWith(`${realDir}${path.sep}`)) {
        continue;
      }
      fs.unlinkSync(candidatePath);
      pruned.push(snap.filename);
    } catch {
      // Skip files concurrently removed or unreadable during pruning.
    }
  }
  return pruned;
}

export async function createBackupSnapshot(
  handle: Wb2DbHandle,
  options?: CreateBackupOptions,
): Promise<RunBackupResponse> {
  return runSerialized(handle.sqlite, async () => {
    const nowDate = options?.now ? options.now() : new Date();
    const kind: BackupSnapshotKind = options?.kind ?? 'backup';
    const trigger: BackupTrigger = options?.trigger ?? 'manual';
    const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
    const settingsOpts: BackupSettingsContextOptions = {
      env: options?.env,
      repoRoot,
      now: nowDate,
      explicitBackupDir: options?.explicitBackupDir,
    };

    const currentSettings = getOrInitBackupSettings(handle, settingsOpts);
    const { effectiveBackupDir } = resolveEffectiveBackupDir(
      handle,
      currentSettings.backupDir,
      settingsOpts,
    );

    const isPosix = process.platform !== 'win32';
    let tempPath: string | null = null;

    try {
      const backupDir = assertSafeBackupDirectory(effectiveBackupDir, {
        dbPath: handle.dbPath,
        repoRoot,
        createIfMissing: true,
      });

      const target = allocateUniqueSnapshotPath(backupDir, kind, nowDate);
      tempPath = path.join(backupDir, `.wb2-backup-${crypto.randomUUID()}.tmp`);

      if (isPosix) {
        const fd = fs.openSync(
          tempPath,
          fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
          0o600,
        );
        fs.closeSync(fd);
      }

      await handle.sqlite.backup(tempPath);
      scrubBackupDatabase(tempPath);

      removeFileQuietly(`${tempPath}-wal`);
      removeFileQuietly(`${tempPath}-shm`);
      removeFileQuietly(`${tempPath}-journal`);
      if (isPosix) {
        fs.chmodSync(tempPath, 0o600);
      }

      fs.renameSync(tempPath, target.fullPath);
      tempPath = null;

      const sizeBytes = fs.statSync(target.fullPath).size;
      const snapshot: BackupSnapshotInfo = {
        filename: target.filename,
        fullPath: target.fullPath,
        kind,
        sizeBytes,
        createdAt: target.createdAt,
        restoreCommand: formatRestoreCommand(target.fullPath),
      };

      let prunedFilenames: string[] = [];
      if (kind === 'backup') {
        prunedFilenames = pruneBackupSnapshots(backupDir, currentSettings.retentionCount);
        recordBackupOutcome(handle, {
          filename: snapshot.filename,
          sizeBytes: snapshot.sizeBytes,
          trigger,
          atIso: nowDate.toISOString(),
        });
      }

      const nextSettings = getOrInitBackupSettings(handle, settingsOpts);
      const snapshots = listBackupSnapshots(backupDir);
      return {
        snapshot,
        prunedFilenames,
        settings: nextSettings,
        snapshots,
      };
    } catch (err) {
      if (tempPath) {
        removeFileQuietly(tempPath);
        removeFileQuietly(`${tempPath}-wal`);
        removeFileQuietly(`${tempPath}-shm`);
        removeFileQuietly(`${tempPath}-journal`);
      }
      if (kind === 'backup') {
        recordBackupError(handle, sanitizeBackupErrorMessage(err), nowDate.toISOString());
      }
      throw err;
    }
  });
}

export function getBackupStatus(
  handle: Wb2DbHandle,
  options?: BackupSettingsContextOptions,
): BackupStatusResponse {
  const settings = getOrInitBackupSettings(handle, options);
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  let directoryWritable = true;
  let directoryError: string | null = null;
  let snapshots: BackupSnapshotInfo[] = [];

  try {
    const safeDir = assertSafeBackupDirectory(settings.effectiveBackupDir, {
      dbPath: handle.dbPath,
      repoRoot,
      createIfMissing: false,
    });
    if (fs.existsSync(safeDir)) {
      fs.accessSync(safeDir, fs.constants.R_OK | fs.constants.W_OK);
      snapshots = listBackupSnapshots(safeDir);
    } else {
      let ancestor = path.dirname(safeDir);
      while (!fs.existsSync(ancestor)) {
        const next = path.dirname(ancestor);
        if (next === ancestor) break;
        ancestor = next;
      }
      fs.accessSync(ancestor, fs.constants.W_OK);
    }
  } catch (err) {
    directoryWritable = false;
    directoryError = sanitizeBackupErrorMessage(err);
  }

  return {
    settings,
    snapshots,
    directoryWritable,
    directoryError,
  };
}

export function deleteBackupSnapshot(
  handle: Wb2DbHandle,
  filename: string,
  options?: BackupSettingsContextOptions,
): DeleteBackupSnapshotResponse {
  if (typeof filename !== 'string' || !BACKUP_FILENAME_RE.test(filename)) {
    throw new BackupValidationError('Invalid Backup Snapshot filename', {
      status: 400,
      code: 'invalid_filename',
    });
  }

  const nowDate = options?.now ?? new Date();
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  const settings = getOrInitBackupSettings(handle, { ...options, now: nowDate });
  const safeDir = assertSafeBackupDirectory(settings.effectiveBackupDir, {
    dbPath: handle.dbPath,
    repoRoot,
    createIfMissing: false,
  });

  if (!fs.existsSync(safeDir)) {
    throw new BackupValidationError(`Backup Snapshot not found: ${filename}`, {
      status: 404,
      code: 'snapshot_not_found',
    });
  }

  const resolvedDir = path.resolve(safeDir);
  const candidatePath = path.resolve(resolvedDir, filename);
  if (path.dirname(candidatePath) !== resolvedDir) {
    throw new BackupValidationError('Snapshot path escapes backup directory', {
      status: 400,
      code: 'invalid_filename',
    });
  }

  let stats: fs.Stats;
  try {
    stats = fs.lstatSync(candidatePath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new BackupValidationError(`Backup Snapshot not found: ${filename}`, {
        status: 404,
        code: 'snapshot_not_found',
      });
    }
    throw err;
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new BackupValidationError('Refusing to delete symlink or non-regular file', {
      status: 400,
      code: 'invalid_filename',
    });
  }

  const realDir = fs.realpathSync(resolvedDir);
  const realCandidate = fs.realpathSync(candidatePath);
  if (!realCandidate.startsWith(`${realDir}${path.sep}`)) {
    throw new BackupValidationError('Snapshot target resolves outside backup directory', {
      status: 400,
      code: 'invalid_filename',
    });
  }

  fs.unlinkSync(candidatePath);
  // Preserve lastBackupAt so the 24h post-sync debounce stays honest.
  clearDeletedLatestBackupFilename(handle, filename, nowDate.toISOString());

  return {
    deleted: true,
    filename,
    settings: getOrInitBackupSettings(handle, { ...options, now: nowDate }),
    snapshots: listBackupSnapshots(resolvedDir),
  };
}

export async function maybeRunPostSyncAutoBackup(
  handle: Wb2DbHandle,
  options?: Omit<BackupSettingsContextOptions, 'now'> & { now?: () => Date },
): Promise<AutoBackupResult> {
  return autoBackupSingleFlight(handle.db as Wb2Database, async () => {
    const nowDate = options?.now ? options.now() : new Date();
    const nowMs = nowDate.getTime();
    const settingsOpts: BackupSettingsContextOptions = {
      env: options?.env,
      repoRoot: options?.repoRoot,
      now: nowDate,
      explicitBackupDir: options?.explicitBackupDir,
    };

    try {
      const settings = getOrInitBackupSettings(handle, settingsOpts);
      if (!settings.autoBackupEnabled) {
        return { ran: false };
      }

      const { hasExplicitDir } = resolveEffectiveBackupDir(handle, settings.backupDir, settingsOpts);
      if (handle.dbPath === ':memory:' && !hasExplicitDir) {
        return { ran: false };
      }

      if (settings.lastBackupAt) {
        const lastMs = Date.parse(settings.lastBackupAt);
        if (Number.isFinite(lastMs) && nowMs - lastMs < AUTO_BACKUP_INTERVAL_MS) {
          return { ran: false };
        }
      }

      const result = await createBackupSnapshot(handle, {
        kind: 'backup',
        trigger: 'post-sync',
        env: options?.env,
        repoRoot: options?.repoRoot,
        explicitBackupDir: options?.explicitBackupDir,
        now: () => nowDate,
      });
      return { ran: true, snapshot: result.snapshot };
    } catch (err) {
      return { ran: false, error: sanitizeBackupErrorMessage(err) };
    }
  });
}
