import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ESLint as ESLintClass, Linter } from 'eslint';
import { describe, expect, it } from 'vitest';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '../../../..');

const rootRequire = createRequire(path.join(REPO_ROOT, 'package.json'));
const { ESLint } = rootRequire('eslint') as { ESLint: typeof ESLintClass };

const eslint = new ESLint({ cwd: REPO_ROOT });

async function lintSnippet(code: string, relPath: string): Promise<Linter.LintMessage[]> {
  const [result] = await eslint.lintText(code, {
    filePath: path.join(REPO_ROOT, relPath),
  });
  return result?.messages ?? [];
}

function readJson(relPath: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, relPath), 'utf8')) as Record<string, unknown>;
}

function readText(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

describe('tooling & ESLint architectural boundaries (#61)', () => {
  it('migrates eslint.config.mjs to defineConfig and ignores worktrees/playwright artifacts', () => {
    const configSource = readText('eslint.config.mjs');
    expect(configSource).toContain("from 'eslint/config'");
    expect(configSource).toContain('defineConfig(');
    expect(configSource).not.toContain('tseslint.config(');
    expect(configSource).toContain('.worktrees/**');
    expect(configSource).toContain('**/playwright-report/**');
    expect(configSource).toContain('**/test-results/**');
  });

  it('enforces @wb2/core Expo portability (bans Node, DOM, UI, server imports and globals)', async () => {
    const badImports = [
      "import fs from 'node:fs'; export const a = fs;",
      "import path from 'path'; export const a = path;",
      "import { createRoot } from 'react-dom/client'; export const a = createRoot;",
      "import { LineChart } from 'recharts'; export const a = LineChart;",
      "import { Hono } from 'hono'; export const a = Hono;",
      "import { x } from '@wb2/server'; export const a = x;",
    ];
    for (const snippet of badImports) {
      const msgs = await lintSnippet(snippet, 'packages/core/src/sample.ts');
      expect(
        msgs.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
        `expected no-restricted-imports error for: ${snippet}`,
      ).not.toHaveLength(0);
    }

    const badGlobals = [
      'export const a = window.location;',
      'export const a = document.body;',
      'export const a = process.env;',
      "export const a = Buffer.from('a');",
    ];
    for (const snippet of badGlobals) {
      const msgs = await lintSnippet(snippet, 'packages/core/src/sample.ts');
      expect(
        msgs.filter((m) => m.ruleId === 'no-restricted-globals' && m.severity === 2),
        `expected no-restricted-globals error for: ${snippet}`,
      ).not.toHaveLength(0);
    }

    const allowed = [
      "import { queryOptions } from '@tanstack/react-query'; export const a = queryOptions;",
      'export function fn() { const window = 1; return window; }',
    ];
    for (const snippet of allowed) {
      const msgs = await lintSnippet(snippet, 'packages/core/src/sample.ts');
      expect(
        msgs.filter(
          (m) => m.ruleId === 'no-restricted-imports' || m.ruleId === 'no-restricted-globals',
        ),
        `expected no boundary error for: ${snippet}`,
      ).toHaveLength(0);
    }
  });

  it('forbids fitbod <-> google cross-imports while allowing shared/', async () => {
    const fitbodBad = await lintSnippet(
      "import { x } from '../google/oauth.js'; export const a = x;",
      'apps/server/src/fitbod/sample.ts',
    );
    expect(
      fitbodBad.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const googleBad = await lintSnippet(
      "import { x } from '../fitbod/oauth.js'; export const a = x;",
      'apps/server/src/google/sample.ts',
    );
    expect(
      googleBad.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const sharedAllowed = await lintSnippet(
      "import { x } from '../shared/oauth-common.js'; export const a = x;",
      'apps/server/src/fitbod/sample.ts',
    );
    expect(sharedAllowed.filter((m) => m.ruleId === 'no-restricted-imports')).toHaveLength(0);

    const pelotonToFitbod = await lintSnippet(
      "import { x } from '../fitbod/oauth.js'; export const a = x;",
      'apps/server/src/peloton/sample.ts',
    );
    expect(
      pelotonToFitbod.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const pelotonToGoogle = await lintSnippet(
      "import { x } from '../google/oauth.js'; export const a = x;",
      'apps/server/src/peloton/sample.ts',
    );
    expect(
      pelotonToGoogle.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const fitbodToPeloton = await lintSnippet(
      "import { x } from '../peloton/oauth.js'; export const a = x;",
      'apps/server/src/fitbod/sample.ts',
    );
    expect(
      fitbodToPeloton.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const googleToPeloton = await lintSnippet(
      "import { x } from '../peloton/oauth.js'; export const a = x;",
      'apps/server/src/google/sample.ts',
    );
    expect(
      googleToPeloton.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);
  });

  it('isolates Recharts to features/**/components/** and bans @wb2/server across all apps/web/src/**', async () => {
    const dashboardBad = await lintSnippet(
      "import { ResponsiveContainer } from 'recharts'; export const a = ResponsiveContainer;",
      'apps/web/src/features/dashboard/DashboardView.tsx',
    );
    expect(
      dashboardBad.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const appShellBad = await lintSnippet(
      "import { ResponsiveContainer } from 'recharts'; export const a = ResponsiveContainer;",
      'apps/web/src/app/AppShell.tsx',
    );
    expect(
      appShellBad.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
    ).not.toHaveLength(0);

    const componentAllowed = await lintSnippet(
      "import { ResponsiveContainer } from 'recharts'; export const a = ResponsiveContainer;",
      'apps/web/src/features/dashboard/components/DualWaveChart.tsx',
    );
    expect(componentAllowed.filter((m) => m.ruleId === 'no-restricted-imports')).toHaveLength(0);

    for (const file of [
      'apps/web/src/features/dashboard/DashboardView.tsx',
      'apps/web/src/features/dashboard/components/DualWaveChart.tsx',
    ]) {
      const serverBad = await lintSnippet(
        "import { x } from '@wb2/server'; export const a = x;",
        file,
      );
      expect(
        serverBad.filter((m) => m.ruleId === 'no-restricted-imports' && m.severity === 2),
        `expected @wb2/server ban in ${file}`,
      ).not.toHaveLength(0);
    }
  });

  it('bans hex color literals in TSX (including .test.tsx) without flagging anchors or prose', async () => {
    const badSnippets = [
      'export const a = <svg fill="#fff" />;',
      'export const a = <div className="bg-[#123456]" />;',
      'export const x = "p-2"; export const a = <div className={`text-[#abcdef80] ${x}`} />;',
      "export const a = <div style={{ color: '#00ff' }} />;",
    ];

    for (const target of [
      'apps/web/src/features/dashboard/Sample.tsx',
      'apps/web/src/__tests__/Sample.test.tsx',
    ]) {
      for (const snippet of badSnippets) {
        const msgs = await lintSnippet(snippet, target);
        expect(
          msgs.filter((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
          `expected hex-literal error in ${target} for: ${snippet}`,
        ).not.toHaveLength(0);
      }
    }

    const allowedSnippets = [
      'export const a = <a href="#main-content">Skip</a>;',
      "export const a = 'Root element #root not found';",
      "export const a = '# Bench & Sleep Thread';",
      "export const a = 'Issue #60';",
    ];
    for (const snippet of allowedSnippets) {
      const msgs = await lintSnippet(snippet, 'apps/web/src/features/dashboard/Sample.tsx');
      expect(
        msgs.filter((m) => m.ruleId === 'no-restricted-syntax'),
        `expected no hex-literal error for: ${snippet}`,
      ).toHaveLength(0);
    }
  });

  it('bans unpinned Date clocks in non-live unit tests and exempts *.live.test.ts', async () => {
    const badSnippets = [
      'export const d = new Date();',
      'export const t = Date.now();',
      'export const s = Date();',
    ];

    for (const target of [
      'apps/web/src/__tests__/Sample.test.tsx',
      'apps/server/src/__tests__/sample.test.ts',
    ]) {
      for (const snippet of badSnippets) {
        const msgs = await lintSnippet(snippet, target);
        expect(
          msgs.filter((m) => m.ruleId === 'no-restricted-syntax' && m.severity === 2),
          `expected unpinned clock error in ${target} for: ${snippet}`,
        ).not.toHaveLength(0);
      }
    }

    const allowedSnippets = [
      "export const d = new Date('2026-12-20T12:30:00.000Z');",
      'export const d = new Date(Date.UTC(2026, 11, 20));',
    ];
    for (const snippet of allowedSnippets) {
      const msgs = await lintSnippet(snippet, 'apps/web/src/__tests__/Sample.test.tsx');
      expect(msgs.filter((m) => m.ruleId === 'no-restricted-syntax')).toHaveLength(0);
    }

    const liveMsgs = await lintSnippet(
      'export const d = new Date(); export const t = Date.now();',
      'apps/server/src/__tests__/fitbod.live.test.ts',
    );
    expect(liveMsgs.filter((m) => m.ruleId === 'no-restricted-syntax')).toHaveLength(0);
  });

  it('warns on max-lines > 500 for non-test production source only', async () => {
    const longFile = Array.from({ length: 505 }, (_, i) => `export const v${i} = ${i};`).join('\n');

    const prodMsgs = await lintSnippet(longFile, 'apps/server/src/sample.ts');
    const prodMaxLines = prodMsgs.filter((m) => m.ruleId === 'max-lines');
    expect(prodMaxLines).toHaveLength(1);
    expect(prodMaxLines[0]?.severity).toBe(1);

    const testMsgs = await lintSnippet(longFile, 'apps/server/src/__tests__/sample.test.ts');
    expect(testMsgs.filter((m) => m.ruleId === 'max-lines')).toHaveLength(0);
  });

  it('aligns package.json scripts, versions, and GitHub Actions workflows', () => {
    const rootPkg = readJson('package.json');
    const rootScripts = rootPkg['scripts'] as Record<string, string>;
    const rootEngines = rootPkg['engines'] as Record<string, string>;
    expect(rootPkg['packageManager']).toBe('pnpm@12.21.0');
    expect(rootEngines['node']).toBe('>=22.22.2');
    expect(rootScripts['verify']).toBe(
      'pnpm lint && pnpm typecheck && pnpm build && pnpm test && pnpm validate:repo',
    );
    expect(rootScripts['pretest:e2e']).toContain('@wb2/core build');
    expect(rootScripts['wb2']).toContain('--conditions=@wb2/source');

    const serverPkg = readJson('apps/server/package.json');
    const serverScripts = serverPkg['scripts'] as Record<string, string>;
    expect(serverScripts['dev']).toContain('--conditions=@wb2/source');
    expect(serverScripts['wb2']).toContain('--conditions=@wb2/source');

    const webPkg = readJson('apps/web/package.json');
    const webDeps = webPkg['dependencies'] as Record<string, string>;
    const webScripts = webPkg['scripts'] as Record<string, string>;
    expect(webDeps['recharts']).toBe('^3.11.3');
    expect(webScripts['pretest:e2e']).toContain('@wb2/core build');

    for (const wfPath of [
      '.github/workflows/ci.yml',
      '.github/workflows/security.yml',
      '.github/workflows/release.yml',
    ]) {
      const wf = readText(wfPath);
      expect(wf, `${wfPath} should not hardcode pnpm version: 12`).not.toMatch(/version:\s*12\b/);
    }

    const ciYml = readText('.github/workflows/ci.yml');
    const testJobSection = ciYml.split('\n  e2e:')[0]?.split('\n  test:')[1] ?? '';
    expect(testJobSection).not.toContain('Build @wb2/core');

    const releaseYml = readText('.github/workflows/release.yml');
    expect(releaseYml).toContain('pnpm verify');
  });
});
