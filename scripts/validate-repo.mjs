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

function stripInlineYamlComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\' && quote === '"') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && line[i + 1] === "'") {
          i += 1;
          continue;
        }
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
      return line.slice(0, i);
    }
  }
  return line;
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseYamlFlowSequence(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    return null;
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) {
    return [];
  }
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && quote === '"' && i + 1 < inner.length) {
        current += inner[i + 1];
        i += 1;
      } else if (ch === quote) {
        if (quote === "'" && inner[i + 1] === "'") {
          current += inner[i + 1];
          i += 1;
        } else {
          quote = null;
        }
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(unquoteYamlScalar(current));
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    items.push(unquoteYamlScalar(current));
  }
  return items;
}

function parseYamlMappingLine(content) {
  let key;
  let rest;
  if (content.startsWith('"')) {
    let i = 1;
    while (i < content.length) {
      if (content[i] === '\\') {
        i += 2;
        continue;
      }
      if (content[i] === '"') {
        break;
      }
      i += 1;
    }
    if (i >= content.length || content[i] !== '"') {
      return null;
    }
    const afterQuote = content.slice(i + 1);
    const colonMatch = /^\s*:\s*(.*)$/.exec(afterQuote);
    if (!colonMatch) {
      return null;
    }
    key = unquoteYamlScalar(content.slice(0, i + 1));
    rest = colonMatch[1];
  } else if (content.startsWith("'")) {
    let i = 1;
    while (i < content.length) {
      if (content[i] === "'") {
        if (content[i + 1] === "'") {
          i += 2;
          continue;
        }
        break;
      }
      i += 1;
    }
    if (i >= content.length || content[i] !== "'") {
      return null;
    }
    const afterQuote = content.slice(i + 1);
    const colonMatch = /^\s*:\s*(.*)$/.exec(afterQuote);
    if (!colonMatch) {
      return null;
    }
    key = unquoteYamlScalar(content.slice(0, i + 1));
    rest = colonMatch[1];
  } else {
    const match = /^([A-Za-z0-9_.*@/-]+)\s*:\s*(.*)$/.exec(content);
    if (!match) {
      return null;
    }
    key = match[1];
    rest = match[2];
  }
  return { key, rest };
}

function parsePositiveInt(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  return value;
}

function parseDependabotYaml(text) {
  const rawLines = String(text).split(/\r?\n/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const stripped = stripInlineYamlComment(rawLines[i]).replace(/\s+$/, '');
    if (!stripped.trim()) {
      continue;
    }
    const indent = stripped.match(/^(\s*)/)?.[1].length ?? 0;
    lines.push({ lineNo: i + 1, indent, content: stripped.trim() });
  }

  let version = null;
  const updates = [];
  const parseErrors = [];
  let inUpdates = false;
  let updatesIndent = -1;
  let currentEntry = null;
  let entryFieldIndent = -1;
  let activeSection = null;
  let sectionIndent = -1;
  let currentGroup = null;
  let groupIndent = -1;
  let groupFieldIndent = -1;
  let activeGroupListKey = null;
  let activeGroupListIndent = -1;

  const ensureGroup = (name) => {
    const group = {
      name,
      hasDependencyType: false,
      dependencyType: null,
      appliesTo: undefined,
      patterns: undefined,
      excludePatterns: undefined,
      updateTypes: undefined,
    };
    currentEntry.groups[name] = group;
    return group;
  };

  for (const { lineNo, indent, content } of lines) {
    if (indent === 0) {
      activeSection = null;
      currentGroup = null;
      activeGroupListKey = null;
      const topMatch = YAML_KEY_RE.exec(content);
      if (!topMatch) {
        inUpdates = false;
        continue;
      }
      const key = topMatch[1];
      const val = unquoteYamlScalar(topMatch[2]);
      if (key === 'version') {
        version = val;
        inUpdates = false;
      } else if (key === 'updates') {
        inUpdates = true;
        updatesIndent = 0;
      } else {
        inUpdates = false;
      }
      continue;
    }

    if (!inUpdates) {
      continue;
    }

    if (content.startsWith('-') && (content === '-' || /^-\s+/.test(content))) {
      // List item directly under updates: starts a new ecosystem entry.
      if (!currentEntry || indent <= entryFieldIndent) {
        if (indent > updatesIndent) {
          currentEntry = { ecosystem: null, directory: null, cooldown: null, groups: {} };
          updates.push(currentEntry);
          activeSection = null;
          currentGroup = null;
          activeGroupListKey = null;
          const rest = content.slice(1).trim();
          entryFieldIndent = rest ? indent + content.indexOf(rest) : indent + 2;
          if (rest) {
            const firstMatch = YAML_KEY_RE.exec(rest);
            if (firstMatch) {
              const fKey = firstMatch[1];
              const fVal = unquoteYamlScalar(firstMatch[2]);
              if (fKey === 'package-ecosystem') {
                currentEntry.ecosystem = fVal;
              } else if (fKey === 'directory') {
                currentEntry.directory = fVal;
              }
            }
          }
          continue;
        }
      }

      // Block sequence item for patterns, exclude-patterns, or update-types inside a group.
      if (activeSection === 'groups' && currentGroup && activeGroupListKey && indent >= groupFieldIndent) {
        const itemRaw = content.slice(1).trim();
        const itemVal = unquoteYamlScalar(itemRaw);
        if (!Array.isArray(currentGroup[activeGroupListKey])) {
          currentGroup[activeGroupListKey] = [];
        }
        if (itemVal) {
          currentGroup[activeGroupListKey].push(itemVal);
        }
        continue;
      }
    }

    if (!currentEntry) {
      continue;
    }

    if (activeSection && indent <= sectionIndent) {
      activeSection = null;
      currentGroup = null;
      activeGroupListKey = null;
    }

    if (activeSection === 'cooldown' && indent > sectionIndent) {
      const match = YAML_KEY_RE.exec(content);
      if (match) {
        // Keep raw trimmed scalar so quoted numbers like "7" fail integer validation.
        currentEntry.cooldown[match[1]] = match[2].trim();
      } else {
        parseErrors.push(`line ${lineNo}: unparseable cooldown entry "${content}"`);
      }
      continue;
    }

    if (activeSection === 'groups' && indent > sectionIndent) {
      if (activeGroupListKey && indent <= activeGroupListIndent) {
        activeGroupListKey = null;
      }
      if (currentGroup && indent <= groupIndent) {
        currentGroup = null;
        groupFieldIndent = -1;
        activeGroupListKey = null;
      }
      const match = parseYamlMappingLine(content);
      if (!match) {
        parseErrors.push(`line ${lineNo}: unparseable groups entry "${content}"`);
        continue;
      }
      const key = match.key;
      const rawVal = match.rest.trim();
      if (!currentGroup) {
        if (!key) {
          parseErrors.push(`line ${lineNo}: empty group name in groups:`);
          continue;
        }
        if (rawVal) {
          parseErrors.push(
            `line ${lineNo}: inline group value for "${key}" is unsupported; use block mapping fields`,
          );
          continue;
        }
        groupIndent = indent;
        groupFieldIndent = -1;
        currentGroup = ensureGroup(key);
        continue;
      }
      if (groupFieldIndent === -1) {
        groupFieldIndent = indent;
      }
      if (key === 'dependency-type') {
        currentGroup.hasDependencyType = true;
        currentGroup.dependencyType = unquoteYamlScalar(rawVal);
        activeGroupListKey = null;
      } else if (key === 'applies-to') {
        currentGroup.appliesTo = unquoteYamlScalar(rawVal);
        activeGroupListKey = null;
      } else if (key === 'patterns' || key === 'exclude-patterns' || key === 'update-types') {
        const targetKey =
          key === 'patterns'
            ? 'patterns'
            : key === 'exclude-patterns'
              ? 'excludePatterns'
              : 'updateTypes';
        if (!rawVal) {
          currentGroup[targetKey] = [];
          activeGroupListKey = targetKey;
          activeGroupListIndent = indent;
        } else {
          const flow = parseYamlFlowSequence(rawVal);
          currentGroup[targetKey] = flow ?? [unquoteYamlScalar(rawVal)];
          activeGroupListKey = null;
        }
      } else {
        activeGroupListKey = null;
      }
      continue;
    }

    const match = YAML_KEY_RE.exec(content);
    if (!match) {
      continue;
    }
    const key = match[1];
    const rawVal = match[2].trim();
    if (key === 'package-ecosystem') {
      currentEntry.ecosystem = unquoteYamlScalar(rawVal);
    } else if (key === 'directory') {
      currentEntry.directory = unquoteYamlScalar(rawVal);
    } else if (key === 'cooldown') {
      if (rawVal) {
        parseErrors.push(
          `line ${lineNo}: inline cooldown value is unsupported; use block mapping fields`,
        );
        activeSection = null;
      } else {
        currentEntry.cooldown = {};
        activeSection = 'cooldown';
        sectionIndent = indent;
      }
    } else if (key === 'groups') {
      if (rawVal) {
        parseErrors.push(
          `line ${lineNo}: inline groups value is unsupported; use block mapping fields`,
        );
        activeSection = null;
      } else {
        activeSection = 'groups';
        sectionIndent = indent;
        currentGroup = null;
        activeGroupListKey = null;
      }
    }
  }

  return { version, updates, parseErrors };
}

function groupCoversAllPatterns(group) {
  const includesAll = group.patterns === undefined || group.patterns.includes('*');
  const hasExclusions = Array.isArray(group.excludePatterns) && group.excludePatterns.length > 0;
  return includesAll && !hasExclusions;
}

function groupCoversMajorVersionUpdates(group) {
  const appliesToVersionUpdates =
    group.appliesTo === undefined || group.appliesTo === 'version-updates';
  const coversMajor = group.updateTypes === undefined || group.updateTypes.includes('major');
  return appliesToVersionUpdates && coversMajor;
}

export function checkDependabotConfig(rootDir) {
  const errors = [];
  const relPath = '.github/dependabot.yml';
  const text = readIfExists(path.join(rootDir, relPath));

  if (text === null) {
    return {
      id: 'dependabot-config',
      label: 'Dependabot Config Policy',
      status: 'fail',
      summary: `Missing ${relPath}.`,
      errors: [`Missing ${relPath}`],
    };
  }

  const parsed = parseDependabotYaml(text);
  for (const parseError of parsed.parseErrors) {
    errors.push(`${relPath}: ${parseError}`);
  }
  if (parsed.version !== '2') {
    errors.push(`${relPath}: must declare version: 2 (found ${parsed.version ?? 'none'})`);
  }

  if (parsed.updates.length === 0) {
    errors.push(`${relPath}: must declare at least one entry under updates:`);
  }

  const semverKeys = ['semver-major-days', 'semver-minor-days', 'semver-patch-days'];
  let npmEntryCount = 0;

  for (let i = 0; i < parsed.updates.length; i += 1) {
    const entry = parsed.updates[i];
    const label = entry.ecosystem || `updates[${i}]`;

    if (!entry.cooldown) {
      errors.push(`${relPath}: ecosystem "${label}" must declare a cooldown: block with positive default-days`);
    } else {
      const defaultDays = parsePositiveInt(entry.cooldown['default-days']);
      if (defaultDays === null) {
        errors.push(
          `${relPath}: ecosystem "${label}" cooldown.default-days must be a positive integer (>= 1), found "${entry.cooldown['default-days'] ?? 'missing'}"`,
        );
      }
      for (const sKey of semverKeys) {
        if (Object.prototype.hasOwnProperty.call(entry.cooldown, sKey)) {
          const val = parsePositiveInt(entry.cooldown[sKey]);
          if (val === null) {
            errors.push(
              `${relPath}: ecosystem "${label}" cooldown.${sKey} must be a positive integer (>= 1), found "${entry.cooldown[sKey]}"`,
            );
          }
        }
      }
    }

    if (entry.ecosystem === 'npm') {
      npmEntryCount += 1;
      const groups = Object.values(entry.groups);
      if (groups.length === 0) {
        errors.push(`${relPath}: ecosystem "npm" must declare groups: covering major updates`);
        continue;
      }

      const hasCatchAllMajor = groups.some(
        (g) =>
          !g.hasDependencyType &&
          Array.isArray(g.patterns) &&
          g.patterns.includes('*') &&
          !(Array.isArray(g.excludePatterns) && g.excludePatterns.length > 0) &&
          groupCoversMajorVersionUpdates(g),
      );
      const hasProdMajor = groups.some(
        (g) =>
          g.dependencyType === 'production' &&
          groupCoversAllPatterns(g) &&
          groupCoversMajorVersionUpdates(g),
      );
      const hasDevMajor = groups.some(
        (g) =>
          g.dependencyType === 'development' &&
          groupCoversAllPatterns(g) &&
          groupCoversMajorVersionUpdates(g),
      );

      if (!hasCatchAllMajor && !(hasProdMajor && hasDevMajor)) {
        errors.push(
          `${relPath}: ecosystem "npm" groups must cover "major" version updates for all dependencies (unrestricted or both production and development, with no exclude-patterns and applies-to unset or "version-updates")`,
        );
      }
    }
  }

  if (npmEntryCount === 0) {
    errors.push(`${relPath}: must include a package-ecosystem: "npm" entry`);
  }

  return {
    id: 'dependabot-config',
    label: 'Dependabot Config Policy',
    status: errors.length === 0 ? 'pass' : 'fail',
    summary:
      errors.length === 0
        ? `Verified ${parsed.updates.length} Dependabot ecosystem(s) have cooldown windows and npm major grouping.`
        : `${errors.length} Dependabot policy issue(s).`,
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
    checkDependabotConfig(rootDir),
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

function parseOnlyArg(args) {
  const idx = args.indexOf('--only');
  if (idx === -1) {
    return { present: false, value: null, error: null };
  }
  if (idx + 1 >= args.length || args[idx + 1].startsWith('--')) {
    return { present: true, value: null, error: 'Missing check ID after --only' };
  }
  return { present: true, value: args[idx + 1], error: null };
}

export function main(argv = process.argv.slice(2)) {
  const defaultRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const rootDir = parseRootArg(argv, defaultRoot);
  const only = parseOnlyArg(argv);
  if (only.error) {
    process.stderr.write(`[FAIL] ${only.error}\n`);
    return 1;
  }

  const result = validateRepo(rootDir);
  let selectedChecks = result.checks;

  if (only.present) {
    const match = result.checks.find((check) => check.id === only.value);
    if (!match) {
      const validIds = result.checks.map((c) => c.id).join(', ');
      process.stderr.write(`[FAIL] Unknown check ID "${only.value}". Valid IDs: ${validIds}\n`);
      return 1;
    }
    selectedChecks = [match];
  }

  for (const check of selectedChecks) {
    const tag = check.status === 'pass' ? '[PASS]' : check.status === 'skip' ? '[SKIP]' : '[FAIL]';
    process.stdout.write(`${tag} ${check.label}: ${check.summary}\n`);
    for (const err of check.errors) {
      process.stdout.write(`  - ${err}\n`);
    }
  }

  return selectedChecks.every((check) => check.status !== 'fail') ? 0 : 1;
}

const isMainModule =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  process.exitCode = main();
}
