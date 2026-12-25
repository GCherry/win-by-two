import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
              matcher:
                'run_command|bash|execute_command|shell|terminal|write_file|edit_file|write|edit|multiedit|write_to_file|replace_file_content|multi_replace_file_content',
              hooks: [
                {
                  type: 'command',
                  command: 'node ../scripts/agent-guard.mjs --hook',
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
    '.github/dependabot.yml': [
      'version: 2',
      'updates:',
      '  - package-ecosystem: "npm"',
      '    directory: "/"',
      '    open-pull-requests-limit: 5',
      '    cooldown:',
      '      default-days: 7',
      '      semver-major-days: 14',
      '    groups:',
      '      production-dependencies:',
      '        dependency-type: "production"',
      '        update-types: ["minor", "patch"]',
      '      development-dependencies:',
      '        dependency-type: "development"',
      '        update-types: ["minor", "patch"]',
      '      major-dependencies:',
      '        patterns:',
      '          - "*"',
      '        update-types:',
      '          - "major"',
      '  - package-ecosystem: "github-actions"',
      '    directory: "/"',
      '    cooldown:',
      '      default-days: 7',
      '    groups:',
      '      github-actions:',
      '        patterns:',
      '          - "*"',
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
  it('passes all 9 checks on a clean fixture repository', async () => {
    const root = createCleanFixture({ withGit: true });
    const { validateRepo } = await loadValidator();
    const result = validateRepo(root);

    expect(result.ok, JSON.stringify(result.checks, null, 2)).toBe(true);
    expect(result.checks).toHaveLength(9);
    expect(getCheck(result, 'hooks-and-glossary').status).toBe('skip');
    expect(getCheck(result, 'dependabot-config').status).toBe('pass');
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

  it('catches DESIGN.md vs tokens.css drift in both directions and missing files (B3)', async () => {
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

    const missingDesign = createCleanFixture();
    rmSync(path.join(missingDesign, 'DESIGN.md'));
    expect(getCheck(validateRepo(missingDesign), 'design-tokens').status).toBe('fail');

    const missingCss = createCleanFixture();
    rmSync(path.join(missingCss, 'apps/web/src/styles/tokens.css'));
    expect(getCheck(validateRepo(missingCss), 'design-tokens').status).toBe('fail');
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

  it('rejects symlinks escaping repo root in debug probe scan and markdown links (B6)', async () => {
    const { scanRepoForDebugProbes } = await loadGuard();
    const { validateRepo } = await loadValidator();
    const outsideDir = createTempDir('wb2-outside-');
    const probeToken = '[' + 'DEBUG-OUTSIDE]';
    const outsideCode = path.join(outsideDir, 'outside.ts');
    const outsideMd = path.join(outsideDir, 'secret.md');
    writeFiles(outsideDir, {
      'outside.ts': `// ${probeToken}\n`,
      'secret.md': '# Secret\n',
    });

    const root = createCleanFixture();
    mkdirSync(path.join(root, 'apps/server/src'), { recursive: true });
    mkdirSync(path.join(root, 'docs'), { recursive: true });
    symlinkSync(outsideCode, path.join(root, 'apps/server/src/link.ts'));
    symlinkSync(outsideMd, path.join(root, 'docs/escape.md'));
    writeFiles(root, {
      'docs/pointer.md': '# Pointer\n[escape](./escape.md)\n',
    });

    const probeHits = scanRepoForDebugProbes(root);
    expect(probeHits.some((h) => h.includes('link.ts') && h.includes('symlink'))).toBe(true);
    expect(probeHits.some((h) => h.includes('DEBUG-OUTSIDE'))).toBe(false);

    const linkCheck = getCheck(validateRepo(root), 'markdown-links');
    expect(linkCheck.status).toBe('fail');
    expect(linkCheck.errors.join('\n')).toContain('escape.md');
  });

  it('catches ${{ }} interpolation across YAML run: forms including nested run:, |2, multi-line quoted, and -   run: (B4)', async () => {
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
        '          run: echo ok',
        '          echo "${{ github.head_ref }}"',
        '      - name: Explicit indent',
        '        run: |2',
        '            echo "${{ github.head_ref }}"',
        '      - name: Quoted multiline',
        '        run: "echo',
        '          ${{ github.event.issue.title }}"',
        '      -   run: |',
        '            echo "${{ github.actor }}"',
        '      - name: Quoted key',
        '        "run": echo "${{ github.head_ref }}"',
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
    expect(check.errors, check.errors.join('\n')).toHaveLength(6);
  });

  it('blocks empty-string alias shadowing and case-variant linked skill paths in agent-guard.mjs (B5)', async () => {
    const { evaluateHookPayload } = await loadGuard();

    const shadowedCmd = evaluateHookPayload({
      toolCall: {
        name: 'run_command',
        args: { CommandLine: '', command: 'git reset --hard' },
      },
    });
    expect(shadowedCmd.decision).toBe('force_ask');
    expect(shadowedCmd.reason).toContain('[DESTRUCTIVE_GIT_RESET]');

    const shadowedPath = evaluateHookPayload({
      toolCall: {
        name: 'write_to_file',
        args: { Path: '', TargetFile: '.Claude/skills/foo/SKILL.md' },
      },
    });
    expect(shadowedPath.decision).toBe('force_ask');
    expect(shadowedPath.reason).toContain('[SYMLINK_DIR_WRITE]');
  });

  it('validates .agents/hooks.json path resolution, enabled flag, matcher parity, and GLOSSARY.md _Avoid_ scan (B1, B2)', async () => {
    const { validateRepo } = await loadValidator();

    const badJsonRoot = createCleanFixture();
    writeFiles(badJsonRoot, {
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
    const res = validateRepo(badJsonRoot);
    const check = getCheck(res, 'hooks-and-glossary');
    expect(check.status).toBe('fail');
    const msg = check.errors.join('\n');
    expect(msg).toContain('.agents/hooks.json');
    expect(msg).toContain('session');

    const wrongCwdRoot = createCleanFixture();
    writeFiles(wrongCwdRoot, {
      '.agents/hooks.json': JSON.stringify({
        'wb2-guard': {
          PreToolUse: [
            {
              matcher:
                'run_command|bash|execute_command|shell|terminal|write_file|edit_file|write|edit|multiedit|write_to_file|replace_file_content|multi_replace_file_content',
              hooks: [{ type: 'command', command: 'node scripts/agent-guard.mjs --hook', timeout: 10 }],
            },
          ],
        },
      }),
    });
    const wrongCwdRes = getCheck(validateRepo(wrongCwdRoot), 'hooks-and-glossary');
    expect(wrongCwdRes.status).toBe('fail');
    expect(wrongCwdRes.errors.join('\n')).toContain('resolve');

    const disabledRoot = createCleanFixture();
    writeFiles(disabledRoot, {
      '.agents/hooks.json': JSON.stringify({
        'wb2-guard': {
          enabled: false,
          PreToolUse: [
            {
              matcher:
                'run_command|bash|execute_command|shell|terminal|write_file|edit_file|write|edit|multiedit|write_to_file|replace_file_content|multi_replace_file_content',
              hooks: [{ type: 'command', command: 'node ../scripts/agent-guard.mjs --hook', timeout: 10 }],
            },
          ],
        },
      }),
    });
    const disabledRes = getCheck(validateRepo(disabledRoot), 'hooks-and-glossary');
    expect(disabledRes.status).toBe('fail');
    expect(disabledRes.errors.join('\n')).toContain('enabled');

    const badMatcherRoot = createCleanFixture();
    writeFiles(badMatcherRoot, {
      '.agents/hooks.json': JSON.stringify({
        'wb2-guard': {
          PreToolUse: [
            {
              matcher: 'run_command|write_to_file',
              hooks: [{ type: 'command', command: 'node ../scripts/agent-guard.mjs --hook', timeout: 10 }],
            },
          ],
        },
      }),
    });
    const badMatcherRes = getCheck(validateRepo(badMatcherRoot), 'hooks-and-glossary');
    expect(badMatcherRes.status).toBe('fail');
    expect(badMatcherRes.errors.join('\n')).toContain('matcher');
  });

  it('executes the repo .agents/hooks.json command from cwd .agents/ and returns force_ask (B1)', () => {
    const hooksConfig = JSON.parse(
      readFileSync(path.join(REPO_ROOT, '.agents/hooks.json'), 'utf8'),
    ) as { 'wb2-guard': { PreToolUse: Array<{ hooks: Array<{ command: string }> }> } };
    const command = hooksConfig['wb2-guard'].PreToolUse[0]!.hooks[0]!.command;
    const args = command.trim().split(/\s+/).slice(1);
    const proc = spawnSync(process.execPath, args, {
      cwd: path.join(REPO_ROOT, '.agents'),
      input: JSON.stringify({
        toolCall: { name: 'run_command', args: { CommandLine: 'git push -f origin main' } },
      }),
      encoding: 'utf8',
    });
    expect(proc.status, proc.stderr).toBe(0);
    const parsed = JSON.parse(proc.stdout) as { decision: string; reason: string };
    expect(parsed.decision).toBe('force_ask');
    expect(parsed.reason).toContain('[FORCE_PUSH_PROTECTED]');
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

function extractChangesRunScript(workflowText: string): string {
  const match =
    /^\s+changes:[\s\S]*?^\s+run:\s*\|\r?\n((?:[ \t]{10}.*\r?\n?|\r?\n)+)/m.exec(workflowText);
  if (!match?.[1]) {
    throw new Error('Could not locate changes job run script');
  }
  return match[1]
    .split(/\r?\n/)
    .map((line) => (line.startsWith('          ') ? line.slice(10) : line))
    .join('\n');
}

function runChangesClassifier(options: {
  script: string;
  eventName: string;
  prNumber?: string;
  changedFilesCount?: string;
  apiFiles?: Array<{ filename: string; previous_filename?: string }>;
}): string {
  const binDir = createTempDir('wb2-gh-stub-');
  const outFile = path.join(binDir, 'github-output.txt');
  const payloadFile = path.join(binDir, 'pr-files.json');
  writeFileSync(payloadFile, JSON.stringify(options.apiFiles ?? []), 'utf8');

  const stubGh = path.join(binDir, 'gh');
  writeFileSync(
    stubGh,
    [
      '#!/usr/bin/env bash',
      'set -euo pipefail',
      'jq -r \'.[] | .filename, (.previous_filename // empty)\' "$WB2_STUB_FILES_JSON"',
      '',
    ].join('\n'),
    'utf8',
  );
  chmodSync(stubGh, 0o755);

  const proc = spawnSync('bash', ['-c', options.script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      GITHUB_OUTPUT: outFile,
      WB2_STUB_FILES_JSON: payloadFile,
      GH_TOKEN: 'stub-token',
      GH_REPO: 'GCherry/win-by-two',
      EVENT_NAME: options.eventName,
      PR_NUMBER: options.prNumber ?? '64',
      CHANGED_FILES_COUNT: options.changedFilesCount ?? String(options.apiFiles?.length ?? 0),
    },
  });
  if (proc.status !== 0) {
    throw new Error(`changes script failed (${proc.status}): ${proc.stderr}`);
  }
  return readFileSync(outFile, 'utf8').trim();
}

describe('CI, Dependabot policy, and workflow hygiene (#64)', () => {
  it('enforces cooldown and npm major grouping across Dependabot configs', async () => {
    const { validateRepo } = await loadValidator();

    const missing = createCleanFixture();
    rmSync(path.join(missing, '.github/dependabot.yml'));
    expect(getCheck(validateRepo(missing), 'dependabot-config').status).toBe('fail');

    const pre64 = createCleanFixture();
    writeFiles(pre64, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    open-pull-requests-limit: 10',
        '    groups:',
        '      production-dependencies:',
        '        dependency-type: "production"',
        '        update-types:',
        '          - "minor"',
        '          - "patch"',
        '      development-dependencies:',
        '        dependency-type: "development"',
        '        update-types:',
        '          - "minor"',
        '          - "patch"',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    groups:',
        '      github-actions:',
        '        patterns: ["*"]',
        '',
      ].join('\n'),
    });
    const pre64Check = getCheck(validateRepo(pre64), 'dependabot-config');
    expect(pre64Check.status).toBe('fail');
    const pre64Msg = pre64Check.errors.join('\n');
    expect(pre64Msg).toContain('"npm" must declare a cooldown');
    expect(pre64Msg).toContain('"npm" groups must cover "major"');
    expect(pre64Msg).toContain('"github-actions" must declare a cooldown');

    const zeroCooldown = createCleanFixture();
    writeFiles(zeroCooldown, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 0',
        '      semver-major-days: 0',
        '    groups:',
        '      major-dependencies:',
        '        patterns: ["*"]',
        '        update-types: ["major"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    const zeroCheck = getCheck(validateRepo(zeroCooldown), 'dependabot-config');
    expect(zeroCheck.status).toBe('fail');
    expect(zeroCheck.errors.join('\n')).toContain('default-days');
    expect(zeroCheck.errors.join('\n')).toContain('semver-major-days');

    const devOnlyMajor = createCleanFixture();
    writeFiles(devOnlyMajor, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7 # 1 week',
        '    groups:',
        '      production-dependencies:',
        '        dependency-type: "production"',
        '        update-types: ["minor", "patch"]',
        '      development-dependencies:',
        '        dependency-type: "development"',
        '        update-types: ["major", "minor", "patch"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(devOnlyMajor), 'dependabot-config').status).toBe('fail');

    const bothProdDevMajor = createCleanFixture();
    writeFiles(bothProdDevMajor, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      production-dependencies:',
        '        dependency-type: "production"',
        '        update-types: ["major", "minor", "patch"]',
        '      development-dependencies:',
        '        dependency-type: "development"',
        '        update-types: ["major", "minor", "patch"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(bothProdDevMajor), 'dependabot-config').status).toBe('pass');

    const quotedPatchOnly = createCleanFixture();
    writeFiles(quotedPatchOnly, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      "my-group":',
        '        patterns: ["lodash"]',
        '        update-types: ["patch"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(quotedPatchOnly), 'dependabot-config').status).toBe('fail');

    const excludedAll = createCleanFixture();
    writeFiles(excludedAll, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      major-dependencies:',
        '        patterns: ["*"]',
        '        exclude-patterns: ["*"]',
        '        update-types: ["major"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(excludedAll), 'dependabot-config').status).toBe('fail');

    const securityOnlyMajor = createCleanFixture();
    writeFiles(securityOnlyMajor, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      major-dependencies:',
        '        applies-to: "security-updates"',
        '        patterns: ["*"]',
        '        update-types: ["major"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(securityOnlyMajor), 'dependabot-config').status).toBe('fail');

    const emptyDepTypeAndQuotedInt = createCleanFixture();
    writeFiles(emptyDepTypeAndQuotedInt, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: "7"',
        '    groups:',
        '      major-dependencies:',
        '        dependency-type: ""',
        '        patterns: ["*"]',
        '        update-types: ["major"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    const edgeCheck = getCheck(validateRepo(emptyDepTypeAndQuotedInt), 'dependabot-config');
    expect(edgeCheck.status).toBe('fail');
    expect(edgeCheck.errors.join('\n')).toContain('default-days');
    expect(edgeCheck.errors.join('\n')).toContain('major');

    const validQuotedGroup = createCleanFixture();
    writeFiles(validQuotedGroup, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      "major-dependencies":',
        '        applies-to: "version-updates"',
        '        patterns: ["*"]',
        '        update-types: ["major"]',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(validQuotedGroup), 'dependabot-config').status).toBe('pass');

    const inlineGroupFlow = createCleanFixture();
    writeFiles(inlineGroupFlow, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      major-dependencies: { patterns: ["lodash"], update-types: ["patch"] }',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    const inlineGroupCheck = getCheck(validateRepo(inlineGroupFlow), 'dependabot-config');
    expect(inlineGroupCheck.status).toBe('fail');
    expect(inlineGroupCheck.errors.join('\n')).toContain('inline group value');

    const emptyGroup = createCleanFixture();
    writeFiles(emptyGroup, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '    groups:',
        '      empty-group:',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    expect(getCheck(validateRepo(emptyGroup), 'dependabot-config').status).toBe('fail');

    const inlineGroupsAndCooldown = createCleanFixture();
    writeFiles(inlineGroupsAndCooldown, {
      '.github/dependabot.yml': [
        'version: 2',
        'updates:',
        '  - package-ecosystem: "npm"',
        '    directory: "/"',
        '    cooldown: { default-days: 7 }',
        '    groups: { major-dependencies: { patterns: ["*"], update-types: ["major"] } }',
        '  - package-ecosystem: "github-actions"',
        '    directory: "/"',
        '    cooldown:',
        '      default-days: 7',
        '',
      ].join('\n'),
    });
    const inlineSectionsCheck = getCheck(validateRepo(inlineGroupsAndCooldown), 'dependabot-config');
    expect(inlineSectionsCheck.status).toBe('fail');
    expect(inlineSectionsCheck.errors.join('\n')).toContain('inline cooldown value');
    expect(inlineSectionsCheck.errors.join('\n')).toContain('inline groups value');
  });

  it('supports --only <check-id> and fails closed on missing or unknown IDs', () => {
    const cleanRoot = createCleanFixture();
    const okProc = spawnSync(
      process.execPath,
      [VALIDATE_SCRIPT, '--only', 'dependabot-config', '--root', cleanRoot],
      { encoding: 'utf8' },
    );
    expect(okProc.status, okProc.stderr + okProc.stdout).toBe(0);
    expect(okProc.stdout).toContain('[PASS] Dependabot Config Policy');
    expect(okProc.stdout).not.toContain('Plan Indexes');

    const badRoot = createCleanFixture();
    rmSync(path.join(badRoot, '.github/dependabot.yml'));
    const failProc = spawnSync(
      process.execPath,
      [VALIDATE_SCRIPT, '--only', 'dependabot-config', '--root', badRoot],
      { encoding: 'utf8' },
    );
    expect(failProc.status).toBe(1);
    expect(failProc.stdout).toContain('[FAIL] Dependabot Config Policy');

    const unknownProc = spawnSync(
      process.execPath,
      [VALIDATE_SCRIPT, '--only', 'no-such-check', '--root', cleanRoot],
      { encoding: 'utf8' },
    );
    expect(unknownProc.status).toBe(1);
    expect(unknownProc.stderr).toContain('Unknown check ID');

    const missingValProc = spawnSync(
      process.execPath,
      [VALIDATE_SCRIPT, '--only', '--root', cleanRoot],
      { encoding: 'utf8' },
    );
    expect(missingValProc.status).toBe(1);
    expect(missingValProc.stderr).toContain('Missing check ID');
  });

  it('verifies #64 workflow least-privilege, caching, fail-closed security, and .gitleaks.toml invariants', () => {
    const issueWf = readFileSync(path.join(REPO_ROOT, '.github/workflows/issue-hygiene.yml'), 'utf8');
    expect(issueWf).toContain('permissions: {}');
    expect(issueWf).toContain('types: [closed]');
    expect(issueWf).toContain("contains(github.event.issue.labels.*.name, 'work-started')");
    expect(issueWf).toContain('issues: write');
    expect(issueWf).not.toContain('actions/checkout');

    const cleanupWf = readFileSync(
      path.join(REPO_ROOT, '.github/workflows/cleanup-dependabot-branch.yml'),
      'utf8',
    );
    expect(cleanupWf).toContain('pull_request_target:');
    expect(cleanupWf).toContain('permissions: {}');
    expect(cleanupWf).toContain('github.event.pull_request.merged == false');
    expect(cleanupWf).toContain('github.event.pull_request.head.repo.full_name == github.repository');
    expect(cleanupWf).toContain("github.event.pull_request.user.login == 'dependabot[bot]'");
    expect(cleanupWf).toContain("startsWith(github.event.pull_request.head.ref, 'dependabot/')");
    expect(cleanupWf).toContain('contents: write');
    expect(cleanupWf).toContain('Reference does not exist');
    expect(cleanupWf).not.toContain('actions/checkout');

    const ciWf = readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(ciWf).toContain('hygiene:');
    const hygieneSection = ciWf.split('\n  quality:')[0]?.split('\n  hygiene:')[1] ?? '';
    expect(hygieneSection).not.toContain('needs: changes');
    expect(hygieneSection).not.toContain('pnpm install');
    expect(ciWf).toContain('actions/cache@v6');
    expect(ciWf).toContain('~/.cache/ms-playwright');
    expect(ciWf).toContain('playwright install --with-deps chromium');
    expect(ciWf).toContain('playwright install-deps chromium');

    const securityWf = readFileSync(path.join(REPO_ROOT, '.github/workflows/security.yml'), 'utf8');
    expect(securityWf).not.toContain('dep_graph');
    expect(securityWf).not.toContain('Dependency Graph is not enabled');
    expect(securityWf).toContain('actions/dependency-review-action@v5');
    expect(securityWf).toContain('fail-on-severity: high');
    const secretsSection = securityWf.split('\n  secrets:')[1] ?? '';
    expect(secretsSection).not.toContain('needs: changes');

    expect(extractChangesRunScript(securityWf)).toBe(extractChangesRunScript(ciWf));

    const gitleaks = readFileSync(path.join(REPO_ROOT, '.gitleaks.toml'), 'utf8');
    expect(gitleaks).toContain('[extend]');
    expect(gitleaks).toContain('useDefault = true');
    expect(gitleaks).toContain('wb2-google-client-secret-json');
    expect(gitleaks).toContain('wb2-committed-dotenv-secret');
    expect(gitleaks).toContain('[ \\t]*=[ \\t]*');
  });

  it('classifies docs-only PRs and fails closed on code, config, renames, non-PR events, and diff bounds', () => {
    const ciWf = readFileSync(path.join(REPO_ROOT, '.github/workflows/ci.yml'), 'utf8');
    const script = extractChangesRunScript(ciWf);

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [
          { filename: 'docs/guide.md' },
          { filename: 'plans/example.md' },
          { filename: '.agents/skills/ask-wb2/SKILL.md' },
          { filename: 'README.md' },
        ],
      }),
    ).toBe('docs_only=true');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [{ filename: 'apps/web/src/App.tsx' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [{ filename: '.agents/hooks.json' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [{ filename: '.github/workflows/ci.yml' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [{ filename: 'docs/notes.md' }, { filename: 'packages/core/src/index.ts' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        apiFiles: [{ filename: 'docs/moved.md', previous_filename: 'apps/web/src/legacy.ts' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'push',
        apiFiles: [{ filename: 'docs/notes.md' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        changedFilesCount: '0',
        apiFiles: [{ filename: 'docs/notes.md' }],
      }),
    ).toBe('docs_only=false');

    expect(
      runChangesClassifier({
        script,
        eventName: 'pull_request',
        changedFilesCount: '3001',
        apiFiles: [{ filename: 'docs/notes.md' }],
      }),
    ).toBe('docs_only=false');
  });
});
