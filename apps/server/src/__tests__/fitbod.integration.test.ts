import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken } from '../db/oauth.js';
import {
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';

interface TestMcpServerHandle {
  baseUrl: string;
  observedHeaders: Array<{ auth: string | undefined; protocolVersion: string | undefined; origin: string | undefined }>;
  close: () => Promise<void>;
}

async function startLocalFitbodTestServer(): Promise<TestMcpServerHandle> {
  const observedHeaders: TestMcpServerHandle['observedHeaders'] = [];
  let validAccessToken = 'live-local-access-1';
  let validRefreshToken = 'live-local-refresh-1';
  let refreshCount = 0;

  const createMcpInstance = () => {
    const server = new McpServer({ name: 'fitbod-test-mcp', version: '1.0.0' });

    server.registerTool(
      'get_workout_history',
      { description: 'List workout history' },
      async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              data: [
                {
                  workout_id: 612222715,
                  date_performed: '2026-12-17T18:00:00Z',
                  duration: 2700,
                  volume: 9920.8,
                  muscle_groups: [{ name: 'Chest' }, { name: 'Shoulders' }],
                },
              ],
              meta: { weight_unit: 'lb' },
            }),
          },
        ],
      }),
    );

    server.registerTool(
      'get_workout_details',
      { description: 'Workout details' },
      async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              data: {
                workout_id: 612222715,
                date_performed: '2026-12-17T18:00:00Z',
                duration: 2700,
                volume: 4500,
                sets: [
                  {
                    exercise_name: 'Incline Dumbbell Press',
                    muscle_group_name: 'Chest',
                    breakdowns: [
                      { id: 's1', reps: 10, weight: 30, duration: 0, distance: 0 },
                      { id: 's2', reps: 10, weight: 32.5, duration: 0, distance: 0 },
                    ],
                  },
                ],
              },
              units: { weight: 'kg', volume: 'kg', distance: 'm', duration: 's' },
            }),
          },
        ],
      }),
    );

    server.registerTool(
      'get_personal_records',
      { description: 'Personal records' },
      async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              records: [
                {
                  exercise_id: 10,
                  exercise_name: 'Incline Dumbbell Press',
                  max_weight: 32.5,
                  max_weight_at: '2026-12-17T18:30:00Z',
                  weight_unit: 'kg',
                },
              ],
            }),
          },
        ],
      }),
    );

    server.registerTool(
      'get_muscle_group_balance',
      { description: 'Muscle group balance' },
      async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              groups: [
                { muscle_group_name: 'Chest', value: 4500, set_count: 10, normalized_value: 60 },
                { muscle_group_name: 'Shoulders', value: 3000, set_count: 8, normalized_value: 40 },
              ],
              units: { normalized_value: 'percent_of_returned_volume', volume: 'kg_reps' },
            }),
          },
        ],
      }),
    );

    server.registerTool(
      'get_muscle_strength_scores',
      { description: 'Strength scores' },
      async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              summary: {
                calculated_at: '2026-12-18T12:00:00Z',
                overall_strength: 84.2,
                muscle_group_data: [
                  { muscle_group_name: 'Chest', history: [{ strength_score: 88 }] },
                  { muscle_group_name: 'Shoulders', history: [{ strength_score: 80 }] },
                ],
              },
            }),
          },
        ],
      }),
    );

    return server;
  };

  let baseUrl = '';
  const httpServer = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url ?? '/', baseUrl || 'http://127.0.0.1');

    if (req.method === 'GET' && reqUrl.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ authorization_servers: [baseUrl] }));
      return;
    }

    if (req.method === 'GET' && reqUrl.pathname === '/.well-known/oauth-authorization-server') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          authorization_endpoint: `${baseUrl}/oauth/authorize`,
          token_endpoint: `${baseUrl}/oauth/token`,
        }),
      );
      return;
    }

    if (req.method === 'POST' && reqUrl.pathname === '/oauth/token') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
      }
      const params = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const grantType = params.get('grant_type');

      if (grantType === 'authorization_code') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: validAccessToken,
            refresh_token: validRefreshToken,
            expires_in: 300,
            refresh_token_expires_in: 7 * 24 * 60 * 60,
            scope: 'workouts:read',
          }),
        );
        return;
      }

      if (grantType === 'refresh_token' && params.get('refresh_token') === validRefreshToken) {
        refreshCount += 1;
        validAccessToken = `live-local-access-${refreshCount + 1}`;
        validRefreshToken = `live-local-refresh-${refreshCount + 1}`;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            access_token: validAccessToken,
            refresh_token: validRefreshToken,
            expires_in: 300,
          }),
        );
        return;
      }

      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid_grant' }));
      return;
    }

    if (reqUrl.pathname === '/mcp') {
      observedHeaders.push({
        auth: req.headers.authorization,
        protocolVersion: req.headers['mcp-protocol-version'] as string | undefined,
        origin: req.headers.origin,
      });

      if (req.headers.authorization !== `Bearer ${validAccessToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      const parsedBody = rawBody.length > 0 ? (JSON.parse(rawBody) as unknown) : undefined;

      const mcpServer = createMcpInstance();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, parsedBody);
      await mcpServer.close();
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    observedHeaders,
    close: () =>
      new Promise<void>((resolve, reject) => {
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

const handles: Wb2DbHandle[] = [];
const servers: TestMcpServerHandle[] = [];

afterEach(async () => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

describe('Fitbod MCP Streamable HTTP + OAuth 2.1 end-to-end (integration)', () => {
  it('completes OAuth discovery + callback and syncs real MCP Streamable HTTP tools into SQLite', async () => {
    const server = await startLocalFitbodTestServer();
    servers.push(server);

    const dbHandle = createDb(':memory:');
    handles.push(dbHandle);

    const scheduled: Promise<unknown>[] = [];
    const app = createApp({
      dbHandle,
      fitbodOAuthConfig: {
        mcpUrl: `${server.baseUrl}/mcp`,
        resource: `${server.baseUrl}/mcp`,
        allowInsecureLocalEndpoints: true,
      },
      onAutoSyncScheduled: (p) => scheduled.push(p),
    });

    // 1. OAuth start discovers local RFC 9728 / RFC 8414 endpoints
    const startRes = await app.request('/auth/fitbod/start?returnTo=/');
    expect(startRes.status).toBe(302);
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    expect(state).toBeTruthy();

    // 2. OAuth callback exchanges code & triggers real MCP Streamable HTTP sync
    const cbRes = await app.request(`/auth/fitbod/callback?code=real-code&state=${state}`);
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.get('location')).toContain('oauth=fitbod&status=connected');

    await Promise.all(scheduled);

    // 3. Verify real headers sent over Streamable HTTP (Bearer + 2025-11-25, no browser Origin)
    expect(server.observedHeaders.length).toBeGreaterThan(0);
    for (const hdr of server.observedHeaders) {
      expect(hdr.auth).toBe('Bearer live-local-access-1');
      expect(hdr.protocolVersion).toBe('2025-11-25');
      expect(hdr.origin).toBeUndefined();
    }

    // 4. Verify SQLite tables populated via real MCP tool responses
    expect(getOAuthToken(dbHandle.db, 'fitbod')?.refreshToken).toBe('live-local-refresh-1');
    expect(dbHandle.db.select().from(workouts).all()).toHaveLength(1);
    expect(dbHandle.db.select().from(workoutSets).all()).toHaveLength(2);
    expect(dbHandle.db.select().from(personalRecords).all()).toHaveLength(1);
    expect(dbHandle.db.select().from(muscleBalanceSnapshots).all()).toHaveLength(2);
    expect(dbHandle.db.select().from(strengthScoreSnapshots).all()[0]!.overallScore).toBe(84.2);
  });
});
