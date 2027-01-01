import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { formatBytes } from '@wb2/core/format';
import { assertNoUserSymlinkComponents, BackupValidationError } from '../backup/settings.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOrInitAppSettings } from '../db/settings.js';
import { DEFAULT_REPO_ROOT } from '../shared/env.js';
import { loadExportData } from './data-loader.js';
import { ExportValidationError, validateExportWorkbookRequest } from './validation.js';
import { buildExportWorkbook } from './workbook-builder.js';

export interface ExportCliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface ExportCliDeps {
  dbHandle?: Wb2DbHandle;
  now?: () => Date;
  repoRoot?: string;
}

const EXPORT_VALUE_FLAGS = new Set([
  'preset',
  'tabs',
  'range',
  'from',
  'to',
  'units',
  'out',
  'format',
  'db',
]);
const EXPORT_BOOLEAN_FLAGS = new Set(['help', 'markdown']);

export function formatExportHelp(): string {
  return [
    'Usage: wb2 export [options]',
    '',
    'Build a deterministic offline .xlsx workbook from the local SQLite cache.',
    'Zero network calls or Google Drive uploads are performed by the CLI.',
    '',
    'Options:',
    '  --preset <full|shareable|custom>  Workbook preset (default: full)',
    '  --tabs <a,b,...>                  Comma-separated tab IDs (summary,daily-rollup,workouts,workout-sets,activities,prs)',
    '  --range <7D|30D|90D|YTD|All>      Time range preset (default: Settings time range)',
    '  --from <YYYY-MM-DD>               Custom start calendar date (implies custom date mode)',
    '  --to <YYYY-MM-DD>                 Custom end calendar date (implies custom date mode)',
    '  --units <imperial|metric>         Override Settings unit system',
    '  --out <file-or-dir>               Output .xlsx path or directory (default: ./data/exports/<filename>)',
    '  --format <json|markdown>          Output format (default: json)',
    '  --markdown                        Shorthand for --format markdown',
    '  --db <path>                       Override SQLite DB path',
  ].join('\n');
}

function getSingleFlag(flags: Map<string, string[]>, name: string): string | undefined {
  const values = flags.get(name);
  if (!values || values.length === 0) return undefined;
  return values[values.length - 1];
}

function validateFlags(
  parsed: { positionals: string[]; flags: Map<string, string[]>; booleans: Set<string> },
): string | null {
  if (parsed.positionals.length > 0) {
    return `Unexpected positional argument "${parsed.positionals[0]}".\n\n${formatExportHelp()}`;
  }
  for (const key of parsed.flags.keys()) {
    if (!EXPORT_VALUE_FLAGS.has(key)) {
      return `Unknown flag --${key}.\n\n${formatExportHelp()}`;
    }
  }
  for (const key of parsed.booleans) {
    if (!EXPORT_BOOLEAN_FLAGS.has(key)) {
      return `Unknown flag --${key}.\n\n${formatExportHelp()}`;
    }
  }
  return null;
}

function getForbiddenDbPaths(dbPath: string): Set<string> {
  const forbidden = new Set<string>();
  if (dbPath === ':memory:') {
    return forbidden;
  }
  const bases = new Set<string>([path.resolve(dbPath)]);
  try {
    bases.add(fs.realpathSync(dbPath));
  } catch {
    // Ignore when DB file does not yet exist on disk.
  }
  for (const base of bases) {
    forbidden.add(base);
    forbidden.add(`${base}-wal`);
    forbidden.add(`${base}-shm`);
    forbidden.add(`${base}-journal`);
  }
  return forbidden;
}

function canonicalizeCandidatePath(filePath: string): string {
  try {
    return fs.realpathSync(filePath);
  } catch {
    try {
      return path.join(fs.realpathSync(path.dirname(filePath)), path.basename(filePath));
    } catch {
      return path.resolve(filePath);
    }
  }
}

function validateOutInput(
  rawOut: string | undefined,
  defaultFilename: string,
  repoRoot: string,
): { endsWithSeparator: boolean; resolvedCandidate: string } {
  const targetInput =
    rawOut === undefined ? path.join(repoRoot, 'data', 'exports', defaultFilename) : rawOut;

  if (typeof targetInput !== 'string' || targetInput.trim().length === 0) {
    throw new ExportValidationError('--out must be a non-empty file or directory path');
  }
  if (targetInput.includes('\0')) {
    throw new ExportValidationError('--out must not contain null bytes');
  }

  const trimmed = targetInput.trim();
  const endsWithSeparator = trimmed.endsWith('/') || trimmed.endsWith('\\');
  const resolvedCandidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(repoRoot, trimmed);

  assertNoUserSymlinkComponents(resolvedCandidate, 'Export output path', 'invalid_export_path');
  return { endsWithSeparator, resolvedCandidate };
}

function resolveSafeExportOutputPath(
  rawOut: string | undefined,
  defaultFilename: string,
  options: { repoRoot: string; dbPath: string },
): string {
  const { endsWithSeparator, resolvedCandidate } = validateOutInput(
    rawOut,
    defaultFilename,
    options.repoRoot,
  );

  let finalPath = resolvedCandidate;
  if (endsWithSeparator) {
    finalPath = path.join(resolvedCandidate, defaultFilename);
  } else {
    try {
      const stats = fs.lstatSync(resolvedCandidate);
      if (stats.isSymbolicLink()) {
        throw new ExportValidationError('Export output path must not target a symlink');
      }
      if (stats.isDirectory()) {
        finalPath = path.join(resolvedCandidate, defaultFilename);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw err;
      }
    }
  }

  assertNoUserSymlinkComponents(finalPath, 'Export output path', 'invalid_export_path');

  const forbidden = getForbiddenDbPaths(options.dbPath);
  if (forbidden.has(finalPath) || forbidden.has(canonicalizeCandidatePath(finalPath))) {
    throw new ExportValidationError(
      'Export output path cannot overwrite the live SQLite database or its sidecar files',
    );
  }

  return finalPath;
}

function writeFileAtomically(targetPath: string, buffer: Buffer): void {
  const isPosix = process.platform !== 'win32';
  const parentDir = path.dirname(targetPath);
  fs.mkdirSync(parentDir, { recursive: true, ...(isPosix ? { mode: 0o700 } : {}) });
  assertNoUserSymlinkComponents(targetPath, 'Export output path', 'invalid_export_path');

  const tmpPath = path.join(
    parentDir,
    `.${path.basename(targetPath)}.tmp-${crypto.randomBytes(8).toString('hex')}`,
  );
  try {
    fs.writeFileSync(tmpPath, buffer, { flag: 'wx', ...(isPosix ? { mode: 0o600 } : {}) });
    if (isPosix) {
      fs.chmodSync(tmpPath, 0o600);
    }
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup failure so the original write error surfaces cleanly.
    }
    throw err;
  }
}

export async function handleExportCommand(
  parsed: {
    positionals: string[];
    flags: Map<string, string[]>;
    booleans: Set<string>;
    format: 'json' | 'markdown';
    dbPath?: string;
  },
  deps: ExportCliDeps,
): Promise<ExportCliResult> {
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatExportHelp(), stderr: '' };
  }

  const flagError = validateFlags(parsed);
  if (flagError) {
    return { exitCode: 1, stdout: '', stderr: flagError };
  }

  const preset = getSingleFlag(parsed.flags, 'preset');
  const rawTabs = getSingleFlag(parsed.flags, 'tabs');
  const range = getSingleFlag(parsed.flags, 'range');
  const from = getSingleFlag(parsed.flags, 'from');
  const to = getSingleFlag(parsed.flags, 'to');
  const units = getSingleFlag(parsed.flags, 'units');
  const rawOut = getSingleFlag(parsed.flags, 'out');
  const repoRoot = deps.repoRoot ?? DEFAULT_REPO_ROOT;

  if (rawOut !== undefined) {
    try {
      validateOutInput(rawOut, 'workbook.xlsx', repoRoot);
    } catch (err) {
      if (err instanceof ExportValidationError || err instanceof BackupValidationError) {
        return { exitCode: 1, stdout: '', stderr: err.message };
      }
      throw err;
    }
  }

  const rawRequest: Record<string, unknown> = {};
  if (preset !== undefined) rawRequest.preset = preset;
  if (rawTabs !== undefined) {
    rawRequest.tabs = rawTabs
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  if (range !== undefined) rawRequest.range = range;
  if (from !== undefined || to !== undefined) {
    rawRequest.dateMode = 'custom';
    if (from !== undefined) rawRequest.from = from;
    if (to !== undefined) rawRequest.to = to;
  }
  if (units !== undefined) rawRequest.unitSystem = units;

  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(parsed.dbPath);

  try {
    const settings = getOrInitAppSettings(dbHandle.db);
    const validated = validateExportWorkbookRequest(
      rawRequest,
      settings.unitSystem,
      settings.timeRange,
    );
    const now = deps.now ? deps.now() : new Date();
    const data = loadExportData(dbHandle.db, validated, { now });
    const outputPath = resolveSafeExportOutputPath(rawOut, data.filename, {
      repoRoot,
      dbPath: dbHandle.dbPath,
    });
    const built = await buildExportWorkbook(data);
    writeFileAtomically(outputPath, built.buffer);

    const result = {
      outputPath,
      filename: built.filename,
      title: built.title,
      tabs: built.tabs,
      rangeLabel: built.rangeLabel,
      unitSystem: validated.unitSystem,
      sizeBytes: built.buffer.byteLength,
      exportedAt: built.exportedAt,
    };

    if (parsed.format === 'markdown') {
      const lines = [
        '## WB2 Export Created',
        '',
        `- **File:** \`${result.outputPath}\``,
        `- **Size:** ${formatBytes(result.sizeBytes)}`,
        `- **Range:** ${result.rangeLabel}`,
        `- **Units:** ${result.unitSystem}`,
        `- **Tabs:** ${result.tabs.join(', ')}`,
        `- **Exported At (UTC):** ${result.exportedAt}`,
      ];
      return { exitCode: 0, stdout: lines.join('\n'), stderr: '' };
    }

    return { exitCode: 0, stdout: JSON.stringify(result, null, 2), stderr: '' };
  } catch (err) {
    if (err instanceof ExportValidationError || err instanceof BackupValidationError) {
      return { exitCode: 1, stdout: '', stderr: err.message };
    }
    throw err;
  } finally {
    if (ownsDb) {
      dbHandle.close();
    }
  }
}
