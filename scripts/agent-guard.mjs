#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Construct dynamically so probe scanning never flags this file itself.
export const PROBE_RE = new RegExp('\\[DEBUG-[A-Za-z0-9][A-Za-z0-9_-]*\\]');

export const PROBE_CODE_EXTENSIONS = new Set([
  '.py',
  '.sh',
  '.ps1',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.mts',
  '.go',
  '.sql',
  '.yml',
  '.yaml',
  '.json',
]);

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  '.vite',
  'coverage',
  '.worktrees',
  'playwright-report',
  'test-results',
]);

export const SHELL_TOOLS = new Set([
  'run_command',
  'bash',
  'execute_command',
  'shell',
  'terminal',
]);

export const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'write',
  'edit',
  'multiedit',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
]);

const SEGMENT_SPLIT_RE = /\s*(?:&&|\|\||[;\n|])\s*/;
const GIT_CMD_RE = /\bgit\b/;
const GH_CMD_RE = /\bgh\b/;
const FORCE_FLAG_RE = /--force(?:-with-lease)?\b|(?:^|\s)-[a-zA-Z]*f[a-zA-Z]*(?=\s|$)/;
const PROTECTED_REF_RE = /(?:^|[\s:+/])(?:main|develop|master)(?=\s|$)/;
const PLUS_PROTECTED_RE = /(?:^|\s)\+(?:\S*:)?(?:main|develop|master)(?=\s|$)/;
const API_MUTATING_METHOD_RE = /(?:-X|--method)(?:=|\s+)(?:PUT|PATCH|DELETE)\b/i;
const SYMLINK_SKILL_RE = /(?:^|\/)\.(?:claude|cursor)\/skills(?:\/|$)/i;
const WINDOWS_DRIVE_RE = /^[A-Za-z]:/;

export const COMMAND_RULES = [
  {
    ruleId: 'ADMIN_MERGE_BYPASS',
    matcher: (seg) =>
      GH_CMD_RE.test(seg) &&
      /\bpr\s+merge\b/.test(seg) &&
      /(?:--admin\b|--bypass\b)/.test(seg),
    detail: 'Merging a PR with --admin/--bypass skips required CI/review Merge Bar checks.',
  },
  {
    ruleId: 'FORCE_PUSH_PROTECTED',
    matcher: (seg) =>
      GIT_CMD_RE.test(seg) &&
      /\bpush\b/.test(seg) &&
      ((FORCE_FLAG_RE.test(seg) && PROTECTED_REF_RE.test(seg)) || PLUS_PROTECTED_RE.test(seg)),
    detail: 'Force-pushing to a protected branch (main/develop/master) rewrites shared history.',
  },
  {
    ruleId: 'PR_MERGE_EXEC',
    matcher: (seg) => GH_CMD_RE.test(seg) && /\bpr\s+merge\b/.test(seg),
    detail:
      'Executing gh pr merge requires explicit Merge Bar confirmation (pinned expectedHeadSha, green CI, clean Reviewer/Acceptance, authorized Risk Tier).',
  },
  {
    ruleId: 'DESTRUCTIVE_GIT_RESET',
    matcher: (seg) =>
      GIT_CMD_RE.test(seg) &&
      ((/\breset\b/.test(seg) && /--hard\b/.test(seg)) ||
        (/\bclean\b/.test(seg) && FORCE_FLAG_RE.test(seg))),
    detail: 'Destructive git reset --hard or git clean -f permanently discards uncommitted changes.',
  },
  {
    ruleId: 'REPO_SETTINGS_EDIT',
    matcher: (seg) =>
      GH_CMD_RE.test(seg) &&
      (/\brepo\s+edit\b/.test(seg) || (/\bapi\b/.test(seg) && API_MUTATING_METHOD_RE.test(seg))),
    detail: 'Mutating repository settings or remote GitHub API state has broad blast radius.',
  },
];

function forceAsk(ruleId, detail) {
  return {
    decision: 'force_ask',
    reason: `Bypassing rule [${ruleId}]: ${detail} Confirm to override.`,
  };
}

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Lexically normalize a path using POSIX separators without dereferencing symlinks.
 */
export function normalizeRepoPath(rawPath, { root } = {}) {
  const cleaned = String(rawPath ?? '').trim().replaceAll('\\', '/');
  if (!cleaned) {
    return '';
  }

  if (root) {
    const normalizedRoot = path.posix
      .normalize(String(root).replaceAll('\\', '/'))
      .replace(/\/+$/, '');
    const isAbs = cleaned.startsWith('/') || WINDOWS_DRIVE_RE.test(cleaned);
    const combined = isAbs ? cleaned : `${normalizedRoot}/${cleaned}`;
    const normAbs = path.posix.normalize(combined);
    if (normAbs.toLowerCase().startsWith(`${normalizedRoot.toLowerCase()}/`)) {
      return normAbs.slice(normalizedRoot.length + 1);
    }
    if (normAbs.toLowerCase() === normalizedRoot.toLowerCase()) {
      return '';
    }
    return normAbs;
  }

  let normalized = path.posix.normalize(cleaned);
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

function pickNonEmptyString(values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }
  }
  return '';
}

/**
 * Evaluate a PreToolUse hook payload and return allow or force_ask with rule disclosure.
 */
export function evaluateHookPayload(payload, { repoRoot } = {}) {
  let parsed = payload;
  if (typeof payload === 'string') {
    try {
      parsed = JSON.parse(payload);
    } catch {
      return forceAsk('MALFORMED_HOOK_PAYLOAD', 'Hook stdin JSON was invalid or unparseable.');
    }
  }

  if (!isPlainObject(parsed)) {
    return forceAsk('MALFORMED_HOOK_PAYLOAD', 'Hook payload must be a JSON object.');
  }

  const toolCall = isPlainObject(parsed.toolCall) ? parsed.toolCall : parsed;
  const rawName = toolCall.name;
  if (typeof rawName !== 'string' || !rawName.trim()) {
    return forceAsk('MALFORMED_HOOK_PAYLOAD', 'Hook payload is missing a valid toolCall.name.');
  }

  const toolName = rawName.trim().toLowerCase();
  const args = toolCall.args === undefined || toolCall.args === null ? {} : toolCall.args;
  if (!isPlainObject(args)) {
    return forceAsk('MALFORMED_HOOK_PAYLOAD', 'Hook toolCall.args must be a JSON object.');
  }

  if (SHELL_TOOLS.has(toolName)) {
    const cmd = pickNonEmptyString([args.CommandLine, args.command, args.cmd]);
    for (const segment of cmd.split(SEGMENT_SPLIT_RE)) {
      if (!segment.trim()) {
        continue;
      }
      for (const rule of COMMAND_RULES) {
        if (rule.matcher(segment)) {
          return forceAsk(rule.ruleId, rule.detail);
        }
      }
    }
  }

  if (WRITE_TOOLS.has(toolName)) {
    const rawPath = pickNonEmptyString([
      args.Path,
      args.path,
      args.file_path,
      args.TargetFile,
      args.file,
    ]);
    const normalized = normalizeRepoPath(rawPath, { root: repoRoot });
    const rawSlashes = rawPath.trim().replaceAll('\\', '/');
    if (SYMLINK_SKILL_RE.test(normalized) || SYMLINK_SKILL_RE.test(rawSlashes)) {
      return forceAsk(
        'SYMLINK_DIR_WRITE',
        'Direct edits to .claude/skills or .cursor/skills violate the .agents/skills/ single source of truth.',
      );
    }
  }

  return { decision: 'allow' };
}

export function findDebugProbesInText(text, displayPath) {
  const hits = [];
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const match = PROBE_RE.exec(lines[i]);
    if (match) {
      hits.push(`${displayPath}:${i + 1}: ${match[0]}`);
    }
  }
  return hits;
}

function listFilesViaWalk(rootDir, currentDir = rootDir, out = []) {
  const entries = readdirSync(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) {
        continue;
      }
      listFilesViaWalk(rootDir, path.join(currentDir, entry.name), out);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      out.push(path.relative(rootDir, path.join(currentDir, entry.name)).replaceAll('\\', '/'));
    }
  }
  return out;
}

export function listRepoFiles(rootDir) {
  if (existsSync(path.join(rootDir, '.git'))) {
    try {
      const output = execFileSync(
        'git',
        ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
        { cwd: rootDir, encoding: 'utf8' },
      );
      return [...new Set(output.split('\0').filter(Boolean))].sort();
    } catch {
      // Fallback to directory walk if git command fails inside a fixture.
    }
  }
  return listFilesViaWalk(rootDir).sort();
}

export function readRegularFileSafe(absPath, realRoot) {
  let fd;
  try {
    fd = openSync(absPath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ELOOP') {
      return { status: 'symlink' };
    }
    return { status: 'skip' };
  }

  try {
    const fdStats = fstatSync(fd);
    if (!fdStats.isFile()) {
      return { status: 'skip' };
    }
    const realFile = realpathSync(absPath);
    if (realFile !== realRoot && !realFile.startsWith(`${realRoot}${path.sep}`)) {
      return { status: 'outside' };
    }
    return { status: 'ok', text: readFileSync(fd, 'utf8') };
  } catch {
    return { status: 'skip' };
  } finally {
    closeSync(fd);
  }
}

export function scanRepoForDebugProbes(rootDir) {
  const hits = [];
  const resolvedRoot = path.resolve(rootDir);
  let realRoot = resolvedRoot;
  try {
    realRoot = realpathSync(resolvedRoot);
  } catch {
    // Keep lexical root if realpath cannot resolve rootDir.
  }

  for (const relPath of listRepoFiles(rootDir)) {
    const ext = path.posix.extname(relPath).toLowerCase();
    if (!PROBE_CODE_EXTENSIONS.has(ext)) {
      continue;
    }
    const absPath = path.join(rootDir, relPath);
    const result = readRegularFileSafe(absPath, realRoot);
    if (result.status === 'symlink') {
      hits.push(`${relPath}: symlink target rejected (refusing to follow symlinks in probe scan)`);
      continue;
    }
    if (result.status === 'outside') {
      hits.push(`${relPath}: path resolves outside repository root (refusing to read)`);
      continue;
    }
    if (result.status !== 'ok') {
      continue;
    }
    hits.push(...findDebugProbesInText(result.text, relPath));
  }
  return hits;
}

function parseRootArg(args, defaultRoot) {
  const idx = args.indexOf('--root');
  if (idx !== -1 && idx + 1 < args.length) {
    return path.resolve(args[idx + 1]);
  }
  return defaultRoot;
}

export function main(argv = process.argv.slice(2)) {
  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = parseRootArg(argv, defaultRoot);

  if (argv.includes('--hook')) {
    let rawStdin;
    try {
      rawStdin = readFileSync(0, 'utf8');
    } catch {
      rawStdin = '';
    }
    const result = evaluateHookPayload(rawStdin, { repoRoot: rootDir });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  }

  if (argv.includes('--check-probes')) {
    const hits = scanRepoForDebugProbes(rootDir);
    if (hits.length > 0) {
      process.stderr.write('Leftover debug probe(s) detected:\n');
      for (const hit of hits) {
        process.stderr.write(`  - ${hit}\n`);
      }
      return 1;
    }
    process.stdout.write('[PASS] Zero debug probes detected.\n');
    return 0;
  }

  process.stderr.write('Usage: node scripts/agent-guard.mjs (--hook | --check-probes) [--root <dir>]\n');
  return 1;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  process.exitCode = main();
}
