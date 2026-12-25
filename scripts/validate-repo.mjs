#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  listRepoFiles,
  readRegularFileSafe,
  scanRepoForDebugProbes,
  SHELL_TOOLS,
  WRITE_TOOLS,
} from './agent-guard.mjs';

const FENCE_RE = /^\s*(?:```|~~~)/;
const UNCHECKED_RE = /^\s*[-*]\s+\[\s\]/;
const STATUS_LINE_RE = /^(?:\*\*Status:\*\*|(?:\*\*)?Status(?:\*\*)?:)\s*(.+)$/i;
const HTML_COMMENT_RE = /<!--[\s\S]*?-->/g;
const MARKDOWN_LINK_RE = /!?\[[^\]]*\]\(([^)]+)\)/g;
const CSS_VAR_RE = /--(?:wb2|color)-[a-z0-9-]+/g;
const YAML_KEY_RE = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/;
const RUN_KEY_RE = /^(\s*)(-\s+)?(?:"run"|'run'|run):\s*(.*)$/;
const BLOCK_SCALAR_RE = /^[|>](?:[+-][1-9]?|[1-9][+-]?)?(?:\s+#.*)?$/;
const GLOSSARY_AVOID_RE = /^_Avoid_:\s*(.+)$/gm;
const ALLOWED_SKILL_FRONTMATTER_KEYS = new Set(['name', 'description']);
const EXPECTED_HOOK_TOOLS = new Set([...SHELL_TOOLS, ...WRITE_TOOLS]);

function readIfExists(absPath) {
  if (!existsSync(absPath)) {
    return null;
  }
  return readFileSync(absPath, 'utf8');
}

function stripFencedBlocks(lines) {
  const result = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    if (FENCE_RE.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) {
      result.push({ lineNo: i + 1, text: lines[i] });
    }
  }
  return result;
}

function extractRelativeMarkdownTargets(text) {
  const targets = [];
  const visibleLines = stripFencedBlocks(String(text).split(/\r?\n/));
  for (const { lineNo, text: rawLine } of visibleLines) {
    const line = rawLine.replace(/`[^`]*`/g, '');
    MARKDOWN_LINK_RE.lastIndex = 0;
    let match;
    while ((match = MARKDOWN_LINK_RE.exec(line)) !== null) {
      const firstToken = match[1].trim().split(/\s+/)[0].replace(/^<|>$/g, '');
      if (
        !firstToken ||
        firstToken.startsWith('#') ||
        firstToken.startsWith('//') ||
        /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(firstToken)
      ) {
        continue;
      }
      const withoutQuery = firstToken.split('#')[0].split('?')[0];
      if (!withoutQuery) {
        continue;
      }
      targets.push({ lineNo, raw: firstToken, relTarget: withoutQuery });
    }
  }
  return targets;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkPlanIndexes(rootDir) {
  const errors = [];
  const indexSpecs = [
    { dirRel: 'plans', indexRel: 'plans/README.md' },
    { dirRel: 'plans/archive', indexRel: 'plans/archive/README.md' },
  ];

  for (const { dirRel, indexRel } of indexSpecs) {
    const dirAbs = path.join(rootDir, dirRel);
    const indexAbs = path.join(rootDir, indexRel);
    const indexText = readIfExists(indexAbs);
    if (indexText === null) {
      errors.push(`Missing plan index: ${indexRel}`);
      continue;
    }

    const planFiles = existsSync(dirAbs)
      ? readdirSync(dirAbs, { withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
          .map((entry) => entry.name)
          .sort()
      : [];

    for (const fileName of planFiles) {
      if (!indexText.includes(fileName)) {
        errors.push(`${indexRel} is missing entry for ${dirRel}/${fileName}`);
      }
    }

    for (const { lineNo, relTarget } of extractRelativeMarkdownTargets(indexText)) {
      if (!relTarget.endsWith('.md')) {
        continue;
      }
      const resolved = path.resolve(path.dirname(indexAbs), relTarget);
      if (!existsSync(resolved)) {
        errors.push(`${indexRel}:${lineNo} links to missing plan file "${relTarget}"`);
      }
    }
  }

  return {
    id: 'plan-indexes',
    label: 'Plan Indexes',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? 'plans/README.md and plans/archive/README.md are in sync.' : `${errors.length} plan index issue(s).`,
    errors,
  };
}

function checkArchivedPlans(rootDir) {
  const errors = [];
  const archiveDir = path.join(rootDir, 'plans/archive');
  let count = 0;

  if (existsSync(archiveDir)) {
    const files = readdirSync(archiveDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md') && entry.name !== 'README.md')
      .map((entry) => entry.name)
      .sort();
    count = files.length;

    for (const fileName of files) {
      const relPath = `plans/archive/${fileName}`;
      const text = readFileSync(path.join(archiveDir, fileName), 'utf8');
      const visibleLines = stripFencedBlocks(text.split(/\r?\n/));

      let isComplete = false;
      for (const { lineNo, text: line } of visibleLines) {
        let stripped = line;
        let prev;
        do {
          prev = stripped;
          stripped = stripped.replace(HTML_COMMENT_RE, '');
        } while (stripped !== prev);
        const cleaned = stripped.trim();
        const statusMatch = STATUS_LINE_RE.exec(cleaned);
        if (statusMatch) {
          const statusValue = statusMatch[1].trim();
          if (/^(?:Not Started|In Progress)\b/i.test(statusValue)) {
            errors.push(`${relPath}:${lineNo} has non-terminal archived status "${statusValue}"`);
          }
          if (/^Complete\b/i.test(statusValue)) {
            isComplete = true;
          }
        }
      }

      if (isComplete) {
        for (const { lineNo, text: line } of visibleLines) {
          if (UNCHECKED_RE.test(line)) {
            errors.push(`${relPath}:${lineNo} has unchecked checkbox in Complete archived plan: ${line.trim()}`);
          }
        }
      }
    }
  }

  return {
    id: 'archived-plans',
    label: 'Archived Plans Hygiene',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? `Checked ${count} archived plan(s); all terminal and checked off.` : `${errors.length} archived plan issue(s).`,
    errors,
  };
}

function parseSimpleFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') {
    return { error: 'missing opening YAML frontmatter delimiter "---"' };
  }
  const endIdx = lines.slice(1).findIndex((line) => line.trim() === '---');
  if (endIdx === -1) {
    return { error: 'missing closing YAML frontmatter delimiter "---"' };
  }
  const fields = {};
  for (let i = 1; i <= endIdx; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      continue;
    }
    const match = YAML_KEY_RE.exec(line);
    if (!match) {
      return { error: `invalid frontmatter line ${i + 1}: ${line}` };
    }
    fields[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  return { fields };
}

function parseOpenAiYaml(text) {
  const lines = text.split(/\r?\n/);
  let inInterface = false;
  let displayName = '';
  let shortDescription = '';

  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) {
      continue;
    }
    if (/^interface:\s*$/.test(line.trim()) && !/^\s+/.test(line)) {
      inInterface = true;
      continue;
    }
    if (!/^\s+/.test(line)) {
      inInterface = false;
      continue;
    }
    if (inInterface) {
      const match = YAML_KEY_RE.exec(line.trim());
      if (!match) {
        continue;
      }
      const val = match[2].trim().replace(/^["']|["']$/g, '');
      if (match[1] === 'display_name') {
        displayName = val;
      } else if (match[1] === 'short_description') {
        shortDescription = val;
      }
    }
  }

  return { displayName, shortDescription };
}

function discoverRepoSkills(rootDir) {
  const skillNames = new Set();
  for (const relPath of listRepoFiles(rootDir)) {
    const match = /^\.agents\/skills\/([^/]+)\/SKILL\.md$/.exec(relPath);
    if (match) {
      skillNames.add(match[1]);
    }
  }
  return [...skillNames].sort();
}

function checkRepoSkills(rootDir) {
  const errors = [];

  const claudeText = readIfExists(path.join(rootDir, 'CLAUDE.md'));
  if (claudeText === null || !claudeText.includes('@AGENTS.md')) {
    errors.push('CLAUDE.md must exist and import @AGENTS.md');
  }

  const agentsText = readIfExists(path.join(rootDir, 'AGENTS.md')) ?? '';
  const readmeText = readIfExists(path.join(rootDir, 'README.md')) ?? '';
  const skills = discoverRepoSkills(rootDir);

  for (const skillName of skills) {
    const skillRel = `.agents/skills/${skillName}/SKILL.md`;
    const skillText = readIfExists(path.join(rootDir, skillRel));
    if (skillText === null) {
      errors.push(`Missing skill file: ${skillRel}`);
      continue;
    }

    const fm = parseSimpleFrontmatter(skillText);
    if (fm.error) {
      errors.push(`${skillRel}: ${fm.error}`);
    } else {
      const keys = Object.keys(fm.fields);
      for (const key of keys) {
        if (!ALLOWED_SKILL_FRONTMATTER_KEYS.has(key)) {
          errors.push(`${skillRel}: unexpected frontmatter key "${key}" (only name and description allowed)`);
        }
      }
      if (fm.fields.name !== skillName) {
        errors.push(`${skillRel}: frontmatter name "${fm.fields.name ?? ''}" must match directory "${skillName}"`);
      }
      if (!fm.fields.description) {
        errors.push(`${skillRel}: frontmatter description must be non-empty`);
      }
    }

    const openaiRel = `.agents/skills/${skillName}/agents/openai.yaml`;
    const openaiText = readIfExists(path.join(rootDir, openaiRel));
    if (openaiText === null) {
      errors.push(`Missing skill metadata: ${openaiRel}`);
    } else {
      const meta = parseOpenAiYaml(openaiText);
      if (!meta.displayName || !meta.shortDescription) {
        errors.push(`${openaiRel}: interface.display_name and interface.short_description must be non-empty`);
      }
    }

    if (!agentsText.includes(skillRel)) {
      errors.push(`AGENTS.md must link ${skillRel}`);
    }
    if (!readmeText.includes(skillRel)) {
      errors.push(`README.md must link ${skillRel}`);
    }
  }

  if (existsSync(path.join(rootDir, '.git'))) {
    try {
      const tracked = execFileSync('git', ['ls-files', '-z', '.claude/skills', '.cursor/skills'], {
        cwd: rootDir,
        encoding: 'utf8',
      });
      for (const relPath of tracked.split('\0').filter(Boolean)) {
        errors.push(`Linked skill directory file must not be git-tracked: ${relPath}`);
      }
    } catch (err) {
      errors.push(
        `Failed to inspect tracked files in .claude/skills and .cursor/skills via git ls-files: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return {
    id: 'repo-skills',
    label: 'Repo Skills & CLAUDE.md Import',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? `Verified CLAUDE.md, ${skills.length} repo skill(s), and 0 tracked symlink-dir files.` : `${errors.length} skill/import issue(s).`,
    errors,
  };
}

function checkDesignTokens(rootDir) {
  const errors = [];
  const designText = readIfExists(path.join(rootDir, 'DESIGN.md'));
  const cssText = readIfExists(path.join(rootDir, 'apps/web/src/styles/tokens.css'));

  if (designText === null) {
    errors.push('Missing DESIGN.md (required for token parity check).');
  }
  if (cssText === null) {
    errors.push('Missing apps/web/src/styles/tokens.css (required for token parity check).');
  }

  if (designText !== null && cssText !== null) {
    const designVars = new Set(designText.match(CSS_VAR_RE) ?? []);
    const cssVars = new Set(cssText.match(CSS_VAR_RE) ?? []);

    const missing = [...cssVars].filter((v) => !designVars.has(v)).sort();
    const extra = [...designVars].filter((v) => !cssVars.has(v)).sort();

    for (const token of missing) {
      errors.push(`DESIGN.md is missing CSS variable from tokens.css: ${token}`);
    }
    for (const token of extra) {
      errors.push(`DESIGN.md documents CSS variable not found in tokens.css: ${token}`);
    }
  }

  return {
    id: 'design-tokens',
    label: 'DESIGN.md Token Parity',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? 'DESIGN.md matches apps/web/src/styles/tokens.css.' : `${errors.length} token drift issue(s).`,
    errors,
  };
}

function checkDebugProbes(rootDir) {
  const hits = scanRepoForDebugProbes(rootDir);
  return {
    id: 'debug-probes',
    label: 'Debug Probe Scan',
    status: hits.length === 0 ? 'pass' : 'fail',
    summary: hits.length === 0 ? 'Zero leftover debug probes detected.' : `${hits.length} debug probe(s) detected.`,
    errors: hits,
  };
}

function checkMarkdownLinks(rootDir) {
  const errors = [];
  const resolvedRoot = path.resolve(rootDir);
  let realRoot = resolvedRoot;
  try {
    realRoot = realpathSync(resolvedRoot);
  } catch {
    // Keep lexical root if realpath cannot resolve rootDir.
  }
  const mdFiles = listRepoFiles(rootDir).filter((relPath) => relPath.endsWith('.md'));

  for (const relPath of mdFiles) {
    const absPath = path.join(rootDir, relPath);
    const fileResult = readRegularFileSafe(absPath, realRoot);
    if (fileResult.status === 'symlink') {
      errors.push(`${relPath}: symlink Markdown file rejected (refusing to follow symlinks)`);
      continue;
    }
    if (fileResult.status === 'outside') {
      errors.push(`${relPath}: Markdown file resolves outside repository root`);
      continue;
    }
    if (fileResult.status !== 'ok') {
      continue;
    }
    for (const { lineNo, raw, relTarget } of extractRelativeMarkdownTargets(fileResult.text)) {
      let decoded = relTarget;
      try {
        decoded = decodeURIComponent(relTarget);
      } catch {
        // Keep raw target if percent-encoding is malformed; lstatSync will fail if missing.
      }
      const resolved = path.resolve(path.dirname(absPath), decoded);
      if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
        errors.push(`${relPath}:${lineNo} relative link escapes repository root: "${raw}"`);
        continue;
      }
      let targetStats;
      try {
        targetStats = lstatSync(resolved);
      } catch {
        errors.push(`${relPath}:${lineNo} broken relative link: "${raw}"`);
        continue;
      }
      if (targetStats.isSymbolicLink()) {
        errors.push(`${relPath}:${lineNo} relative link targets a symlink: "${raw}"`);
        continue;
      }
      try {
        const realTarget = realpathSync(resolved);
        if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) {
          errors.push(`${relPath}:${lineNo} relative link resolves outside repository root: "${raw}"`);
        }
      } catch {
        errors.push(`${relPath}:${lineNo} broken relative link: "${raw}"`);
      }
    }
  }

  return {
    id: 'markdown-links',
    label: 'Relative Markdown Links',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? `Checked ${mdFiles.length} Markdown file(s); 0 broken relative links.` : `${errors.length} broken relative link(s).`,
    errors,
  };
}

function checkWorkflowExpressions(rootDir) {
  const errors = [];
  const wfDir = path.join(rootDir, '.github/workflows');
  let fileCount = 0;

  if (existsSync(wfDir)) {
    const files = readdirSync(wfDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.(?:yml|yaml)$/i.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    fileCount = files.length;

    for (const fileName of files) {
      const relPath = `.github/workflows/${fileName}`;
      const lines = readFileSync(path.join(wfDir, fileName), 'utf8').split(/\r?\n/);
      let inRunBlock = false;
      let runIndent = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];

        if (inRunBlock) {
          if (!line.trim()) {
            continue;
          }
          const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
          if (indent > runIndent) {
            if (line.includes('${{')) {
              errors.push(`${relPath}:${i + 1} interpolates \${{ }} directly in run: block (move to env:)`);
            }
            continue;
          }
          // Left the run block/continuation; fall through to inspect this line as YAML.
          inRunBlock = false;
        }

        const match = RUN_KEY_RE.exec(line);
        if (match) {
          const rest = match[3].trim();
          const keyIndent = match[1].length + (match[2] ? match[2].length : 0);
          if (BLOCK_SCALAR_RE.test(rest)) {
            inRunBlock = true;
            runIndent = keyIndent;
          } else {
            if (rest.includes('${{')) {
              errors.push(`${relPath}:${i + 1} interpolates \${{ }} directly in run: (move to env:)`);
            }
            // Also inspect indented continuation lines of plain/quoted multi-line run: scalars.
            inRunBlock = true;
            runIndent = keyIndent;
          }
        }
      }
    }
  }

  return {
    id: 'workflow-expressions',
    label: 'Workflow Expression Safety',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? `Checked ${fileCount} workflow file(s); 0 \${{ }} interpolations in run:.` : `${errors.length} unsafe run: interpolation(s).`,
    errors,
  };
}

function parseGlossaryAvoidTerms(glossaryText) {
  const terms = new Set();
  GLOSSARY_AVOID_RE.lastIndex = 0;
  let match;
  while ((match = GLOSSARY_AVOID_RE.exec(glossaryText)) !== null) {
    const rawList = match[1].split(',');
    for (const item of rawList) {
      const cleaned = item.trim().replace(/^`|`$/g, '').trim();
      if (cleaned) {
        terms.add(cleaned);
      }
    }
  }
  return [...terms].sort();
}

function checkHooksAndGlossary(rootDir) {
  const errors = [];
  const hooksRel = '.agents/hooks.json';
  const hooksAbs = path.join(rootDir, hooksRel);
  const expectedGuardAbs = path.resolve(rootDir, 'scripts/agent-guard.mjs');
  const hooksText = readIfExists(hooksAbs);

  if (hooksText === null) {
    errors.push(`Missing hook configuration: ${hooksRel}`);
  } else {
    try {
      const parsed = JSON.parse(hooksText);
      let foundGuard = false;
      let foundDisabledGuard = false;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [groupName, group] of Object.entries(parsed)) {
          if (!group || typeof group !== 'object' || !Array.isArray(group.PreToolUse)) {
            continue;
          }
          if (group.enabled === false) {
            errors.push(`${hooksRel}: hook group "${groupName}" has enabled: false`);
            foundDisabledGuard = true;
            continue;
          }
          for (const entry of group.PreToolUse) {
            if (!Array.isArray(entry?.hooks)) {
              continue;
            }
            for (const hook of entry.hooks) {
              if (hook?.type !== 'command' || typeof hook?.command !== 'string') {
                continue;
              }
              const cmdMatch = /^\s*node\s+(\S+)\s+--hook(?:\s|$)/.exec(hook.command);
              if (!cmdMatch) {
                continue;
              }
              foundGuard = true;
              const scriptToken = cmdMatch[1].replace(/^["']|["']$/g, '');
              const resolvedScript = path.resolve(path.dirname(hooksAbs), scriptToken);
              let scriptStats;
              try {
                scriptStats = lstatSync(resolvedScript);
              } catch {
                errors.push(
                  `${hooksRel}: hook command "${hook.command}" does not resolve relative to ${path.dirname(hooksRel)}/ (missing ${resolvedScript})`,
                );
                scriptStats = null;
              }
              if (scriptStats) {
                if (scriptStats.isSymbolicLink()) {
                  errors.push(
                    `${hooksRel}: hook command "${hook.command}" resolves to a symlink (${resolvedScript})`,
                  );
                } else if (existsSync(expectedGuardAbs)) {
                  const realScript = realpathSync(resolvedScript);
                  const realExpected = realpathSync(expectedGuardAbs);
                  if (realScript !== realExpected) {
                    errors.push(
                      `${hooksRel}: hook command "${hook.command}" resolves to "${realScript}" instead of "${realExpected}"`,
                    );
                  }
                }
              }

              const matcherTokens = new Set(
                String(entry.matcher ?? '')
                  .split('|')
                  .map((t) => t.trim())
                  .filter(Boolean),
              );
              const missingTools = [...EXPECTED_HOOK_TOOLS].filter((t) => !matcherTokens.has(t)).sort();
              const extraTools = [...matcherTokens].filter((t) => !EXPECTED_HOOK_TOOLS.has(t)).sort();
              if (missingTools.length > 0 || extraTools.length > 0) {
                errors.push(
                  `${hooksRel}: PreToolUse matcher parity mismatch (missing: [${missingTools.join(', ')}], extra: [${extraTools.join(', ')}])`,
                );
              }
            }
          }
        }
      }
      if (!foundGuard && !foundDisabledGuard) {
        errors.push(`${hooksRel} must register an enabled PreToolUse hook invoking "node ../scripts/agent-guard.mjs --hook"`);
      } else if (!foundGuard && foundDisabledGuard) {
        errors.push(`${hooksRel} has no enabled PreToolUse hook invoking "node ../scripts/agent-guard.mjs --hook"`);
      }
    } catch {
      errors.push(`${hooksRel} is not valid JSON`);
    }
  }

  if (!existsSync(expectedGuardAbs)) {
    errors.push('Missing guard script: scripts/agent-guard.mjs');
  }

  const glossaryText = readIfExists(path.join(rootDir, 'GLOSSARY.md'));
  if (glossaryText === null) {
    if (errors.length > 0) {
      return {
        id: 'hooks-and-glossary',
        label: 'Hooks & Glossary _Avoid_ Scan',
        status: 'fail',
        summary: `${errors.length} hook issue(s) (GLOSSARY.md absent; _Avoid_ scan skipped).`,
        errors,
      };
    }
    return {
      id: 'hooks-and-glossary',
      label: 'Hooks & Glossary _Avoid_ Scan',
      status: 'skip',
      summary: 'Hooks valid; GLOSSARY.md not yet present (_Avoid_ scan skipped).',
      errors: [],
    };
  }

  const avoidTerms = parseGlossaryAvoidTerms(glossaryText);
  if (avoidTerms.length > 0) {
    const targetFiles = listRepoFiles(rootDir).filter(
      (relPath) =>
        (relPath.startsWith('plans/') && !relPath.startsWith('plans/archive/') && relPath.endsWith('.md')) ||
        (relPath.startsWith('docs/') && relPath.endsWith('.md')),
    );

    for (const relPath of targetFiles) {
      const visibleLines = stripFencedBlocks(
        readFileSync(path.join(rootDir, relPath), 'utf8').split(/\r?\n/),
      );
      for (const term of avoidTerms) {
        const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i');
        for (const { lineNo, text } of visibleLines) {
          if (re.test(text)) {
            errors.push(`${relPath}:${lineNo} uses glossary _Avoid_ term "${term}"`);
          }
        }
      }
    }
  }

  return {
    id: 'hooks-and-glossary',
    label: 'Hooks & Glossary _Avoid_ Scan',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary: errors.length === 0 ? `Hooks valid; scanned ${avoidTerms.length} _Avoid_ term(s).` : `${errors.length} hook/glossary issue(s).`,
    errors,
  };
}

export function validateRepo(rootDir) {
  const checks = [
    checkPlanIndexes(rootDir),
    checkArchivedPlans(rootDir),
    checkRepoSkills(rootDir),
    checkDesignTokens(rootDir),
    checkDebugProbes(rootDir),
    checkMarkdownLinks(rootDir),
    checkWorkflowExpressions(rootDir),
    checkHooksAndGlossary(rootDir),
  ];
  return {
    ok: checks.every((check) => check.status !== 'fail'),
    checks,
  };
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
  const result = validateRepo(rootDir);

  for (const check of result.checks) {
    const tag = check.status === 'pass' ? '[PASS]' : check.status === 'skip' ? '[SKIP]' : '[FAIL]';
    process.stdout.write(`${tag} ${check.label}: ${check.summary}\n`);
    for (const err of check.errors) {
      process.stdout.write(`  - ${err}\n`);
    }
  }

  return result.ok ? 0 : 1;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  process.exitCode = main();
}
