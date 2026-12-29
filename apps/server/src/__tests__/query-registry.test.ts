import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIME_RANGES } from '@wb2/core/domain';
import type {
  AskWb2StreamEvent,
  QueryEnvelope,
  RecentTrainingQueryData,
} from '@wb2/core/types';
import { afterEach, describe, expect, it } from 'vitest';
import { runCli } from '../cli.js';
import {
  ConversationValidationError,
  validateProvenanceMetadata,
} from '../conversations/store.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { activities, syncState, workouts } from '../db/schema.js';
import { prepareAskWb2Turn, runPreparedAskWb2Turn } from '../llm/orchestrator.js';
import { buildStructuredSnapshot } from '../llm/snapshot.js';
import { ASK_WB2_LLM_TOOLS, executeReadOnlyQueryTool } from '../llm/tools.js';
import { LlmProviderError, type LlmProvider } from '../llm/types.js';
import {
  createQueryExecutionContext,
  QUERY_CATALOG,
  QUERY_NAMES,
  QUERY_REGISTRY,
  runNamedQuery,
} from '../query/index.js';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const LATER_NOW = new Date('2026-12-23T12:00:00.000Z');
const NOW_ISO = NOW.toISOString();
const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function recordSqlStatements(handle: Wb2DbHandle): string[] {
  const recorded: string[] = [];
  const origPrepare = handle.sqlite.prepare.bind(handle.sqlite);
  handle.sqlite.prepare = ((source: string) => {
    recorded.push(source);
    return origPrepare(source);
  }) as typeof handle.sqlite.prepare;
  return recorded;
}

function countTableSelects(sqlLog: readonly string[], table: string): number {
  const pattern = new RegExp(`\\bselect\\b[\\s\\S]*\\bfrom\\s+["\`]?${table}["\`]?\\b`, 'i');
  return sqlLog.filter((stmt) => pattern.test(stmt)).length;
}

function isExistenceProbeSql(stmt: string): boolean {
  return /^select\s+["`](?:id|date)["`]\s+from\s+[\s\S]*\blimit\s+\?$/i.test(stmt.trim());
}

describe('unified eight-query registry, validation, and shared freshness context (#102)', () => {
  const handles: Wb2DbHandle[] = [];
  const tempDirs: string[] = [];

  function openMemDb(): Wb2DbHandle {
    const h = createDb(':memory:');
    handles.push(h);
    return h;
  }

  afterEach(() => {
    while (handles.length > 0) {
      handles.pop()?.close();
    }
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('collapses the query double barrel, removes casts and copied lists, and derives LLM tools', () => {
    expect(fs.existsSync(path.join(SRC_ROOT, 'query/queries.ts'))).toBe(false);

    const queryIndexSrc = fs.readFileSync(path.join(SRC_ROOT, 'query/index.ts'), 'utf8');
    expect(queryIndexSrc).not.toContain('params as ');

    const storeSrc = fs.readFileSync(path.join(SRC_ROOT, 'conversations/store.ts'), 'utf8');
    expect(storeSrc).not.toContain('VALID_QUERY_NAMES');
    expect(storeSrc).not.toContain('VALID_TIME_RANGES');

    const toolsSrc = fs.readFileSync(path.join(SRC_ROOT, 'llm/tools.ts'), 'utf8');
    expect(toolsSrc).toContain('buildQueryToolDefinitions');
  });

  it('derives QUERY_CATALOG, QUERY_NAMES, ASK_WB2_LLM_TOOLS, wb2 --list, and provenance validation from one registry', async () => {
    expect(QUERY_NAMES).toEqual([
      'recent-training',
      'muscle-balance',
      'exercise-progress',
      'recovery',
      'activity-balance',
      'body-trends',
      'rollup',
      'status',
    ]);
    expect(QUERY_NAMES).toEqual(Object.keys(QUERY_REGISTRY));
    expect(QUERY_CATALOG.map((q) => q.name)).toEqual(QUERY_NAMES);
    expect(ASK_WB2_LLM_TOOLS.map((t) => t.name)).toEqual(QUERY_NAMES);
    expect(ASK_WB2_LLM_TOOLS.map((t) => t.description)).toEqual(
      QUERY_CATALOG.map((q) => q.description),
    );

    const exerciseTool = ASK_WB2_LLM_TOOLS.find((t) => t.name === 'exercise-progress');
    expect(exerciseTool?.parameters.required).toEqual(['exercise']);

    const statusTool = ASK_WB2_LLM_TOOLS.find((t) => t.name === 'status');
    expect(statusTool?.parameters.properties).toEqual({});
    expect(statusTool?.parameters.required).toBeUndefined();

    const muscleTool = ASK_WB2_LLM_TOOLS.find((t) => t.name === 'muscle-balance');
    expect(Object.keys(muscleTool?.parameters.properties ?? {}).sort()).toEqual([
      'range',
      'windowKey',
    ]);

    for (const tool of ASK_WB2_LLM_TOOLS) {
      expect(tool.parameters.properties).not.toHaveProperty('units');
      const limitProp = tool.parameters.properties.limit as { description?: string } | undefined;
      if (limitProp) {
        expect(limitProp.description).toContain('1-500');
      }
    }

    const dbHandle = openMemDb();
    const listRes = await runCli(['query', '--list'], { dbHandle });
    expect(listRes.exitCode).toBe(0);
    const parsedList = JSON.parse(listRes.stdout) as { queries: typeof QUERY_CATALOG };
    expect(parsedList.queries).toEqual(QUERY_CATALOG);

    const validMeta = validateProvenanceMetadata({
      queries: [...QUERY_NAMES],
      windowRange: TIME_RANGES[0],
    });
    expect(validMeta?.queries).toEqual(QUERY_NAMES);
    expect(validMeta?.windowRange).toBe(TIME_RANGES[0]);

    expect(() => validateProvenanceMetadata({ queries: ['not-a-query'] })).toThrow(
      ConversationValidationError,
    );
    expect(() => validateProvenanceMetadata({ windowRange: '365D' })).toThrow(
      ConversationValidationError,
    );
  });

  it('enforces strict CLI validation (pre-DB) and rejects unknown or unsupported flags', async () => {
    const dbHandle = openMemDb();
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-cli-strict-'));
    tempDirs.push(tempDir);
    const uncreatedDbPath = path.join(tempDir, 'must-not-exist.sqlite');

    const badCases: Array<{ args: string[]; expected: RegExp }> = [
      { args: ['query', 'recent-training', '--limit', '0'], expected: /--limit.*1.*500|positive integer/i },
      { args: ['query', 'recent-training', '--limit', '-5'], expected: /--limit/i },
      { args: ['query', 'recent-training', '--limit', '501'], expected: /--limit.*1.*500/i },
      { args: ['query', 'recent-training', '--limit', 'abc'], expected: /--limit/i },
      { args: ['query', 'recent-training', '--limit', '10.5'], expected: /--limit/i },
      { args: ['query', 'status', '--period', 'monthly'], expected: /--period/i },
      { args: ['query', 'muscle-balance', '--limit', '10'], expected: /--limit/i },
      { args: ['query', 'recent-training', '--baseline-days', '30'], expected: /--baseline-days/i },
      { args: ['query', 'recent-training', '--bogus'], expected: /--bogus/i },
      { args: ['query', 'recent-training', '--bogus=1'], expected: /--bogus/i },
      { args: ['query', 'exercise-progress', '--exercise', 'a'.repeat(121)], expected: /--exercise.*120/i },
      { args: ['query', 'recent-training', '--from='], expected: /--from/i },
    ];

    for (const tc of badCases) {
      const res = await runCli([...tc.args, '--db', uncreatedDbPath], { now: () => NOW });
      expect(res.exitCode, `expected exit 1 for ${tc.args.join(' ')}`).toBe(1);
      expect(res.stderr, `expected matching stderr for ${tc.args.join(' ')}`).toMatch(tc.expected);
      expect(fs.existsSync(uncreatedDbPath)).toBe(false);
    }

    const okMax = await runCli(['query', 'recent-training', '--limit', '500'], {
      dbHandle,
      now: () => NOW,
    });
    expect(okMax.exitCode).toBe(0);
    const parsed = JSON.parse(okMax.stdout) as QueryEnvelope<RecentTrainingQueryData>;
    expect(parsed.params.limit).toBe(500);
  });

  it('applies lenient LLM clamping while keeping malformed/rollover/inverted date bounds fail-closed', () => {
    const { db } = openMemDb();

    const recentRes = executeReadOnlyQueryTool(
      db,
      'recent-training',
      {
        range: 'INVALID',
        limit: 999,
        includeDuplicates: 'yes',
        from: '   ',
        to: 123,
      },
      { range: '30D', units: 'metric', now: NOW },
    );
    expect(recentRes.ok).toBe(true);
    const recentEnvelope = JSON.parse(recentRes.serializedContent) as QueryEnvelope<RecentTrainingQueryData>;
    expect(recentEnvelope.params.range).toBe('30D');
    expect(recentEnvelope.params.limit).toBe(500);
    expect(recentEnvelope.params.includeDuplicates).toBe(false);

    const lowLimit = executeReadOnlyQueryTool(
      db,
      'recent-training',
      { limit: 0 },
      { range: '7D', units: 'metric', now: NOW },
    );
    expect(lowLimit.ok).toBe(true);
    expect((JSON.parse(lowLimit.serializedContent) as QueryEnvelope<RecentTrainingQueryData>).params.limit).toBe(1);

    const recoveryRes = executeReadOnlyQueryTool(
      db,
      'recovery',
      { baselineDays: 2 },
      { range: '7D', units: 'metric', now: NOW },
    );
    expect(recoveryRes.ok).toBe(true);
    expect((JSON.parse(recoveryRes.serializedContent) as QueryEnvelope<unknown>).params.baselineDays).toBe(7);

    const recoveryHigh = executeReadOnlyQueryTool(
      db,
      'recovery',
      { baselineDays: 999 },
      { range: '7D', units: 'metric', now: NOW },
    );
    expect(recoveryHigh.ok).toBe(true);
    expect((JSON.parse(recoveryHigh.serializedContent) as QueryEnvelope<unknown>).params.baselineDays).toBe(365);

    const statusExtra = executeReadOnlyQueryTool(
      db,
      'status',
      { range: '7D', period: 'monthly' },
      { range: '30D', units: 'imperial', now: NOW },
    );
    expect(statusExtra.ok).toBe(true);

    const muscleExtra = executeReadOnlyQueryTool(
      db,
      'muscle-balance',
      { windowKey: 'bad', limit: 5 },
      { range: '30D', units: 'imperial', now: NOW },
    );
    expect(muscleExtra.ok).toBe(true);

    const muscleRange = executeReadOnlyQueryTool(
      db,
      'muscle-balance',
      { range: '90D' },
      { range: '30D', units: 'imperial', now: NOW },
    );
    expect(muscleRange.ok).toBe(true);
    expect(muscleRange.windowRange).toBe('90D');
    expect(muscleRange.summary).toContain('90D');

    const longExercise = executeReadOnlyQueryTool(
      db,
      'exercise-progress',
      { exercise: `  ${'x'.repeat(150)}  ` },
      { range: '30D', units: 'metric', now: NOW },
    );
    expect(longExercise.ok).toBe(true);
    const exEnv = JSON.parse(longExercise.serializedContent) as QueryEnvelope<unknown>;
    expect(String(exEnv.params.exercise)).toHaveLength(120);

    for (const badDates of [
      { from: 'not-a-date' },
      { to: '2026-02-30' },
      { from: '2026-12-20', to: '2026-12-10' },
      { from: '2026-12-25' },
    ]) {
      const res = executeReadOnlyQueryTool(db, 'recent-training', badDates, {
        range: '7D',
        units: 'metric',
        now: NOW,
      });
      expect(res.ok, `expected fail-closed for ${JSON.stringify(badDates)}`).toBe(false);
    }
  });

  it('reuses a single QueryExecutionContext across snapshot fallback, multi-query loops, status counts, and now overrides', async () => {
    const handle = openMemDb();
    const { db } = handle;

    db.insert(syncState)
      .values([
        {
          source: 'fitbod',
          status: 'connected',
          lastSyncedAt: '2026-12-21T11:45:00.000Z',
          updatedAt: NOW_ISO,
        },
      ])
      .run();
    db.insert(workouts)
      .values({
        id: 'w-ctx-1',
        externalId: 'w-ctx-1',
        startedAt: '2026-12-20T10:00:00.000Z',
        endedAt: '2026-12-20T11:00:00.000Z',
        durationSec: 3600,
        totalVolumeKg: 2500,
        muscleGroupsJson: '["Chest"]',
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    const snapshotSql = recordSqlStatements(handle);
    const snapshot = buildStructuredSnapshot(db, { range: '7D', units: 'metric', now: NOW });
    expect(snapshot.queries).toHaveLength(5);
    expect(
      snapshotSql.filter((s) => /count\s*\(/i.test(s) && !/\bwhere\b/i.test(s)),
    ).toEqual([]);
    expect(countTableSelects(snapshotSql, 'app_settings')).toBe(1);
    expect(countTableSelects(snapshotSql, 'sync_state')).toBe(1);
    expect(countTableSelects(snapshotSql, 'oauth_tokens')).toBe(1);
    expect(snapshotSql.filter(isExistenceProbeSql).length).toBeLessThanOrEqual(8);
    expect(snapshot.freshness.partialSource).toBe(true);
    expect(snapshot.freshness.warnings.some((w) => /google health/i.test(w))).toBe(true);

    const ctx = createQueryExecutionContext(db, { now: NOW });

    const sharedSql = recordSqlStatements(handle);
    for (const name of [
      'recent-training',
      'muscle-balance',
      'recovery',
      'activity-balance',
      'body-trends',
    ] as const) {
      runNamedQuery(db, name, { range: '7D', now: NOW }, { context: ctx });
    }
    expect(countTableSelects(sharedSql, 'app_settings')).toBe(0);
    expect(countTableSelects(sharedSql, 'sync_state')).toBe(0);
    expect(countTableSelects(sharedSql, 'oauth_tokens')).toBe(0);
    expect(sharedSql.filter(isExistenceProbeSql)).toEqual([]);

    db.insert(activities)
      .values({
        id: 'a-ctx-1',
        externalId: 'a-ctx-1',
        source: 'google-health',
        name: 'Run',
        startedAt: '2026-12-20T12:00:00.000Z',
        endedAt: '2026-12-20T12:30:00.000Z',
        durationSec: 1800,
        distanceM: 5000,
        caloriesKcal: 350,
        isDuplicate: false,
        rawJson: '{}',
        createdAt: NOW_ISO,
        updatedAt: NOW_ISO,
      })
      .run();

    const statusSql = recordSqlStatements(handle);
    const statusEnv = runNamedQuery(db, 'status', { now: NOW }, { context: ctx });
    expect(statusEnv.data.tableCounts.workouts).toBe(1);
    expect(statusEnv.data.tableCounts.activities).toBe(1);
    expect(countTableSelects(statusSql, 'app_settings')).toBe(0);
    expect(countTableSelects(statusSql, 'sync_state')).toBe(0);
    expect(countTableSelects(statusSql, 'oauth_tokens')).toBe(0);

    const overrideSql = recordSqlStatements(handle);
    const laterEnv = runNamedQuery(
      db,
      'recent-training',
      { range: '7D', now: LATER_NOW },
      { context: ctx },
    );
    expect(laterEnv.freshness.queriedAt).toBe(LATER_NOW.toISOString());
    expect(laterEnv.freshness.sources.fitbod.isStale).toBe(true);
    expect(countTableSelects(overrideSql, 'sync_state')).toBe(1);

    const turnHandle = openMemDb();
    const fallbackProvider: LlmProvider = {
      id: 'ollama',
      model: 'llama3:8b',
      async *streamChat(request) {
        if (request.tools && request.tools.length > 0) {
          throw new LlmProviderError({
            code: 'tools_unsupported',
            provider: 'ollama',
            status: 400,
            message: 'does not support tools',
            userMessage: 'does not support tools',
          });
        }
        yield { type: 'text', text: 'Snapshot reply.' };
        yield { type: 'done', finishReason: 'stop' };
      },
      async testConnection() {
        return { ok: true, provider: 'ollama', model: 'llama3:8b', latencyMs: 1, message: 'OK' };
      },
    };
    const turnSql = recordSqlStatements(turnHandle);
    const prepared = prepareAskWb2Turn(
      turnHandle.db,
      { prompt: 'Weekly recap', range: '7D' },
      {
        env: { WB2_LLM_PROVIDER: 'ollama', OLLAMA_MODEL: 'llama3:8b' },
        llmProviderFactory: () => fallbackProvider,
        now: () => NOW,
      },
    );
    const events: AskWb2StreamEvent[] = [];
    await runPreparedAskWb2Turn(
      turnHandle.db,
      prepared,
      (ev) => {
        events.push(ev);
      },
      { now: () => NOW },
    );
    expect(events.some((e) => e.type === 'fallback')).toBe(true);
    expect(countTableSelects(turnSql, 'app_settings')).toBe(1);
    expect(countTableSelects(turnSql, 'sync_state')).toBe(1);
    expect(countTableSelects(turnSql, 'oauth_tokens')).toBe(1);
  });
});
