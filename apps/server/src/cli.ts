#!/usr/bin/env node
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ParallelSyncResponse } from '@wb2/core/types';
import { handleBackupCommand, handleRestoreCommand } from './backup/cli.js';
import { createDb, type Wb2DbHandle } from './db/client.js';
import {
  BASELINE_LOOKBACK_MAX_DAYS,
  BASELINE_LOOKBACK_MIN_DAYS,
  QueryWindowValidationError,
} from './domain/window.js';
import { handleExportCommand } from './export/cli.js';
import type { FitbodMcpClient } from './fitbod/client.js';
import type { FitbodOAuthConfig } from './fitbod/config.js';
import type { GoogleOAuthConfig } from './google/config.js';
import type { PelotonConfig } from './peloton/config.js';
import {
  CLI_FLAG_TO_QUERY_PARAM,
  formatQueryResultMarkdown,
  isQueryName,
  QUERY_CATALOG,
  QUERY_LIMIT_MAX,
  QUERY_LIMIT_MIN,
  QUERY_NAMES,
  QueryParamValidationError,
  runNamedQuery,
  validateNamedQueryParams,
} from './query/index.js';
import { loadDotEnvIntoProcessEnv } from './shared/env.js';
import type { ServerFetch } from './shared/oauth-common.js';
import { handleSyncCommand } from './sync/cli.js';
import type { ParallelSyncOptions } from './sync/orchestrator.js';

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CliDependencies {
  dbHandle?: Wb2DbHandle;
  env?: NodeJS.ProcessEnv;
  repoRoot?: string;
  googleOAuthConfig?: GoogleOAuthConfig | null;
  fitbodOAuthConfig?: FitbodOAuthConfig;
  pelotonConfig?: PelotonConfig;
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  runSyncFn?: (
    db: Wb2DbHandle['db'],
    options: ParallelSyncOptions,
  ) => Promise<ParallelSyncResponse>;
}

const BOOLEAN_QUERY_FLAGS = new Set(['include-duplicates']);
const QUERY_TRANSPORT_VALUE_FLAGS = new Set(['format', 'db']);
const QUERY_TRANSPORT_BOOLEAN_FLAGS = new Set(['help', 'list', 'markdown']);

function formatRootHelp(): string {
  return [
    'wb2 — Win By Two local cache-first fitness CLI',
    '',
    'Usage:',
    '  wb2 query --list',
    '  wb2 query <name> [options]',
    '  wb2 sync [options]',
    '  wb2 export [options]',
    '  wb2 backup [--list] [options]',
    '  wb2 restore <snapshot-path> [--yes] [options]',
    '',
    'Run `wb2 <command> --help` for command options.',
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
    `  --baseline-days <N>      (for recovery, default 30, ${BASELINE_LOOKBACK_MIN_DAYS}-${BASELINE_LOOKBACK_MAX_DAYS})`,
    `  --limit <N>              Max items/buckets (${QUERY_LIMIT_MIN}-${QUERY_LIMIT_MAX})`,
    '  --include-duplicates     Include deduplicated records',
    '  --format <json|markdown> Output format (default: json)',
    '  --markdown               Shorthand for --format markdown',
    '  --db <path>              Override SQLite DB path',
  ].join('\n');
}

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string[]>;
  booleans: Set<string>;
}

const VALUE_FLAGS = new Set([
  ...Object.keys(CLI_FLAG_TO_QUERY_PARAM).filter((flag) => !BOOLEAN_QUERY_FLAGS.has(flag)),
  'format',
  'db',
  'source',
  'backup-dir',
  'out',
  'preset',
  'tabs',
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

function extractCliQueryRawParams(
  parsed: ParsedArgs,
): { ok: true; rawParams: Record<string, unknown> } | { ok: false; error: string } {
  const rawParams: Record<string, unknown> = {};

  for (const [flag, values] of parsed.flags.entries()) {
    if (QUERY_TRANSPORT_VALUE_FLAGS.has(flag)) {
      continue;
    }
    const last = values[values.length - 1];
    if (flag === 'include-duplicates') {
      rawParams.includeDuplicates = last === 'true' ? true : last === 'false' ? false : last;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(CLI_FLAG_TO_QUERY_PARAM, flag)) {
      const paramName = CLI_FLAG_TO_QUERY_PARAM[flag]!;
      rawParams[paramName] = last;
      continue;
    }
    return { ok: false, error: `Unknown option "--${flag}".` };
  }

  for (const flag of parsed.booleans) {
    if (QUERY_TRANSPORT_BOOLEAN_FLAGS.has(flag)) {
      continue;
    }
    if (flag === 'include-duplicates') {
      rawParams.includeDuplicates = true;
      continue;
    }
    return { ok: false, error: `Unknown option "--${flag}".` };
  }

  return { ok: true, rawParams };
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

  const queryName = parsed.positionals[0];
  if (!queryName) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Missing query name.\n\n${formatQueryHelp()}`,
    };
  }
  if (!isQueryName(queryName)) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `Unknown query "${queryName}". Valid queries: ${QUERY_NAMES.join(', ')}`,
    };
  }

  const extracted = extractCliQueryRawParams(parsed);
  if (!extracted.ok) {
    return { exitCode: 1, stdout: '', stderr: extracted.error };
  }

  const now = deps.now ? deps.now() : new Date();
  let validatedParams: ReturnType<typeof validateNamedQueryParams<typeof queryName>>;
  try {
    validatedParams = validateNamedQueryParams(queryName, extracted.rawParams, {
      mode: 'strict',
      labelStyle: 'cli',
      defaults: { now },
    });
  } catch (err) {
    if (err instanceof QueryParamValidationError || err instanceof QueryWindowValidationError) {
      return { exitCode: 1, stdout: '', stderr: err.message };
    }
    throw err;
  }

  const dbPath = getSingleFlag(parsed, 'db');
  const ownsDb = !deps.dbHandle;
  const dbHandle = deps.dbHandle ?? createDb(dbPath);

  try {
    const envelope = runNamedQuery(dbHandle.db, queryName, validatedParams, {
      validationMode: 'strict',
      labelStyle: 'cli',
      defaults: { now },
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
      const parsed = parseArgs(rest);
      const format = parsed.booleans.has('help') ? 'json' : resolveOutputFormat(parsed);
      return await handleSyncCommand(
        {
          flags: parsed.flags,
          booleans: parsed.booleans,
          format,
          dbPath: getSingleFlag(parsed, 'db'),
        },
        deps,
      );
    }
    if (subcommand === 'export') {
      const parsed = parseArgs(rest);
      const format = parsed.booleans.has('help') ? 'json' : resolveOutputFormat(parsed);
      return await handleExportCommand(
        {
          positionals: parsed.positionals,
          flags: parsed.flags,
          booleans: parsed.booleans,
          format,
          dbPath: getSingleFlag(parsed, 'db'),
        },
        deps,
      );
    }
    if (subcommand === 'backup' || subcommand === 'restore') {
      const parsed = parseArgs(rest);
      const format = parsed.booleans.has('help') ? 'json' : resolveOutputFormat(parsed);
      const cliOpts = {
        ...parsed,
        format,
        dbPath: getSingleFlag(parsed, 'db'),
        backupDir: getSingleFlag(parsed, 'backup-dir'),
      };
      return subcommand === 'backup'
        ? await handleBackupCommand(cliOpts, deps)
        : await handleRestoreCommand(cliOpts, deps);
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
