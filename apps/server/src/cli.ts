#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIME_RANGES } from '@wb2/core/domain';
import type {
  DataSourceId,
  ParallelSyncResponse,
  ParallelSyncSourceOutcome,
  QueryName,
  RollupPeriod,
  TimeRange,
  UnitSystem,
} from '@wb2/core/types';
import { createDb, type Wb2DbHandle } from './db/client.js';
import { VALID_MUSCLE_WINDOW_KEYS, type MuscleWindowKey } from './domain/muscle-load.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  parseQueryWindowBoundMs,
} from './domain/window.js';
import type { FitbodMcpClient } from './fitbod/client.js';
import { loadFitbodOAuthConfig, type FitbodOAuthConfig } from './fitbod/config.js';
import { loadGoogleOAuthConfig, type GoogleOAuthConfig } from './google/config.js';
import { loadDotEnvIntoProcessEnv } from './shared/env.js';
import type { ServerFetch } from './shared/oauth-common.js';
import {
  formatQueryResultMarkdown,
  QUERY_CATALOG,
  QUERY_NAMES,
  runNamedQuery,
} from './query/index.js';
import { runParallelSync, type ParallelSyncOptions } from './sync/orchestrator.js';

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliDependencies {
  dbHandle?: Wb2DbHandle;
  googleOAuthConfig?: GoogleOAuthConfig | null;
  fitbodOAuthConfig?: FitbodOAuthConfig;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  runSyncFn?: (
    db: Wb2DbHandle['db'],
    options: ParallelSyncOptions,
  ) => Promise<ParallelSyncResponse>;
}

const VALID_SOURCES: readonly DataSourceId[] = ['fitbod', 'google-health'];
const VALID_UNITS: readonly UnitSystem[] = ['imperial', 'metric'];
const VALID_PERIODS: readonly RollupPeriod[] = ['weekly', 'monthly'];

function formatRootHelp(): string {
  return [
    'wb2 — Win By Two local cache-first fitness CLI',
    '',
    'Usage:',
    '  wb2 query --list',
    '  wb2 query <name> [options]',
    '  wb2 sync [options]',
    '',
    'Run `wb2 query --help` or `wb2 sync --help` for command options.',
  ].join('\n');
}

function formatQueryHelp(): string {
  const queryList = QUERY_CATALOG.map((q) => `  ${q.name.padEnd(18)} ${q.description}`).join('\n');
  return [
    'Usage: wb2 query <name> [options]',
    '',
    'Available queries:',
    queryList,
    '',
    'Options:',
    '  --list                   List available query names',
    '  --range <7D|30D|90D|YTD|All>',
    '  --from <YYYY-MM-DD|ISO>  Start date/timestamp bound',
    '  --to <YYYY-MM-DD|ISO>    End date/timestamp bound',
    '  --units <imperial|metric>',
    '  --period <weekly|monthly> (for rollup)',
    '  --window-key <4w|52w>    (for muscle-balance)',
    '  --exercise <name>        (for exercise-progress)',
    '  --baseline-days <N>      (for recovery, default 30, 7-365)',
    '  --limit <N>              Max items/buckets',
    '  --include-duplicates     Include deduplicated records',
    '  --format <json|markdown> Output format (default: json)',
    '  --markdown               Shorthand for --format markdown',
    '  --db <path>              Override SQLite DB path',
  ].join('\n');
}

function formatSyncHelp(): string {
  return [
    'Usage: wb2 sync [options]',
    '',
    'Options:',
    '  --source <fitbod|google-health>  Sync specific source (repeatable or comma-separated)',
    '  --only-stale                     Skip sources synced within the last hour',
    '  --format <json|markdown>         Output format (default: json)',
    '  --markdown                       Shorthand for --format markdown',
    '  --db <path>                      Override SQLite DB path',
  ].join('\n');
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string[]>;
  booleans: Set<string>;
}

const VALUE_FLAGS = new Set([
  'range',
  'from',
  'to',
  'units',
  'period',
  'window-key',
  'exercise',
  'baseline-days',
  'limit',
  'format',
  'db',
  'source',
]);

function parseArgs(args: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string[]>();
  const booleans = new Set<string>();

  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    if (token === '-h' || token === '--help') {
      booleans.add('help');
      continue;
    }
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }
    const raw = token.slice(2);
    const eqIdx = raw.indexOf('=');
    if (eqIdx !== -1) {
      const key = raw.slice(0, eqIdx);
      const val = raw.slice(eqIdx + 1);
      const list = flags.get(key) ?? [];
      list.push(val);
      flags.set(key, list);
      continue;
    }

    if (VALUE_FLAGS.has(raw)) {
      const next = args[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new Error(`Flag --${raw} requires a value`);
      }
      const list = flags.get(raw) ?? [];
      list.push(next);
      flags.set(raw, list);
      i += 1;
    } else {
      booleans.add(raw);
    }
  }

  return { positionals, flags, booleans };
}

function getSingleFlag(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name);
  if (!values || values.length === 0) return undefined;
  return values[values.length - 1];
}

function resolveOutputFormat(parsed: ParsedArgs): 'json' | 'markdown' {
  if (parsed.booleans.has('markdown')) {
    return 'markdown';
  }
  const raw = getSingleFlag(parsed, 'format');
  if (!raw || raw === 'json') return 'json';
  if (raw === 'markdown' || raw === 'md') return 'markdown';
  throw new Error(`Invalid --format "${raw}". Expected "json" or "markdown".`);
}

function parsePositiveIntFlag(raw: string | undefined, name: string): number | undefined {
  if (raw === undefined) return undefined;
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new Error(`Flag --${name} must be a positive integer`);
  }
  return num;
}

function formatSyncOutcomeLine(outcome: ParallelSyncSourceOutcome): string {
  if (outcome.outcome === 'synced') {
    const counts = outcome.result?.counts;
    const summary = counts
      ? Object.entries(counts)
          .filter(([, v]) => typeof v === 'number' && v > 0)
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')
      : '';
    return `- **${outcome.status.label} (${outcome.source}):** synced (${outcome.result?.mode ?? 'incremental'})${summary ? ` [${summary}]` : ''}`;
  }
  if (outcome.outcome === 'error') {
    const code = outcome.errorCode ?? outcome.status.errorCode ?? 'unknown_error';
    const msg = outcome.errorMessage ?? outcome.status.detail ?? 'Sync failed';
    return `- **${outcome.status.label} (${outcome.source}):** ERROR [${code}] ${msg}`;
  }
  const reason = outcome.reason ?? 'skipped';
  const detail = outcome.status.detail ? ` — ${outcome.status.detail}` : '';
  const code = outcome.status.errorCode ? ` [${outcome.status.errorCode}]` : '';
  return `- **${outcome.status.label} (${outcome.source}):** skipped (${reason})${code}${detail}`;
}

function isOutcomeFailure(
  outcome: ParallelSyncSourceOutcome,
  treatDisconnectedAsFailure: boolean,
): boolean {
  if (outcome.outcome === 'error') return true;
  if (outcome.outcome === 'skipped') {
    if (outcome.reason === 'needs-reconnect') return true;
    if (outcome.reason === 'disconnected' && treatDisconnectedAsFailure) return true;
  }
  return false;
}

function formatSyncFailureSummary(
  outcomes: readonly ParallelSyncSourceOutcome[],
  treatDisconnectedAsFailure: boolean,
): string {
  return outcomes
    .filter((o) => isOutcomeFailure(o, treatDisconnectedAsFailure))
    .map((o) => {
      if (o.outcome === 'error') {
        return `${o.source}: [${o.errorCode ?? 'error'}] ${o.errorMessage ?? o.status.detail ?? 'Sync failed'}`;
      }
      const code = o.status.errorCode ?? o.reason ?? 'skipped';
      return `${o.source}: [${code}] ${o.status.detail ?? o.reason ?? 'Reconnect required'}`;
    })
    .join('\n');
}

async function handleQueryCommand(
  args: readonly string[],
  deps: CliDependencies,
): Promise<CliResult> {
  const parsed = parseArgs(args);
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatQueryHelp(), stderr: '' };
  }

  const format = resolveOutputFormat(parsed);
  if (parsed.booleans.has('list')) {
    if (format === 'json') {
      return {
        exitCode: 0,
        stdout: JSON.stringify({ queries: QUERY_CATALOG }, null, 2),
        stderr: '',
      };
    }
    const md = [
      '## Available WB2 Queries',
      '',
      ...QUERY_CATALOG.map((q) => `- \`${q.name}\`: ${q.description}`),
    ].join('\n');
    return { exitCode: 0, stdout: md, stderr: '' };
  }

  const queryName = parsed.positionals[0] as QueryName | undefined;
  if (!queryName) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Missing query name.\n\n${formatQueryHelp()}`,
    };
  }
  if (!QUERY_NAMES.includes(queryName)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Unknown query "${queryName}". Valid queries: ${QUERY_NAMES.join(', ')}`,
    };
  }

  const rawRange = getSingleFlag(parsed, 'range') as TimeRange | undefined;
  if (rawRange !== undefined && !TIME_RANGES.includes(rawRange)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Invalid --range "${rawRange}". Expected one of: ${TIME_RANGES.join(', ')}`,
    };
  }

  const rawUnits = getSingleFlag(parsed, 'units') as UnitSystem | undefined;
  if (rawUnits !== undefined && !VALID_UNITS.includes(rawUnits)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Invalid --units "${rawUnits}". Expected "imperial" or "metric".`,
    };
  }

  const rawPeriod = getSingleFlag(parsed, 'period') as RollupPeriod | undefined;
  if (rawPeriod !== undefined && !VALID_PERIODS.includes(rawPeriod)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Invalid --period "${rawPeriod}". Expected "weekly" or "monthly".`,
    };
  }

  const rawWindowKey = getSingleFlag(parsed, 'window-key') as MuscleWindowKey | undefined;
  if (rawWindowKey !== undefined && !VALID_MUSCLE_WINDOW_KEYS.includes(rawWindowKey)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Invalid --window-key "${rawWindowKey}". Expected "4w" or "52w".`,
    };
  }

  const baselineDays = parsePositiveIntFlag(
    getSingleFlag(parsed, 'baseline-days'),
    'baseline-days',
  );
  if (
    baselineDays !== undefined &&
    (baselineDays < BASELINE_LOOKBACK_MIN_DAYS || baselineDays > BASELINE_LOOKBACK_MAX_DAYS)
  ) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Invalid --baseline-days "${baselineDays}". Expected an integer between ${BASELINE_LOOKBACK_MIN_DAYS} and ${BASELINE_LOOKBACK_MAX_DAYS}.`,
    };
  }

  const rawFrom = getSingleFlag(parsed, 'from');
  const rawTo = getSingleFlag(parsed, 'to');
  const fromMs = rawFrom !== undefined ? parseQueryWindowBoundMs(rawFrom, 'from') : null;
  if (rawFrom !== undefined && fromMs === null) {
    return { exitCode: 1, stdout: '', stderr: `Invalid --from "${rawFrom}". Expected YYYY-MM-DD or ISO timestamp.` };
  }
  const toMs = rawTo !== undefined ? parseQueryWindowBoundMs(rawTo, 'to') : null;
  if (rawTo !== undefined && toMs === null) {
    return { exitCode: 1, stdout: '', stderr: `Invalid --to "${rawTo}". Expected YYYY-MM-DD or ISO timestamp.` };
  }
  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    return { exitCode: 1, stdout: '', stderr: 'Invalid date window: --from must be earlier than or equal to --to.' };
  }

  const dbPath = getSingleFlag(parsed, 'db');
  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(dbPath);

  try {
    const envelope = runNamedQuery(dbHandle.db, queryName, {
      range: rawRange,
      from: rawFrom,
      to: rawTo,
      units: rawUnits,
      period: rawPeriod,
      windowKey: rawWindowKey,
      exercise: getSingleFlag(parsed, 'exercise'),
      baselineDays,
      limit: parsePositiveIntFlag(getSingleFlag(parsed, 'limit'), 'limit'),
      includeDuplicates: parsed.booleans.has('include-duplicates'),
      now: deps.now ? deps.now() : undefined,
    });

    const stdout =
      format === 'markdown'
        ? formatQueryResultMarkdown(envelope)
        : JSON.stringify(envelope, null, 2);

    return { exitCode: 0, stdout, stderr: '' };
  } finally {
    if (ownsDb) {
      dbHandle.close();
    }
  }
}

async function handleSyncCommand(
  args: readonly string[],
  deps: CliDependencies,
): Promise<CliResult> {
  const parsed = parseArgs(args);
  if (parsed.booleans.has('help')) {
    return { exitCode: 0, stdout: formatSyncHelp(), stderr: '' };
  }

  const format = resolveOutputFormat(parsed);
  const rawSources = parsed.flags.get('source') ?? [];
  const sources: DataSourceId[] = [];
  for (const item of rawSources) {
    for (const part of item.split(',')) {
      const trimmed = part.trim() as DataSourceId;
      if (!trimmed) continue;
      if (!VALID_SOURCES.includes(trimmed)) {
        return {
          exitCode: 1,
          stdout: '',
          stderr: `Invalid --source "${trimmed}". Expected "fitbod" or "google-health".`,
        };
      }
      if (!sources.includes(trimmed)) {
        sources.push(trimmed);
      }
    }
  }

  const dbPath = getSingleFlag(parsed, 'db');
  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(dbPath);

  try {
    const googleOAuthConfig =
      deps.googleOAuthConfig !== undefined ? deps.googleOAuthConfig : loadGoogleOAuthConfig();
    const fitbodOAuthConfig = deps.fitbodOAuthConfig ?? loadFitbodOAuthConfig();
    const syncRunner = deps.runSyncFn ?? runParallelSync;

    const result = await syncRunner(dbHandle.db, {
      sources: sources.length > 0 ? sources : undefined,
      onlyStale: parsed.booleans.has('only-stale'),
      googleOAuthConfig,
      fitbodOAuthConfig,
      fetchFn: deps.fetchFn,
      now: deps.now,
      sleep: deps.sleep,
      fitbodMcpClientFactory: deps.fitbodMcpClientFactory,
    });

    const targetSources: DataSourceId[] = sources.length > 0 ? sources : [...VALID_SOURCES];
    const targetOutcomes = targetSources.map((src) => result.results[src]);
    const explicitSourceSelection = sources.length > 0;
    const allTargetDisconnected =
      targetOutcomes.length > 0 &&
      targetOutcomes.every((o) => o.outcome === 'skipped' && o.reason === 'disconnected');
    const treatDisconnectedAsFailure = explicitSourceSelection || allTargetDisconnected;
    const hasFailure = targetOutcomes.some((o) => isOutcomeFailure(o, treatDisconnectedAsFailure));

    const stdout =
      format === 'markdown'
        ? [
            '## WB2 Sync',
            '',
            `- **Triggered at:** ${result.triggeredAt}`,
            `- **Only stale:** ${result.onlyStale}`,
            '',
            ...targetOutcomes.map(formatSyncOutcomeLine),
          ].join('\n')
        : JSON.stringify(result, null, 2);

    const stderr = hasFailure
      ? formatSyncFailureSummary(targetOutcomes, treatDisconnectedAsFailure)
      : '';
    return {
      exitCode: hasFailure ? 1 : 0,
      stdout,
      stderr,
    };
  } finally {
    if (ownsDb) {
      dbHandle.close();
    }
  }
}

export async function runCli(
  argv: readonly string[],
  deps: CliDependencies = {},
): Promise<CliResult> {
  try {
    const [subcommand, ...rest] = argv;
    if (!subcommand || subcommand === '-h' || subcommand === '--help') {
      return { exitCode: 0, stdout: formatRootHelp(), stderr: '' };
    }
    if (subcommand === 'query') {
      return await handleQueryCommand(rest, deps);
    }
    if (subcommand === 'sync') {
      return await handleSyncCommand(rest, deps);
    }
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Unknown command "${subcommand}".\n\n${formatRootHelp()}`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      exitCode: 1,
      stdout: '',
      stderr: message,
    };
  }
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  loadDotEnvIntoProcessEnv();
  const result = await runCli(process.argv.slice(2));
  if (result.stdout) {
    process.stdout.write(`${result.stdout}\n`);
  }
  if (result.stderr) {
    process.stderr.write(`${result.stderr}\n`);
  }
  process.exitCode = result.exitCode;
}
