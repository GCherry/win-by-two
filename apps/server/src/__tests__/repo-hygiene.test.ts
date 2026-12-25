import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '../../../..');
const GUARD_SCRIPT = path.join(REPO_ROOT, 'scripts/agent-guard.mjs');
const VALIDATE_SCRIPT = path.join(REPO_ROOT, 'scripts/validate-repo.mjs');

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [relPath, content] of Object.entries(files)) {
    const absPath = path.join(root, relPath);
    mkdirSync(path.dirname(absPath), { recursive: true });
    writeFileSync(absPath, content, 'utf8');
  }
}

function initGitRepo(root: string): void {
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: root });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: root });
  execFileSync('git', ['add', '-A'], { cwd: root });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: root });
}

function createCleanFixture(options?: { withGit?: boolean }): string {
  const root = createTempDir('wb2-hygiene-');
  writeFiles(root, {
    'AGENTS.md': [
      '# AGENTS.md',
      '',
      '- [ask-wb2](.agents/skills/ask-wb2/SKILL.md)',
      '',
    ].join('\n'),
    'CLAUDE.md': '@AGENTS.md\n',
    'README.md': [
      '# Fixture',
      '',
      '- [ask-wb2](.agents/skills/ask-wb2/SKILL.md)',
      '- [Active plans](plans/README.md)',
      '',
    ].join('\n'),
    'DESIGN.md': [
      '# Design',
      '',
      '| `--wb2-bg` | `#000` | `#fff` |',
      '- `--color-bg: var(--wb2-bg)`',
      '',
    ].join('\n'),
    'apps/web/src/styles/tokens.css': [
      ':root {',
      '  --wb2-bg: #000000;',
      '}',
      '@theme inline {',
      '  --color-bg: var(--wb2-bg);',
      '}',
      '',
    ].join('\n'),
    'plans/README.md': [
      '# Active Plans',
      '',
      '- [feature-one.md](feature-one.md)',
      '- [Archive](archive/README.md)',
      '',
    ].join('\n'),
    'plans/feature-one.md': [
      '# Feature One',
      '',
      'Status: In Progress',
      '- [ ] Build feature',
      '',
    ].join('\n'),
    'plans/archive/README.md': [
      '# Archived Plans',
      '',
      '- [done-plan.md](done-plan.md)',
      '',
    ].join('\n'),
    'plans/archive/done-plan.md': [
      '# Done Plan',
      '',
      'Status: Complete',
      '- [x] Completed step',
      '',
      '```markdown',
      '- [ ] Example checkbox in fenced block is ignored',
      '```',
      '',
    ].join('\n'),
    '.agents/skills/ask-wb2/SKILL.md': [
      '---',
      'name: ask-wb2',
      'description: Test fixture skill.',
      '---',
      '',
      '# Ask WB2',
      '',
    ].join('\n'),
    '.agents/skills/ask-wb2/agents/openai.yaml': [
      'interface:',
      '  display_name: "Ask WB2"',
      '  short_description: "Query local cache"',
      '',
    ].join('\n'),
    '.agents/hooks.json': JSON.stringify(
      {
        'wb2-guard': {
          PreToolUse: [
            {
              matcher: 'run_command|write_to_file',
              hooks: [
                {
                  type: 'command',
                  command: 'node scripts/agent-guard.mjs --hook',
                  timeout: 10,
                },
              ],
            },
          ],
        },
      },
      null,
      2,
    ),
    'scripts/agent-guard.mjs': '// placeholder guard script for fixture\n',
    '.github/workflows/ci.yml': [
      'name: CI',
      'on: pull_request',
      'concurrency:',
      '  group: ci-${{ github.ref }}',
      'jobs:',
      '  lint:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - run: echo ok',
      '        env:',
      '          REF: ${{ github.ref }}',
      '',
    ].join('\n'),
  });

  if (options?.withGit) {
    initGitRepo(root);
  }
  return root;
}

interface GuardModule {
  evaluateHookPayload: (
    payload: Record<string, unknown> | string,
    options?: { repoRoot?: string },
  ) => { decision: string; reason?: string };
  scanRepoForDebugProbes: (rootDir: string) => string[];
}

interface CheckResult {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'skip';
  summary: string;
  errors: string[];
}

interface ValidateModule {
  validateRepo: (rootDir: string) => { ok: boolean; checks: CheckResult[] };
}

async function loadGuard(): Promise<GuardModule> {
  return (await import(pathToFileURL(GUARD_SCRIPT).href)) as GuardModule;
}

async function loadValidator(): Promise<ValidateModule> {
  return (await import(pathToFileURL(VALIDATE_SCRIPT).href)) as ValidateModule;
}

function getCheck(result: { checks: CheckResult[] }, id: string): CheckResult {
  const check = result.checks.find((c) => c.id === id);
  if (!check) {
    throw new Error(`Missing check with id "${id}"`);
  }
  return check;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('agent-guard.mjs (#63)', () => {
  it('allows safe shell commands and safe file writes', async () => {
    const { evaluateHookPayload } = await loadGuard();

    expect(
      evaluateHookPayload({
        toolCall: { name: 'run_command', args: { CommandLine: 'pnpm test && git status' } },
      }),
    ).toEqual({ decision: 'allow' });

    expect(
      evaluateHookPayload({
        toolCall: { name: 'write_to_file', args: { TargetFile: 'apps/server/src/index.ts' } },
      }),
    ).toEqual({ decision: 'allow' });

    expect(
      evaluateHookPayload({
        toolCall: {
          name: 'replace_file_content',
          args: { TargetFile: '.agents/skills/ask-wb2/SKILL.md' },
        },
      }),
    ).toEqual({ decision: 'allow' });
  });

  it('returns force_ask for every restricted command rule', async () => {
    const { evaluateHookPayload } = await loadGuard();

    const cases: Array<[string, string]> = [
      ['gh pr merge 1 --admin', 'ADMIN_MERGE_BYPASS'],
      ['gh pr merge 1 --bypass', 'ADMIN_MERGE_BYPASS'],
      ['git push --force origin main', 'FORCE_PUSH_PROTECTED'],
      ['git push -f origin main', 'FORCE_PUSH_PROTECTED'],
      ['git push origin +HEAD:main', 'FORCE_PUSH_PROTECTED'],
      ['gh pr merge 42 --squash', 'PR_MERGE_EXEC'],
      ['git reset --hard', 'DESTRUCTIVE_GIT_RESET'],
      ['git clean -fd', 'DESTRUCTIVE_GIT_RESET'],
      ['gh repo edit GCherry/win-by-two --enable-wiki=false', 'REPO_SETTINGS_EDIT'],
      ['gh api -X PATCH repos/GCherry/win-by-two -f description=x', 'REPO_SETTINGS_EDIT'],
    ];

    for (const [cmd, ruleId] of cases) {
      const res = evaluateHookPayload({
        toolCall: { name: 'run_command', args: { CommandLine: cmd } },
      });
      expect(res.decision, `expected force_ask for "${cmd}"`).toBe('force_ask');
      expect(res.reason, `expected rule ${ruleId} for "${cmd}"`).toContain(`[${ruleId}]`);
    }
  });

  it('blocks writes into linked .claude/skills and .cursor/skills paths including traversal and Windows slashes', async () => {
    const { evaluateHookPayload } = await loadGuard();
    const root = createTempDir('wb2-guard-root-');

    const paths = [
      '.claude/skills/foo/SKILL.md',
      '.cursor/skills/foo/SKILL.md',
      '.claude\\skills\\foo\\SKILL.md',
      path.join(root, 'apps', '..', '.claude', 'skills', 'foo', 'SKILL.md'),
    ];

    for (const target of paths) {
      const res = evaluateHookPayload(
        { toolCall: { name: 'write_to_file', args: { TargetFile: target } } },
        { repoRoot: root },
      );
      expect(res.decision, `expected force_ask for "${target}"`).toBe('force_ask');
      expect(res.reason).toContain('[SYMLINK_DIR_WRITE]');
    }
  });

  it('fails closed on malformed hook payloads', async () => {
    const { evaluateHookPayload } = await loadGuard();

    for (const payload of [
      '{not-json',
      '[]',
      { toolCall: {} },
      { toolCall: { name: 'run_command', args: 'bad' } },
    ] as Array<string | Record<string, unknown>>) {
      const res = evaluateHookPayload(payload);
      expect(res.decision).toBe('force_ask');
      expect(res.reason).toContain('[MALFORMED_HOOK_PAYLOAD]');
    }
  });

  it('runs --hook over stdin and scans code files for leftover debug probes via --check-probes', async () => {
    const hookProc = spawnSync(process.execPath, [GUARD_SCRIPT, '--hook'], {
      input: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'git push -f origin main' } } }),
      encoding: 'utf8',
    });
    expect(hookProc.status).toBe(0);
    const parsed = JSON.parse(hookProc.stdout) as { decision: string; reason: string };
    expect(parsed.decision).toBe('force_ask');
    expect(parsed.reason).toContain('[FORCE_PUSH_PROTECTED]');

    const cleanDir = createCleanFixture();
    const cleanProc = spawnSync(process.execPath, [GUARD_SCRIPT, '--check-probes', '--root', cleanDir], {
      encoding: 'utf8',
    });
    expect(cleanProc.status).toBe(0);

    const probeToken = '[' + 'DEBUG-PROBE]';
    const dirtyDir = createCleanFixture();
    writeFiles(dirtyDir, {
      'apps/server/src/leak.ts': `export const x = "${probeToken}";\n`,
      'scripts/helper.mjs': `// ${probeToken}\n`,
      '.github/workflows/extra.yml': `# ${probeToken}\n`,
    });
    const { scanRepoForDebugProbes } = await loadGuard();
    const hits = scanRepoForDebugProbes(dirtyDir);
    expect(hits.length).toBeGreaterThanOrEqual(3);
    const dirtyProc = spawnSync(process.execPath, [GUARD_SCRIPT, '--check-probes', '--root', dirtyDir], {
      encoding: 'utf8',
    });
    expect(dirtyProc.status).toBe(1);
    expect(dirtyProc.stderr).toContain('leak.ts');
  });
});

describe('validate-repo.mjs (#63)', () => {
  it('passes all 8 checks on a clean fixture repository', async () => {
    const root = createCleanFixture({ withGit: true });
    const { validateRepo } = await loadValidator();
    const result = validateRepo(root);

    expect(result.ok, JSON.stringify(result.checks, null, 2)).toBe(true);
    expect(result.checks).toHaveLength(8);
    expect(getCheck(result, 'hooks-and-glossary').status).toBe('skip');
  });

  it('catches missing plan indexes, unindexed files, and stale index links', async () => {
    const { validateRepo } = await loadValidator();

    const missingIdx = createCleanFixture();
    rmSync(path.join(missingIdx, 'plans/README.md'));
    rmSync(path.join(missingIdx, 'plans/archive/README.md'));
    const missingRes = validateRepo(missingIdx);
    expect(getCheck(missingRes, 'plan-indexes').status).toBe('fail');
    expect(getCheck(missingRes, 'plan-indexes').errors.join('\n')).toContain('plans/README.md');
    expect(getCheck(missingRes, 'plan-indexes').errors.join('\n')).toContain('plans/archive/README.md');

    const unindexed = createCleanFixture();
    writeFiles(unindexed, {
      'plans/orphan.md': '# Orphan\nStatus: In Progress\n',
      'plans/README.md': '# Active Plans\n\n- [feature-one.md](feature-one.md)\n- [gone.md](gone.md)\n',
    });
    const unindexedRes = validateRepo(unindexed);
    const idxErrs = getCheck(unindexedRes, 'plan-indexes').errors.join('\n');
    expect(idxErrs).toContain('orphan.md');
    expect(idxErrs).toContain('gone.md');
  });

  it('catches unchecked checkboxes and non-terminal statuses in plans/archive/', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture();
    writeFiles(root, {
      'plans/archive/done-plan.md': [
        '# Done Plan',
        'Status: Complete',
        '- [ ] Forgot to check this',
        '',
      ].join('\n'),
      'plans/archive/bold-status.md': [
        '# Bold Status Plan',
        '**Status:** Complete',
        '- [ ] Forgot bold status checkbox',
        '',
      ].join('\n'),
      'plans/archive/wip-plan.md': '# WIP\nStatus: In Progress\n',
      'plans/archive/README.md':
        '- [done-plan.md](done-plan.md)\n- [bold-status.md](bold-status.md)\n- [wip-plan.md](wip-plan.md)\n',
    });
    const res = validateRepo(root);
    const check = getCheck(res, 'archived-plans');
    expect(check.status).toBe('fail');
    expect(check.errors.join('\n')).toContain('done-plan.md');
    expect(check.errors.join('\n')).toContain('bold-status.md');
    expect(check.errors.join('\n')).toContain('wip-plan.md');
  });

  it('catches CLAUDE.md, SKILL.md frontmatter, openai.yaml, link, and tracked symlink-dir violations', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture({ withGit: true });

    writeFiles(root, {
      'CLAUDE.md': '# Missing import\n',
      '.agents/skills/ask-wb2/SKILL.md': [
        '---',
        'name: wrong-name',
        'description: Bad skill',
        'extra_key: nope',
        '---',
        '',
      ].join('\n'),
      'AGENTS.md': '# No skill links\n',
      'README.md': '# No skill links\n',
      '.claude/skills/ask-wb2/SKILL.md': '# Do not track\n',
    });
    rmSync(path.join(root, '.agents/skills/ask-wb2/agents/openai.yaml'));
    execFileSync('git', ['add', '-f', '.claude/skills/ask-wb2/SKILL.md'], { cwd: root });

    const res = validateRepo(root);
    const check = getCheck(res, 'repo-skills');
    expect(check.status).toBe('fail');
    const msg = check.errors.join('\n');
    expect(msg).toContain('CLAUDE.md');
    expect(msg).toContain('extra_key');
    expect(msg).toContain('wrong-name');
    expect(msg).toContain('openai.yaml');
    expect(msg).toContain('AGENTS.md');
    expect(msg).toContain('README.md');
    expect(msg).toContain('.claude/skills/ask-wb2/SKILL.md');
  });

  it('catches DESIGN.md vs tokens.css drift in both directions', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture();
    writeFiles(root, {
      'DESIGN.md': '# Design\n- `--color-ghost: var(--wb2-ghost)`\n',
    });
    const res = validateRepo(root);
    const check = getCheck(res, 'design-tokens');
    expect(check.status).toBe('fail');
    const msg = check.errors.join('\n');
    expect(msg).toContain('--wb2-bg');
    expect(msg).toContain('--color-bg');
    expect(msg).toContain('--color-ghost');
  });

  it('catches leftover debug probes and broken relative links while ignoring fenced/inline code', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture();
    const probeToken = '[' + 'DEBUG-LEAK]';
    writeFiles(root, {
      'apps/server/src/bad.ts': `// ${probeToken}\n`,
      'docs/guide.md': [
        '# Guide',
        '[broken](./missing.md#heading)',
        '[external](https://example.com/nope)',
        '[anchor](#local)',
        '`[inline-ignored](./nope-inline.md)`',
        '```md',
        '[fenced-ignored](./nope-fenced.md)',
        '```',
        '',
      ].join('\n'),
    });
    const res = validateRepo(root);
    expect(getCheck(res, 'debug-probes').status).toBe('fail');
    expect(getCheck(res, 'debug-probes').errors.join('\n')).toContain('bad.ts');

    const linkCheck = getCheck(res, 'markdown-links');
    expect(linkCheck.status).toBe('fail');
    expect(linkCheck.errors).toHaveLength(1);
    expect(linkCheck.errors[0]).toContain('missing.md');
  });

  it('catches ${{ }} interpolation in single-line and multi-line workflow run: blocks', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture();
    writeFiles(root, {
      '.github/workflows/ci.yml': [
        'name: CI',
        'on: pull_request',
        'jobs:',
        '  test:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - run: echo "${{ github.event.issue.title }}"',
        '      - name: Multi',
        '        run: |',
        '          echo safe',
        '          echo "${{ github.head_ref }}"',
        '      - name: Env is allowed',
        '        env:',
        '          TITLE: ${{ github.event.issue.title }}',
        '        run: echo "$TITLE"',
        '',
      ].join('\n'),
    });
    const res = validateRepo(root);
    const check = getCheck(res, 'workflow-expressions');
    expect(check.status).toBe('fail');
    expect(check.errors).toHaveLength(2);
  });

  it('validates .agents/hooks.json and activates GLOSSARY.md _Avoid_ scan when present', async () => {
    const { validateRepo } = await loadValidator();
    const root = createCleanFixture();
    writeFiles(root, {
      '.agents/hooks.json': '{not-json',
      'GLOSSARY.md': [
        '# Glossary',
        '',
        '**Conversation**:',
        'A Q&A thread inside Ask WB2.',
        '_Avoid_: session',
        '',
      ].join('\n'),
      'plans/feature-one.md': '# Feature One\nStatus: In Progress\nTrack chat session history.\n',
    });
    const res = validateRepo(root);
    const check = getCheck(res, 'hooks-and-glossary');
    expect(check.status).toBe('fail');
    const msg = check.errors.join('\n');
    expect(msg).toContain('.agents/hooks.json');
    expect(msg).toContain('session');
  });

  it('exits 0 on clean fixture and 1 on broken fixture via CLI', () => {
    const cleanRoot = createCleanFixture();
    const okProc = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--root', cleanRoot], {
      encoding: 'utf8',
    });
    expect(okProc.status, okProc.stderr + okProc.stdout).toBe(0);

    const brokenRoot = createCleanFixture();
    rmSync(path.join(brokenRoot, 'plans/README.md'));
    const failProc = spawnSync(process.execPath, [VALIDATE_SCRIPT, '--root', brokenRoot], {
      encoding: 'utf8',
    });
    expect(failProc.status).toBe(1);
    expect(failProc.stderr + failProc.stdout).toContain('plans/README.md');
  });
});
