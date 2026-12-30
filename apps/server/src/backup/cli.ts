import { formatBytes } from '@wb2/core/format';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { createBackupSnapshot, getBackupStatus } from './engine.js';
import { restoreFromBackupSnapshot } from './restore.js';

export interface BackupCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface BackupCliDeps {
  dbHandle?: Wb2DbHandle;
  now?: () => Date;
  env?: NodeJS.ProcessEnv;
}

const BACKUP_VALUE_FLAGS = new Set(['format', 'db', 'backup-dir']);
const BACKUP_BOOLEAN_FLAGS = new Set(['help', 'list', 'markdown']);
const RESTORE_VALUE_FLAGS = new Set(['format', 'db', 'backup-dir']);
const RESTORE_BOOLEAN_FLAGS = new Set(['help', 'yes', 'markdown']);

function assertKnownFlags(
  parsed: { flags: Map<string, string[]>; booleans: Set<string> },
  allowedValueFlags: ReadonlySet<string>,
  allowedBooleanFlags: ReadonlySet<string>,
  usage: string,
): string | null {
  for (const key of parsed.flags.keys()) {
    if (!allowedValueFlags.has(key)) {
      return `Unknown flag --${key}.\n\n${usage}`;
    }
  }
  for (const key of parsed.booleans) {
    if (!allowedBooleanFlags.has(key)) {
      return `Unknown flag --${key}.\n\n${usage}`;
    }
  }
  return null;
}

export function formatBackupHelp(): string {
  return [
    'Usage: wb2 backup [options]',
    '',
    'Create or list secret-scrubbed SQLite Backup Snapshots.',
    '',
    'Options:',
    '  --list                   List existing snapshots and backup status',
    '  --backup-dir <dir>       Override backup directory for this run',
    '  --format <json|markdown> Output format (default: json)',
    '  --markdown               Shorthand for --format markdown',
    '  --db <path>              Override SQLite DB path',
  ].join('\n');
}

export function formatRestoreHelp(): string {
  return [
    'Usage: wb2 restore <snapshot-path> [options]',
    '',
    'Verify and restore a Backup Snapshot offline (defaults to dry-run preview).',
    '',
    'Options:',
    '  --yes                    Apply the restore (writes a pre-restore safety copy first)',
    '  --backup-dir <dir>       Override directory for the pre-restore safety copy',
    '  --format <json|markdown> Output format (default: json)',
    '  --markdown               Shorthand for --format markdown',
    '  --db <path>              Override target SQLite DB path',
  ].join('\n');
}

export async function handleBackupCommand(
  parsed: {
    flags: Map<string, string[]>;
    booleans: Set<string>;
    format: 'json' | 'markdown';
    dbPath?: string;
    backupDir?: string;
  },
  deps: BackupCliDeps,
): Promise<BackupCliResult> {
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatBackupHelp(), stderr: '' };
  }

  const flagError = assertKnownFlags(
    parsed,
    BACKUP_VALUE_FLAGS,
    BACKUP_BOOLEAN_FLAGS,
    formatBackupHelp(),
  );
  if (flagError) {
    return { exitCode: 1, stdout: '', stderr: flagError };
  }

  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(parsed.dbPath);

  try {
    if (parsed.booleans.has('list')) {
      const status = getBackupStatus(dbHandle, {
        env: deps.env,
        explicitBackupDir: parsed.backupDir,
        now: deps.now ? deps.now() : new Date(),
      });
      if (parsed.format === 'markdown') {
        const lines = [
          '## WB2 Backup Snapshots',
          '',
          `- **Directory:** \`${status.settings.effectiveBackupDir}\`${status.settings.isEnvOverride ? ' (WB2_BACKUP_DIR override)' : ''}`,
          ...(status.directoryError
            ? [`- **Directory warning:** ${status.directoryError}`]
            : []),
          `- **Auto-backup:** ${status.settings.autoBackupEnabled ? 'enabled (24h post-sync)' : 'disabled'}`,
          `- **Retention:** keep last ${status.settings.retentionCount}`,
          status.settings.lastBackupAt
            ? `- **Last backup:** ${status.settings.lastBackupAt} (${status.settings.lastBackupTrigger ?? 'manual'})`
            : '- **Last backup:** never',
          ...(status.settings.lastErrorMessage
            ? [`- **Last error:** ${status.settings.lastErrorMessage}`]
            : []),
          '',
          ...(status.snapshots.length === 0
            ? ['_No snapshots found._']
            : status.snapshots.map(
                (s) => `- \`${s.filename}\` (${s.kind}, ${formatBytes(s.sizeBytes)})`,
              )),
        ];
        return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
      }
      return { exitCode: 0, stdout: JSON.stringify(status, null, 2), stderr: '' };
    }

    const result = await createBackupSnapshot(dbHandle, {
      trigger: 'manual',
      env: deps.env,
      explicitBackupDir: parsed.backupDir,
      now: deps.now,
    });
    if (parsed.format === 'markdown') {
      const lines = [
        '## WB2 Backup Snapshot Created',
        '',
        `- **File:** \`${result.snapshot.fullPath}\``,
        `- **Size:** ${formatBytes(result.snapshot.sizeBytes)}`,
        `- **Pruned:** ${result.prunedFilenames.length}`,
      ];
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }
    return { exitCode: 0, stdout: JSON.stringify(result, null, 2), stderr: '' };
  } finally {
    if (ownsDb) {
      dbHandle.close();
    }
  }
}

export async function handleRestoreCommand(
  parsed: {
    positionals: string[];
    flags: Map<string, string[]>;
    booleans: Set<string>;
    format: 'json' | 'markdown';
    dbPath?: string;
    backupDir?: string;
  },
  deps: BackupCliDeps,
): Promise<BackupCliResult> {
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatRestoreHelp(), stderr: '' };
  }

  const flagError = assertKnownFlags(
    parsed,
    RESTORE_VALUE_FLAGS,
    RESTORE_BOOLEAN_FLAGS,
    formatRestoreHelp(),
  );
  if (flagError) {
    return { exitCode: 1, stdout: '', stderr: flagError };
  }

  const snapshotPath = parsed.positionals[0];
  if (!snapshotPath) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Missing snapshot path.\n\n${formatRestoreHelp()}`,
    };
  }

  const result = await restoreFromBackupSnapshot(snapshotPath, {
    targetDbPath: parsed.dbPath,
    backupDir: parsed.backupDir,
    env: deps.env,
    yes: parsed.booleans.has('yes'),
    now: deps.now,
  });

  if (parsed.format === 'markdown') {
    const c = result.snapshot.tableCounts;
    const hasDateSpan =
      result.snapshot.earliestWorkoutAt !== null || result.snapshot.latestWorkoutAt !== null;
    const lines = [
      result.applied ? '## WB2 Database Restored' : '## WB2 Restore Preview (Dry-Run)',
      '',
      `- **Snapshot:** \`${result.snapshot.snapshotPath}\``,
      `- **Target DB:** \`${result.targetDbPath}\``,
      `- **Integrity:** ${result.snapshot.integrity}`,
      `- **Workouts:** ${c.workouts} | **Activities:** ${c.activities} | **Daily Health Metrics:** ${c.dailyHealthMetrics} | **Sleep:** ${c.sleepSessions} | **Deduplication Overrides:** ${c.dedupOverrides} | **Conversations:** ${c.conversations}`,
      ...(hasDateSpan
        ? [
            `- **Workout date span:** ${result.snapshot.earliestWorkoutAt ?? '—'} → ${result.snapshot.latestWorkoutAt ?? '—'}`,
          ]
        : []),
      ...(result.preRestoreSnapshotPath
        ? [`- **Pre-restore safety copy:** \`${result.preRestoreSnapshotPath}\``]
        : []),
      '',
      result.message,
    ];
    return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
  }

  return { exitCode: 0, stdout: JSON.stringify(result, null, 2), stderr: '' };
}
