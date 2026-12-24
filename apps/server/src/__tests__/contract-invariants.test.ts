import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { upsertOAuthToken } from '../db/oauth.js';
import { createFitbodMcpClient, type FitbodMcpClient } from '../fitbod/client.js';
import { FITBOD_READ_ONLY_TOOLS, loadFitbodOAuthConfig } from '../fitbod/config.js';
import {
  parseFitbodMuscleBalance,
  parseFitbodPersonalRecords,
  parseFitbodStrengthScore,
  parseFitbodWorkoutDetails,
  parseFitbodWorkoutList,
} from '../fitbod/parsers.js';
import { syncFitbod } from '../fitbod/sync.js';
import { GoogleHealthClient, type ReconcileDataType } from '../google/client.js';
import { GOOGLE_HEALTH_SCOPES } from '../google/config.js';
import { classifyGoogleHttpError } from '../google/errors.js';
import { buildGoogleAuthUrl } from '../google/oauth.js';
import {
  parseBodyMeasurementDataPoint,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
} from '../google/parsers.js';
import {
  buildReconcileFilter,
  DAILY_ROLLUP_TYPES,
  RECONCILE_TYPES,
  syncGoogleHealth,
} from '../google/sync.js';
import { PendingOAuthStateStore } from '../shared/oauth-common.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '../../../..');

const FIXED_NOW_ISO = '2026-12-20T12:00:00.000Z';
const FIXED_NOW_MS = Date.parse(FIXED_NOW_ISO);
const ALL_SOURCES_FAMILY = 'users/me/dataSourceFamilies/all-sources';

const EXPECTED_FITBOD_TOOLS = [
  'get_workout_history',
  'get_workout_details',
  'get_personal_records',
  'get_muscle_group_balance',
  'get_muscle_strength_scores',
] as const;

const FORBIDDEN_LEGACY_FITBOD_TOOLS = new Set([
  'get_workouts',
  'get_strength_score',
]);

const RECONCILE_FILTER_PATTERNS: Record<ReconcileDataType, RegExp> = {
  sleep: /^sleep\.interval\.end_time >= "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z"$/,
  exercise: /^exercise\.interval\.civil_start_time >= "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}"$/,
  weight: /^weight\.sample_time\.physical_time >= "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z"$/,
  'body-fat':
    /^body_fat\.sample_time\.physical_time >= "\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z"$/,
  'daily-resting-heart-rate': /^daily_resting_heart_rate\.date >= "\d{4}-\d{2}-\d{2}"$/,
  'daily-heart-rate-variability': /^daily_heart_rate_variability\.date >= "\d{4}-\d{2}-\d{2}"$/,
};

const TEST_GOOGLE_CONFIG = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  authUri: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUri: 'https://oauth2.googleapis.com/token',
  revokeUri: 'https://oauth2.googleapis.com/revoke',
  redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
  webAppUrl: 'http://127.0.0.1:5173',
};

function assertValidGoogleHealthScopes(scopes: readonly string[]): void {
  if (scopes.length === 0) {
    throw new Error('GOOGLE_HEALTH_SCOPES must not be empty');
  }
  for (const scope of scopes) {
    if (scope.includes('drive.file')) {
      throw new Error(`Disallowed Drive scope in Google Health OAuth: ${scope}`);
    }
    if (
      !scope.startsWith('https://www.googleapis.com/auth/googlehealth.') ||
      !scope.endsWith('.readonly')
    ) {
      throw new Error(`Invalid Google Health scope (must be googlehealth.*.readonly): ${scope}`);
    }
  }
}

function assertValidGoogleAuthUrl(rawUrl: string): void {
  const parsed = new URL(rawUrl);
  if (parsed.searchParams.has('include_granted_scopes')) {
    throw new Error('Google Health auth URL must not include include_granted_scopes');
  }
  const scopeParam = parsed.searchParams.get('scope') ?? '';
  const scopes = scopeParam.split(/\s+/).filter(Boolean);
  assertValidGoogleHealthScopes(scopes);

  if (parsed.searchParams.get('response_type') !== 'code') {
    throw new Error('Expected response_type=code');
  }
  if (parsed.searchParams.get('access_type') !== 'offline') {
    throw new Error('Expected access_type=offline');
  }
  if (parsed.searchParams.get('prompt') !== 'consent') {
    throw new Error('Expected prompt=consent');
  }
  if (parsed.searchParams.get('code_challenge_method') !== 'S256') {
    throw new Error('Expected code_challenge_method=S256');
  }
  if (!parsed.searchParams.get('code_challenge')) {
    throw new Error('Expected non-empty code_challenge');
  }
  if (!parsed.searchParams.get('state')) {
    throw new Error('Expected non-empty state');
  }
}

function assertValidGoogleReconcileFilter(dataType: ReconcileDataType, filter: string): void {
  if (!filter) {
    throw new Error(`Missing filter for ${dataType}`);
  }
  if (/\bOR\b/i.test(filter)) {
    throw new Error(`AIP-160 filter must not use OR operator for ${dataType}: ${filter}`);
  }
  if (dataType === 'exercise' && filter.includes('exercise.interval.start_time')) {
    throw new Error(`Invalid exercise filter field exercise.interval.start_time: ${filter}`);
  }
  if (dataType === 'sleep' && filter.includes('sleep.interval.start_time')) {
    throw new Error(`Invalid sleep filter field sleep.interval.start_time: ${filter}`);
  }
  if (dataType === 'body-fat' && filter.includes('body-fat.')) {
    throw new Error(`AIP-160 filter must use snake_case body_fat., not body-fat.: ${filter}`);
  }
  const pattern = RECONCILE_FILTER_PATTERNS[dataType];
  if (!pattern.test(filter)) {
    throw new Error(`Filter for ${dataType} does not match contract ${pattern}: ${filter}`);
  }
}

function assertValidGoogleReconcileRequest(dataType: ReconcileDataType, url: URL): void {
  const family = url.searchParams.get('dataSourceFamily');
  if (family !== ALL_SOURCES_FAMILY) {
    throw new Error(`Expected full dataSourceFamily URI for ${dataType}, got: ${family}`);
  }
  const pageSizeRaw = url.searchParams.get('pageSize');
  const pageSize = Number(pageSizeRaw);
  const maxPageSize = dataType === 'sleep' || dataType === 'exercise' ? 25 : 10000;
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > maxPageSize) {
    throw new Error(
      `Invalid pageSize ${pageSizeRaw} for ${dataType} (must be integer 1..${maxPageSize})`,
    );
  }
  if (!url.searchParams.has('syncToken')) {
    assertValidGoogleReconcileFilter(dataType, url.searchParams.get('filter') ?? '');
  }
}

function isValidCivilDateObject(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return (
    Number.isInteger(rec.year) &&
    Number.isInteger(rec.month) &&
    (rec.month as number) >= 1 &&
    (rec.month as number) <= 12 &&
    Number.isInteger(rec.day) &&
    (rec.day as number) >= 1 &&
    (rec.day as number) <= 31
  );
}

function assertValidGoogleDailyRollUpRequest(
  dataType: string,
  body: Record<string, unknown>,
): void {
  if (body.windowSizeDays !== 1) {
    throw new Error(`Expected windowSizeDays=1 for ${dataType}, got: ${String(body.windowSizeDays)}`);
  }
  if (body.dataSourceFamily !== ALL_SOURCES_FAMILY) {
    throw new Error(
      `Expected full dataSourceFamily URI for ${dataType}, got: ${String(body.dataSourceFamily)}`,
    );
  }
  const range = body.range as Record<string, { date?: unknown }> | undefined;
  if (!isValidCivilDateObject(range?.start?.date) || !isValidCivilDateObject(range?.end?.date)) {
    throw new Error(`Invalid CivilDate range for ${dataType}: ${JSON.stringify(body.range)}`);
  }
}

function assertValidFitbodToolSet(names: readonly string[]): void {
  for (const name of names) {
    if (FORBIDDEN_LEGACY_FITBOD_TOOLS.has(name)) {
      throw new Error(`Legacy Fitbod MCP tool name detected: ${name}`);
    }
    if (!EXPECTED_FITBOD_TOOLS.includes(name as (typeof EXPECTED_FITBOD_TOOLS)[number])) {
      throw new Error(`Unexpected non-allowlisted Fitbod MCP tool name: ${name}`);
    }
  }
  for (const required of EXPECTED_FITBOD_TOOLS) {
    if (!names.includes(required)) {
      throw new Error(`Missing required Fitbod MCP tool: ${required}`);
    }
  }
}

const handles: Wb2DbHandle[] = [];
const cleanups: Array<() => Promise<void>> = [];

function createMemoryDb(): Wb2DbHandle {
  const handle = createDb(':memory:');
  handles.push(handle);
  return handle;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('Integration API contract invariants (#62)', () => {
  it('enforces strict Google Health v4 readonly scopes, no include_granted_scopes, and 403 DISALLOWED_OAUTH_SCOPES classification', () => {
    expect(() => assertValidGoogleHealthScopes(GOOGLE_HEALTH_SCOPES)).not.toThrow();

    const stateStore = new PendingOAuthStateStore();
    const { url } = buildGoogleAuthUrl(TEST_GOOGLE_CONFIG, stateStore, {
      returnPath: '/',
      nowMs: FIXED_NOW_MS,
    });
    expect(() => assertValidGoogleAuthUrl(url)).not.toThrow();

    // Negative regression proofs (PR #48)
    expect(() =>
      assertValidGoogleHealthScopes([
        ...GOOGLE_HEALTH_SCOPES,
        'https://www.googleapis.com/auth/drive.file',
      ]),
    ).toThrow(/drive\.file/);

    const badAuthUrl = new URL(url);
    badAuthUrl.searchParams.set('include_granted_scopes', 'true');
    expect(() => assertValidGoogleAuthUrl(badAuthUrl.toString())).toThrow(/include_granted_scopes/);

    const disallowedBody = JSON.stringify({
      error: {
        code: 403,
        message: 'Request contains disallowed OAuth scope(s).',
        status: 'PERMISSION_DENIED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'DISALLOWED_OAUTH_SCOPES',
            domain: 'health.googleapis.com',
            metadata: { disallowed_scopes: 'drive_resource' },
          },
        ],
      },
    });
    const classified = classifyGoogleHttpError(403, disallowedBody);
    expect(classified.code).toBe('auth_revoked');
    expect(classified.requiresReconnect).toBe(true);
    expect(classified.retryable).toBe(false);
    expect(classified.userMessage).toContain('403');
    expect(classified.userMessage).toContain('DISALLOWED_OAUTH_SCOPES');
    expect(classified.userMessage).not.toContain('401/invalid_grant');
  });

  it('enforces Google Health v4 AIP-160 filters, dataSourceFamily, pageSize, dailyRollUp body shape, and maxPages cap', async () => {
    const dbHandle = createMemoryDb();
    upsertOAuthToken(dbHandle.db, {
      source: 'google-health',
      accessToken: 'ya29.sanitized-token',
      refreshToken: '1//sanitized-refresh',
      expiresAt: new Date(FIXED_NOW_MS + 3600 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 5 * 86400 * 1000).toISOString(),
    });

    for (const dataType of RECONCILE_TYPES) {
      expect(() =>
        assertValidGoogleReconcileFilter(dataType, buildReconcileFilter(dataType, FIXED_NOW_ISO)),
      ).not.toThrow();
    }

    // Negative regression proofs (PR #48 & Health API v4 rules)
    expect(() =>
      assertValidGoogleReconcileFilter(
        'exercise',
        'exercise.interval.start_time >= "2026-12-01T00:00:00Z"',
      ),
    ).toThrow(/exercise\.interval\.start_time/);
    expect(() =>
      assertValidGoogleReconcileFilter(
        'sleep',
        'sleep.interval.start_time >= "2026-12-01T00:00:00Z"',
      ),
    ).toThrow(/sleep\.interval\.start_time/);
    expect(() =>
      assertValidGoogleReconcileFilter(
        'body-fat',
        'body-fat.sample_time.physical_time >= "2026-12-01T00:00:00Z"',
      ),
    ).toThrow(/body_fat\./);
    expect(() =>
      assertValidGoogleReconcileFilter(
        'sleep',
        'sleep.interval.end_time >= "2026-12-01T00:00:00Z" OR sleep.interval.end_time < "2026-12-02T00:00:00Z"',
      ),
    ).toThrow(/OR operator/);
    expect(() =>
      assertValidGoogleReconcileRequest(
        'weight',
        new URL(
          'https://health.googleapis.com/v4/users/me/dataTypes/weight/dataPoints:reconcile?dataSourceFamily=all-sources&pageSize=1&filter=' +
            encodeURIComponent('weight.sample_time.physical_time >= "2026-12-01T00:00:00Z"'),
        ),
      ),
    ).toThrow(/dataSourceFamily/);
    expect(() =>
      assertValidGoogleReconcileRequest(
        'sleep',
        new URL(
          `https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints:reconcile?dataSourceFamily=${encodeURIComponent(ALL_SOURCES_FAMILY)}&pageSize=100&filter=` +
            encodeURIComponent('sleep.interval.end_time >= "2026-12-01T00:00:00Z"'),
        ),
      ),
    ).toThrow(/pageSize 100/);

    const rollUpSeen: string[] = [];
    const reconcileSeen: string[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const urlStr =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const url = new URL(urlStr);

      const rollUpMatch = /\/dataTypes\/([^/]+)\/dataPoints:dailyRollUp$/.exec(url.pathname);
      if (rollUpMatch) {
        const dataType = rollUpMatch[1]!;
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        assertValidGoogleDailyRollUpRequest(dataType, body);
        rollUpSeen.push(dataType);
        return new Response(JSON.stringify({ rollupDataPoints: [] }), { status: 200 });
      }

      const reconcileMatch = /\/dataTypes\/([^/]+)\/dataPoints:reconcile$/.exec(url.pathname);
      if (reconcileMatch) {
        const dataType = reconcileMatch[1]! as ReconcileDataType;
        assertValidGoogleReconcileRequest(dataType, url);
        reconcileSeen.push(dataType);
        return new Response(JSON.stringify({ dataPoints: [], nextSyncToken: `tok-${dataType}` }), {
          status: 200,
        });
      }

      return new Response('Unexpected URL', { status: 404 });
    });

    await syncGoogleHealth(dbHandle.db, TEST_GOOGLE_CONFIG, {
      fetchFn: fetchMock as typeof fetch,
      now: () => new Date(FIXED_NOW_ISO),
      sleep: async () => undefined,
    });

    expect(rollUpSeen).toEqual([...DAILY_ROLLUP_TYPES]);
    expect(reconcileSeen).toEqual([...RECONCILE_TYPES]);

    // Verify maxPages: 1 caps pagination strictly to 1 HTTP call even with nextPageToken present
    let weightCalls = 0;
    let stepsCalls = 0;
    const pagedClient = new GoogleHealthClient({
      fetchFn: (async (input: string | URL | Request) => {
        const urlStr =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes(':reconcile')) {
          weightCalls += 1;
          return new Response(
            JSON.stringify({
              dataPoints: [{ name: 'users/me/dataTypes/weight/dataPoints/w-1' }],
              nextPageToken: 'page-2',
            }),
            { status: 200 },
          );
        }
        stepsCalls += 1;
        return new Response(
          JSON.stringify({
            rollupDataPoints: [{ startTime: { date: { year: 2026, month: 12, day: 20 } } }],
            nextPageToken: 'page-2',
          }),
          { status: 200 },
        );
      }) as typeof fetch,
      sleep: async () => undefined,
    });

    const cappedReconcile = await pagedClient.fetchReconcile('ya29.sanitized-token', {
      dataType: 'weight',
      filter: buildReconcileFilter('weight', FIXED_NOW_ISO),
      pageSize: 1,
      maxPages: 1,
    });
    expect(weightCalls).toBe(1);
    expect(cappedReconcile.dataPoints).toHaveLength(1);

    const cappedRollUp = await pagedClient.fetchDailyRollUp('ya29.sanitized-token', {
      dataType: 'steps',
      startDate: { year: 2026, month: 12, day: 19 },
      endDate: { year: 2026, month: 12, day: 20 },
      maxPages: 1,
    });
    expect(stepsCalls).toBe(1);
    expect(cappedRollUp).toHaveLength(1);
  });

  it('enforces Fitbod MCP read-only tool allowlist, syncFitbod args, listTools(), and Streamable HTTP headers', async () => {
    expect([...FITBOD_READ_ONLY_TOOLS]).toEqual([...EXPECTED_FITBOD_TOOLS]);
    expect(() => assertValidFitbodToolSet(FITBOD_READ_ONLY_TOOLS)).not.toThrow();

    // Negative regression proofs (PR #41)
    expect(() =>
      assertValidFitbodToolSet(['get_workouts', ...EXPECTED_FITBOD_TOOLS.slice(1)]),
    ).toThrow(/Legacy Fitbod MCP tool/);
    expect(() =>
      assertValidFitbodToolSet([...EXPECTED_FITBOD_TOOLS.slice(0, 4), 'get_strength_score']),
    ).toThrow(/Legacy Fitbod MCP tool/);
    expect(() => assertValidFitbodToolSet(EXPECTED_FITBOD_TOOLS.slice(0, 4))).toThrow(
      /Missing required Fitbod MCP tool/,
    );

    // Capture outbound tool names and argument contracts from real syncFitbod()
    const dbSync = createMemoryDb();
    const calledTools: Array<{ name: string; args: Record<string, unknown> }> = [];
    const capturingClient: FitbodMcpClient = {
      listTools: async () => FITBOD_READ_ONLY_TOOLS.map((name) => ({ name })),
      callTool: async (name, args = {}) => {
        calledTools.push({ name, args });
        if (name === 'get_workout_history') {
          return {
            data: [
              {
                workout_id: 9001,
                date_performed: '2026-12-19T18:00:00Z',
                duration: 2400,
                volume: 4000,
                muscle_groups: [{ name: 'Chest' }],
              },
            ],
            meta: { weight_unit: 'kg' },
          };
        }
        if (name === 'get_workout_details') {
          return {
            data: {
              workout_id: 9001,
              date_performed: '2026-12-19T18:00:00Z',
              duration: 2400,
              volume: 4000,
              sets: [],
            },
            units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
          };
        }
        if (name === 'get_personal_records') return { records: [] };
        if (name === 'get_muscle_group_balance') return { groups: [] };
        if (name === 'get_muscle_strength_scores') {
          return { summary: { calculated_at: FIXED_NOW_ISO, overall_strength: 80, muscle_group_data: [] } };
        }
        return {};
      },
      close: async () => undefined,
    };

    const baseFitbodConfig = loadFitbodOAuthConfig({ env: {} });
    await syncFitbod(dbSync.db, baseFitbodConfig, {
      now: () => new Date(FIXED_NOW_ISO),
      sleep: async () => undefined,
      mcpClientFactory: async () => capturingClient,
    });

    const invokedNames = calledTools.map((c) => c.name);
    expect(() => assertValidFitbodToolSet(invokedNames)).not.toThrow();

    const historyCall = calledTools.find((c) => c.name === 'get_workout_history')!;
    expect(typeof historyCall.args.from).toBe('string');
    expect(typeof historyCall.args.to).toBe('string');
    expect(historyCall.args.limit).toBeLessThanOrEqual(200);

    const detailCall = calledTools.find((c) => c.name === 'get_workout_details')!;
    expect(detailCall.args.workout_id).toBe(9001);

    const prCall = calledTools.find((c) => c.name === 'get_personal_records')!;
    expect(typeof prCall.args.weeks).toBe('number');
    expect(typeof prCall.args.limit).toBe('number');

    const balanceCall = calledTools.find((c) => c.name === 'get_muscle_group_balance')!;
    expect(typeof balanceCall.args.weeks).toBe('number');
    expect(typeof balanceCall.args.top_n).toBe('number');

    const strengthCall = calledTools.find((c) => c.name === 'get_muscle_strength_scores')!;
    expect(strengthCall.args).toEqual({});

    // Verify real createFitbodMcpClient().listTools() over local Streamable HTTP MCP server
    const observedHeaders: Array<{
      auth: string | undefined;
      protocolVersion: string | undefined;
      origin: string | undefined;
    }> = [];

    const httpServer = http.createServer(async (req, res) => {
      observedHeaders.push({
        auth: req.headers.authorization,
        protocolVersion: req.headers['mcp-protocol-version'] as string | undefined,
        origin: req.headers.origin,
      });

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsedBody = rawBody.length > 0 ? (JSON.parse(rawBody) as unknown) : undefined;

      const mcpServer = new McpServer({ name: 'fitbod-contract-test', version: '1.0.0' });
      for (const toolName of EXPECTED_FITBOD_TOOLS) {
        mcpServer.registerTool(toolName, { description: `Mock ${toolName}` }, async () => ({
          content: [{ type: 'text', text: '{}' }],
        }));
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
      await mcpServer.close();
    });

    await new Promise<void>((resolve) => {
      httpServer.listen(0, '127.0.0.1', () => resolve());
    });
    cleanups.push(
      () =>
        new Promise<void>((resolve, reject) => {
          httpServer.close((err) => (err ? reject(err) : resolve()));
        }),
    );

    const addr = httpServer.address() as AddressInfo;
    const dbClient = createMemoryDb();
    upsertOAuthToken(dbClient.db, {
      source: 'fitbod',
      accessToken: 'fb-sanitized-access',
      refreshToken: 'fb-sanitized-refresh',
      expiresAt: new Date(FIXED_NOW_MS + 300 * 1000).toISOString(),
      refreshTokenExpiresAt: new Date(FIXED_NOW_MS + 5 * 86400 * 1000).toISOString(),
    });

    const localConfig = loadFitbodOAuthConfig({
      env: {},
      explicitConfig: {
        mcpUrl: `http://127.0.0.1:${addr.port}/mcp`,
        resource: `http://127.0.0.1:${addr.port}/mcp`,
        authUri: `http://127.0.0.1:${addr.port}/oauth/authorize`,
        tokenUri: `http://127.0.0.1:${addr.port}/oauth/token`,
        allowInsecureLocalEndpoints: true,
      },
    });

    const client = await createFitbodMcpClient(dbClient.db, localConfig, {
      now: () => new Date(FIXED_NOW_ISO),
      sleep: async () => undefined,
    });
    cleanups.push(() => client.close());

    const tools = await client.listTools();
    assertValidFitbodToolSet(tools.map((t) => t.name));
    expect(observedHeaders.length).toBeGreaterThan(0);
    for (const hdr of observedHeaders) {
      expect(hdr.auth).toBe('Bearer fb-sanitized-access');
      expect(hdr.protocolVersion).toBe('2025-11-25');
      expect(hdr.origin).toBeUndefined();
    }
  });

  it('parses sanitized live-payload fixtures across all 5 Fitbod MCP tools and all 9 Google Health v4 data types', () => {
    // --- Fitbod MCP JSON-text envelopes (PR #41 live shapes) ---
    const historyEnvelope = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            data: [
              {
                workout_id: 7001001,
                date_performed: '2026-12-18T18:30:00Z',
                duration: 3600,
                volume: 11023.11,
                muscle_groups: [{ muscle_group_id: 1, name: 'Chest' }],
              },
            ],
            meta: { next_cursor: '2026-12-18T18:30:00Z|7001001', weight_unit: 'lb' },
          }),
        },
      ],
    };
    const { summaries, nextCursor } = parseFitbodWorkoutList(historyEnvelope, FIXED_NOW_ISO);
    expect(nextCursor).toBe('2026-12-18T18:30:00Z|7001001');
    expect(summaries).toHaveLength(1);
    expect(summaries[0]!.externalId).toBe('7001001');
    expect(summaries[0]!.durationSec).toBe(3600);
    expect(summaries[0]!.totalVolumeKg).toBeCloseTo(5000, 1);

    const detailsEnvelope = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            data: {
              workout_id: 7001001,
              date_performed: '2026-12-18T18:30:00Z',
              duration: 3600,
              volume: 5000,
              sets: [
                {
                  exercise_name: 'Barbell Bench Press',
                  muscle_group_name: 'Chest',
                  breakdowns: [{ id: 'bd-1', reps: 10, weight: 80, duration: 0, distance: 0 }],
                },
                {
                  exercise_name: 'Rowing Machine',
                  muscle_group_name: 'Cardio',
                  breakdowns: [{ id: 'bd-2', reps: 0, weight: 0, duration: 600, distance: 2500 }],
                },
              ],
            },
            units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
          }),
        },
      ],
    };
    const { workout, sets } = parseFitbodWorkoutDetails(detailsEnvelope, summaries[0]!, FIXED_NOW_ISO);
    expect(workout.id).toBe('fitbod:7001001');
    expect(workout.durationSec).toBe(3600);
    expect(workout.totalVolumeKg).toBeCloseTo(5000, 3);
    expect(sets).toHaveLength(2);
    expect(sets[0]!.weightKg).toBe(80);
    expect(sets[1]!.durationSec).toBe(600);
    expect(sets[1]!.distanceM).toBe(2500);
    expect(JSON.parse(workout.rawJson)).toMatchObject({ data: { workout_id: 7001001 } });

    const prsEnvelope = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            records: [
              {
                exercise_id: 101,
                exercise_name: 'Back Squat',
                max_weight: 220.4623,
                max_weight_at: '2026-12-10T10:00:00Z',
                max_reps: 12,
                max_reps_at: '2026-12-11T10:00:00Z',
                max_volume_set: 2645.547,
                max_volume_set_at: '2026-12-12T10:00:00Z',
                weight_unit: 'lb',
              },
            ],
          }),
        },
      ],
    };
    const prs = parseFitbodPersonalRecords(prsEnvelope, FIXED_NOW_ISO);
    expect(prs).toHaveLength(3);
    expect(prs.find((p) => p.metricType === 'max_weight')!.unit).toBe('kg');
    expect(prs.find((p) => p.metricType === 'max_weight')!.value).toBeCloseTo(100, 2);
    expect(prs.find((p) => p.metricType === 'max_reps')!.value).toBe(12);
    expect(prs.find((p) => p.metricType === 'max_volume_set')!.value).toBeCloseTo(1200, 1);

    const balanceEnvelope = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            groups: [
              {
                muscle_group_name: 'Quadriceps',
                normalized_value: 32.5,
                set_count: 40,
                value: 12000,
              },
            ],
            units: { normalized_value: 'percent_of_returned_volume', volume: 'kg_reps' },
          }),
        },
      ],
    };
    const balance = parseFitbodMuscleBalance(balanceEnvelope, '4w', FIXED_NOW_ISO);
    expect(balance).toHaveLength(1);
    expect(balance[0]!.volumeKg).toBe(12000);
    expect(balance[0]!.setsCount).toBe(40);
    expect(balance[0]!.percentage).toBe(32.5);

    const strengthEnvelope = {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            summary: {
              calculated_at: '2026-12-19T10:00:00Z',
              overall_strength: 79.567,
              muscle_group_data: [
                {
                  muscle_group_name: 'Back',
                  history: [{ date: '2026-12-19T10:00:00Z', strength_score: 82.345 }],
                },
              ],
            },
          }),
        },
      ],
    };
    const strength = parseFitbodStrengthScore(strengthEnvelope, FIXED_NOW_ISO);
    expect(strength).not.toBeNull();
    expect(strength!.overallScore).toBe(79.57);
    expect(JSON.parse(strength!.muscleScoresJson)).toEqual({ Back: 82.35 });

    // --- Google Health API v4 fixtures across all 3 dailyRollUp + 6 reconcile types ---
    const steps = parseDailyRollUpPoint('steps', {
      startTime: { date: { year: 2026, month: 12, day: 19 } },
      steps: { countSum: 9876 },
    });
    expect(steps?.date).toBe('2026-12-19');
    expect(steps?.steps).toBe(9876);
    expect(steps?.raw).toMatchObject({ steps: { countSum: 9876 } });

    const azm = parseDailyRollUpPoint('active-zone-minutes', {
      startTime: { date: { year: 2026, month: 12, day: 19 } },
      activeZoneMinutes: { activeZoneMinutesSum: 42 },
    });
    expect(azm?.activeZoneMinutes).toBe(42);

    const calories = parseDailyRollUpPoint('total-calories', {
      startTime: { date: { year: 2026, month: 12, day: 19 } },
      totalCalories: { kcalSum: 2450 },
    });
    expect(calories?.caloriesKcal).toBe(2450);

    const sleepSummary = parseSleepDataPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/s-summary',
      sleep: {
        interval: {
          startTime: '2026-12-18T23:00:00Z',
          endTime: '2026-12-19T07:00:00Z',
        },
        duration: '28800s',
        stagesSummary: {
          deepDuration: '5400s',
          lightDuration: '14400s',
          remDuration: '7200s',
          awakeDuration: '1800s',
        },
      },
    });
    expect(sleepSummary?.durationSec).toBe(28800);
    expect(sleepSummary?.deepSec).toBe(5400);
    expect(sleepSummary?.efficiency).toBe(93.8);

    const sleepStages = parseSleepDataPoint({
      name: 'users/me/dataTypes/sleep/dataPoints/s-stages',
      sleep: {
        interval: {
          startTime: '2026-12-19T23:00:00Z',
          endTime: '2026-12-20T06:00:00Z',
        },
        stages: [
          { type: 'DEEP', duration: '3600s' },
          { type: 'LIGHT', duration: '12600s' },
          { type: 'REM', duration: '5400s' },
          { type: 'AWAKE', duration: '3600s' },
        ],
      },
    });
    expect(sleepStages?.durationSec).toBe(25200);
    expect(sleepStages?.remSec).toBe(5400);
    expect(sleepStages?.awakeSec).toBe(3600);
    expect(sleepStages?.efficiency).toBe(85.7);

    const exercise = parseExerciseDataPoint({
      name: 'users/me/dataTypes/exercise/dataPoints/e-1',
      exercise: {
        displayName: 'Morning Tempo Run',
        interval: {
          startTime: '2026-12-19T14:00:00Z',
          endTime: '2026-12-19T14:40:00Z',
        },
        activeDuration: '2400s',
        metricsSummary: {
          distanceMillimeters: 8000000,
          caloriesKcal: 520,
        },
      },
    });
    expect(exercise?.distanceM).toBe(8000);
    expect(exercise?.durationSec).toBe(2400);
    expect(exercise?.caloriesKcal).toBe(520);

    const weight = parseBodyMeasurementDataPoint('weight', {
      name: 'users/me/dataTypes/weight/dataPoints/w-1',
      weight: {
        sampleTime: { physicalTime: '2026-12-19T12:15:00Z' },
        weightGrams: 78500,
      },
    });
    expect(weight?.weightKg).toBe(78.5);

    const bodyFat = parseBodyMeasurementDataPoint('body-fat', {
      name: 'users/me/dataTypes/body-fat/dataPoints/bf-1',
      bodyFat: {
        sampleTime: { physicalTime: '2026-12-19T12:15:00Z' },
        percentage: 15.25,
      },
    });
    expect(bodyFat?.bodyFatPct).toBe(15.25);

    const rhr = parseDailyBiometricPoint('daily-resting-heart-rate', {
      name: 'users/me/dataTypes/daily-resting-heart-rate/dataPoints/rhr-1',
      dailyRestingHeartRate: {
        date: { year: 2026, month: 12, day: 19 },
        beatsPerMinute: 55.4,
        personalRange: { lowerBound: 52, upperBound: 60 },
      },
    });
    expect(rhr?.restingHeartRateBpm).toBe(55.4);
    expect(rhr?.raw).toMatchObject({
      dailyRestingHeartRate: { personalRange: { lowerBound: 52, upperBound: 60 } },
    });

    const hrv = parseDailyBiometricPoint('daily-heart-rate-variability', {
      name: 'users/me/dataTypes/daily-heart-rate-variability/dataPoints/hrv-1',
      dailyHeartRateVariability: {
        date: { year: 2026, month: 12, day: 19 },
        dailyRmssd: 48.7,
        personalRange: { lowerBound: 40, upperBound: 62 },
      },
    });
    expect(hrv?.hrvMs).toBe(48.7);
    expect(hrv?.raw).toMatchObject({
      dailyHeartRateVariability: { personalRange: { lowerBound: 40, upperBound: 62 } },
    });
  });

  it('wires cross-platform pnpm test:live script and documents WB2_LIVE_GOOGLE_TEST in .env.example', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    const testLive = pkg.scripts?.['test:live'] ?? '';
    expect(testLive).toContain('fitbod.live.test.ts');
    expect(testLive).toContain('google.live.test.ts');
    expect(testLive).toContain('WB2_LIVE_FITBOD_TEST');
    expect(testLive).toContain('WB2_LIVE_GOOGLE_TEST');

    const envExample = readFileSync(path.join(REPO_ROOT, '.env.example'), 'utf8');
    expect(envExample).toContain('WB2_LIVE_FITBOD_TEST=1');
    expect(envExample).toContain('WB2_LIVE_GOOGLE_TEST=1');
  });
});
