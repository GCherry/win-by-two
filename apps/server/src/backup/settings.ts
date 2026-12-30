import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import {
  BACKUP_RETENTION_MAX,
  BACKUP_RETENTION_MIN,
  type BackupSettings,
  type BackupTrigger,
  type UpdateBackupSettingsInput,
} from '@wb2/core/types';
import type { Wb2DbHandle } from '../db/client.js';
import { backupSettings } from '../db/schema.js';
import { DEFAULT_REPO_ROOT } from '../shared/env.js';

export { BACKUP_RETENTION_MAX, BACKUP_RETENTION_MIN };

const SETTINGS_ROW_ID = 1;

export const DEFAULT_BACKUP_RETENTION = 14;
export const AUTO_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const BACKUP_FILENAME_RE =
  /^wb2-(backup|pre-restore)-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$/;

export function formatUtcTimestampForFilename(date: Date): string {
  return date.toISOString().replace(/:/g, '-').replace('.', '-');
}

export class BackupValidationError extends Error {
  readonly status: 400 | 404 | 409 | 500;
  readonly code: string;

  constructor(
    message: string,
    options?: { status?: 400 | 404 | 409 | 500; code?: string; cause?: unknown },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'BackupValidationError';
    this.status = options?.status ?? 400;
    this.code = options?.code ?? 'backup_validation_error';
  }
}

export interface BackupSettingsContextOptions {
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  now?: Date;
  explicitBackupDir?: string;
}

export function sanitizeBackupErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  return cleaned.length > 300 ? `${cleaned.slice(0, 297)}...` : cleaned || 'Backup failed';
}

function getEnvBackupDir(env?: NodeJS.ProcessEnv): string | null {
  const source = env !== undefined ? env : process.env;
  const raw = source.WB2_BACKUP_DIR?.trim();
  return raw && raw.length > 0 ? raw : null;
}

function realpathOrLexical(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const missingSegments: string[] = [];
  let cursor = resolved;
  while (true) {
    try {
      const real = fs.realpathSync(cursor);
      return missingSegments.length > 0 ? path.join(real, ...missingSegments.reverse()) : real;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        return resolved;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return resolved;
      }
      missingSegments.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function assertNoUserSymlinkComponents(
  resolvedTarget: string,
  label = 'Backup directory',
  code = 'invalid_backup_dir',
): void {
  const fsRoot = path.parse(resolvedTarget).root;
  const tmpCandidates = [path.resolve(os.tmpdir()), realpathOrLexical(os.tmpdir())];
  let startRoot = fsRoot;
  for (const tmp of tmpCandidates) {
    if (resolvedTarget === tmp || resolvedTarget.startsWith(`${tmp}${path.sep}`)) {
      if (tmp.length > startRoot.length) {
        startRoot = tmp;
      }
    }
  }

  const relative = path.relative(startRoot, resolvedTarget);
  if (!relative || relative.startsWith('..')) {
    return;
  }

  let current = startRoot;
  for (const segment of relative.split(path.sep)) {
    if (!segment) continue;
    current = path.join(current, segment);
    let stats: fs.Stats;
    try {
      stats = fs.lstatSync(current);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        break;
      }
      throw new BackupValidationError(`Cannot inspect ${label.toLowerCase()} "${current}"`, {
        status: 400,
        code,
        cause: err,
      });
    }
    if (stats.isSymbolicLink()) {
      throw new BackupValidationError(`${label} must not traverse or target a symlink`, {
        status: 400,
        code,
      });
    }
  }
}

export function assertSafeBackupDirectory(
  rawDir: string,
  options: { dbPath: string; repoRoot?: string; createIfMissing?: boolean },
): string {
  if (typeof rawDir !== 'string' || rawDir.trim().length === 0) {
    throw new BackupValidationError('Backup directory must be a non-empty path', {
      code: 'invalid_backup_dir',
    });
  }
  if (rawDir.includes('\0')) {
    throw new BackupValidationError('Backup directory must not contain null bytes', {
      code: 'invalid_backup_dir',
    });
  }

  const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
  const trimmed = rawDir.trim();
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(repoRoot, trimmed);

  assertNoUserSymlinkComponents(resolved);

  const canonical = realpathOrLexical(resolved);
  const fsRoot = path.parse(canonical).root;
  if (canonical === fsRoot) {
    throw new BackupValidationError('Backup directory cannot be the filesystem root', {
      code: 'invalid_backup_dir',
    });
  }

  const canonicalRepoRoot = realpathOrLexical(repoRoot);
  if (canonical === canonicalRepoRoot) {
    throw new BackupValidationError('Backup directory cannot be the repository root', {
      code: 'invalid_backup_dir',
    });
  }

  if (options.dbPath !== ':memory:') {
    const canonicalDbPath = realpathOrLexical(options.dbPath);
    const canonicalDbDir = realpathOrLexical(path.dirname(options.dbPath));
    if (canonical === canonicalDbPath || canonical === canonicalDbDir) {
      throw new BackupValidationError(
        'Backup directory cannot be the live SQLite database directory (choose a subfolder like data/backups or an external folder)',
        { code: 'invalid_backup_dir' },
      );
    }
  }

  const isPosix = process.platform !== 'win32';
  if (fs.existsSync(resolved)) {
    const stats = fs.lstatSync(resolved);
    if (stats.isSymbolicLink()) {
      throw new BackupValidationError('Backup directory must not be a symlink', {
        code: 'invalid_backup_dir',
      });
    }
    if (!stats.isDirectory()) {
      throw new BackupValidationError('Backup directory path exists but is not a directory', {
        code: 'invalid_backup_dir',
      });
    }
  } else if (options.createIfMissing) {
    try {
      fs.mkdirSync(resolved, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
      if (isPosix) {
        const realTmp = realpathOrLexical(os.tmpdir());
        if (canonical !== realTmp) {
          fs.chmodSync(resolved, 0o700);
        }
      }
    } catch (err) {
      throw new BackupValidationError(
        `Cannot create backup directory "${resolved}": ${sanitizeBackupErrorMessage(err)}`,
        { status: 400, code: 'invalid_backup_dir', cause: err },
      );
    }
    const createdStats = fs.lstatSync(resolved);
    if (createdStats.isSymbolicLink() || !createdStats.isDirectory()) {
      throw new BackupValidationError('Created backup directory failed safety check', {
        code: 'invalid_backup_dir',
      });
    }
  }

  return resolved;
}

export function resolveEffectiveBackupDir(
  handle: Wb2DbHandle,
  storedBackupDir: string | null,
  options?: BackupSettingsContextOptions,
): { effectiveBackupDir: string; isEnvOverride: boolean; hasExplicitDir: boolean } {
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;
  if (options?.explicitBackupDir?.trim()) {
    return {
      effectiveBackupDir: path.isAbsolute(options.explicitBackupDir.trim())
        ? path.resolve(options.explicitBackupDir.trim())
        : path.resolve(repoRoot, options.explicitBackupDir.trim()),
      isEnvOverride: false,
      hasExplicitDir: true,
    };
  }

  const envDir = getEnvBackupDir(options?.env);
  if (envDir) {
    return {
      effectiveBackupDir: path.isAbsolute(envDir)
        ? path.resolve(envDir)
        : path.resolve(repoRoot, envDir),
      isEnvOverride: true,
      hasExplicitDir: true,
    };
  }

  if (storedBackupDir?.trim()) {
    return {
      effectiveBackupDir: path.isAbsolute(storedBackupDir.trim())
        ? path.resolve(storedBackupDir.trim())
        : path.resolve(repoRoot, storedBackupDir.trim()),
      isEnvOverride: false,
      hasExplicitDir: true,
    };
  }

  const defaultDir =
    handle.dbPath === ':memory:'
      ? path.join(repoRoot, 'data', 'backups')
      : path.join(path.dirname(handle.dbPath), 'backups');

  return {
    effectiveBackupDir: path.resolve(defaultDir),
    isEnvOverride: false,
    hasExplicitDir: false,
  };
}

function readOrInsertRow(
  handle: Wb2DbHandle,
  nowIso: string,
): typeof backupSettings.$inferSelect {
  const existing = handle.db
    .select()
    .from(backupSettings)
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .get();
  if (existing) {
    return existing;
  }

  handle.db
    .insert(backupSettings)
    .values({
      id: SETTINGS_ROW_ID,
      autoBackupEnabled: true,
      backupDir: null,
      retentionCount: DEFAULT_BACKUP_RETENTION,
      lastBackupAt: null,
      lastBackupFilename: null,
      lastBackupSizeBytes: null,
      lastBackupTrigger: null,
      lastErrorAt: null,
      lastErrorMessage: null,
      updatedAt: nowIso,
    })
    .onConflictDoNothing()
    .run();

  return handle.db
    .select()
    .from(backupSettings)
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .get()!;
}

function rowToBackupSettings(
  handle: Wb2DbHandle,
  row: typeof backupSettings.$inferSelect,
  options?: BackupSettingsContextOptions,
): BackupSettings {
  const { effectiveBackupDir, isEnvOverride } = resolveEffectiveBackupDir(
    handle,
    row.backupDir,
    options,
  );
  const trigger: BackupTrigger | null =
    row.lastBackupTrigger === 'manual' || row.lastBackupTrigger === 'post-sync'
      ? row.lastBackupTrigger
      : null;

  return {
    autoBackupEnabled: row.autoBackupEnabled,
    backupDir: row.backupDir,
    effectiveBackupDir,
    isEnvOverride,
    retentionCount: row.retentionCount,
    lastBackupAt: row.lastBackupAt,
    lastBackupFilename: row.lastBackupFilename,
    lastBackupSizeBytes: row.lastBackupSizeBytes,
    lastBackupTrigger: trigger,
    lastErrorAt: row.lastErrorAt,
    lastErrorMessage: row.lastErrorMessage,
    updatedAt: row.updatedAt,
  };
}

export function getOrInitBackupSettings(
  handle: Wb2DbHandle,
  options?: BackupSettingsContextOptions,
): BackupSettings {
  const nowIso = (options?.now ?? new Date()).toISOString();
  const row = readOrInsertRow(handle, nowIso);
  return rowToBackupSettings(handle, row, options);
}

export function validateUpdateBackupSettingsInput(raw: unknown): UpdateBackupSettingsInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BackupValidationError('Backup settings payload must be a JSON object');
  }
  const body = raw as Record<string, unknown>;
  const result: UpdateBackupSettingsInput = {};

  if (body.autoBackupEnabled !== undefined) {
    if (typeof body.autoBackupEnabled !== 'boolean') {
      throw new BackupValidationError('autoBackupEnabled must be a boolean');
    }
    result.autoBackupEnabled = body.autoBackupEnabled;
  }

  if (body.backupDir !== undefined) {
    if (body.backupDir !== null && typeof body.backupDir !== 'string') {
      throw new BackupValidationError('backupDir must be a string path or null');
    }
    if (typeof body.backupDir === 'string' && body.backupDir.trim().length === 0) {
      throw new BackupValidationError('backupDir must be a non-empty path or null to reset');
    }
    result.backupDir = typeof body.backupDir === 'string' ? body.backupDir.trim() : null;
  }

  if (body.retentionCount !== undefined) {
    if (
      typeof body.retentionCount !== 'number' ||
      !Number.isFinite(body.retentionCount) ||
      !Number.isInteger(body.retentionCount)
    ) {
      throw new BackupValidationError(
        `retentionCount must be an integer between ${BACKUP_RETENTION_MIN} and ${BACKUP_RETENTION_MAX}`,
      );
    }
    if (body.retentionCount < BACKUP_RETENTION_MIN || body.retentionCount > BACKUP_RETENTION_MAX) {
      throw new BackupValidationError(
        `retentionCount must be between ${BACKUP_RETENTION_MIN} and ${BACKUP_RETENTION_MAX}`,
      );
    }
    result.retentionCount = body.retentionCount;
  }

  return result;
}

export function updateBackupSettings(
  handle: Wb2DbHandle,
  input: UpdateBackupSettingsInput,
  options?: BackupSettingsContextOptions,
): BackupSettings {
  const validated = validateUpdateBackupSettingsInput(input);
  const nowIso = (options?.now ?? new Date()).toISOString();
  const current = readOrInsertRow(handle, nowIso);
  const repoRoot = options?.repoRoot ?? DEFAULT_REPO_ROOT;

  let nextBackupDir = current.backupDir;
  if (validated.backupDir !== undefined) {
    if (validated.backupDir === null) {
      nextBackupDir = null;
    } else {
      nextBackupDir = assertSafeBackupDirectory(validated.backupDir, {
        dbPath: handle.dbPath,
        repoRoot,
        createIfMissing: true,
      });
    }
  }

  handle.db
    .update(backupSettings)
    .set({
      autoBackupEnabled:
        validated.autoBackupEnabled !== undefined
          ? validated.autoBackupEnabled
          : current.autoBackupEnabled,
      backupDir: nextBackupDir,
      retentionCount:
        validated.retentionCount !== undefined
          ? validated.retentionCount
          : current.retentionCount,
      updatedAt: nowIso,
    })
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .run();

  return rowToBackupSettings(handle, readOrInsertRow(handle, nowIso), options);
}

export function recordBackupOutcome(
  handle: Wb2DbHandle,
  outcome: {
    filename: string;
    sizeBytes: number;
    trigger: BackupTrigger;
    atIso: string;
  },
): void {
  readOrInsertRow(handle, outcome.atIso);
  handle.db
    .update(backupSettings)
    .set({
      lastBackupAt: outcome.atIso,
      lastBackupFilename: outcome.filename,
      lastBackupSizeBytes: outcome.sizeBytes,
      lastBackupTrigger: outcome.trigger,
      lastErrorAt: null,
      lastErrorMessage: null,
      updatedAt: outcome.atIso,
    })
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .run();
}

export function recordBackupError(
  handle: Wb2DbHandle,
  message: string,
  atIso: string,
): void {
  readOrInsertRow(handle, atIso);
  handle.db
    .update(backupSettings)
    .set({
      lastErrorAt: atIso,
      lastErrorMessage: sanitizeBackupErrorMessage(message),
      updatedAt: atIso,
    })
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .run();
}

export function clearDeletedLatestBackupFilename(
  handle: Wb2DbHandle,
  deletedFilename: string,
  atIso: string,
): void {
  const row = readOrInsertRow(handle, atIso);
  if (row.lastBackupFilename !== deletedFilename) {
    return;
  }
  handle.db
    .update(backupSettings)
    .set({
      lastBackupFilename: null,
      lastBackupSizeBytes: null,
      updatedAt: atIso,
    })
    .where(eq(backupSettings.id, SETTINGS_ROW_ID))
    .run();
}
