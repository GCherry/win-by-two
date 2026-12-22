import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSseChunk } from '@wb2/core/domain';
import type { AskWb2StreamEvent, ConversationDetail } from '@wb2/core/types';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDb } from '../db/client.js';
import { syncState, workouts, workoutSets } from '../db/schema.js';
import { LlmProviderError, type LlmProvider, type LlmStreamRequest } from '../llm/index.js';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const tempDirs: string[] = [];

function makeTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-ask-stream-'));
  tempDirs.push(dir);
  return path.join(dir, 'wb2.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function readSseEvents(res: Response): Promise<AskWb2StreamEvent[]> {
  const text = await res.text();
  const parsed = parseSseChunk(`${text}\n\n`, '');
  return parsed.events.map((ev) => JSON.parse(ev.data) as AskWb2StreamEvent);
}

describe('POST /api/ask/stream end-to-end orchestration', () => {
  it('returns 503 when no LLM provider is configured and 400 on empty prompt', async () => {
    const dbHandle = createDb(':memory:');
    const app = createApp({ dbHandle, env: {}, now: () => NOW });

    const unconfigured = await app.request('/api/ask/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Summarize my week' }),
    });
    expect(unconfigured.status).toBe(503);

    const badPrompt = await app.request('/api/ask/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' }),
    });
    expect(badPrompt.status).toBe(400);

    dbHandle.close();
  });

  it('dispatches read-only SQLite tools, handles partial sources, and persists provenance across DB reopen', async () => {
    const dbPath = makeTempDbPath();
    const handle1 = createDb(dbPath);
    const nowIso = NOW.toISOString();

    // Only Fitbod connected; Google Health disconnected (partial source)
    handle1.db
      .insert(syncState)
      .values([
        { source: 'fitbod', status: 'connected', lastSyncedAt: '2026-12-22T11:45:00.000Z', updatedAt: nowIso },
        { source: 'google-health', status: 'needs-reconnect', lastSyncedAt: null, lastErrorCode: 'token_expired', lastErrorMessage: 'Reconnect required', updatedAt: nowIso },
      ])
      .run();
    handle1.db
      .insert(workouts)
      .values({
        id: 'w-stream-1',
        externalId: 'w-stream-1',
        startedAt: '2026-12-20T14:00:00.000Z',
        endedAt: '2026-12-20T14:50:00.000Z',
        durationSec: 3000,
        totalVolumeKg: 3000,
        muscleGroupsJson: JSON.stringify(['Chest']),
        rawJson: '{}',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();
    handle1.db
      .insert(workoutSets)
      .values({
        id: 's-stream-1',
        workoutId: 'w-stream-1',
        exerciseName: 'Barbell Bench Press',
        setOrder: 1,
        reps: 5,
        weightKg: 100,
        rawJson: '{}',
      })
      .run();

    let callRound = 0;
    let sawToolResult = '';
    const mockProvider: LlmProvider = {
      id: 'openai',
      model: 'gpt-4o-mini',
      async *streamChat(request: LlmStreamRequest) {
        callRound += 1;
        if (callRound === 1) {
          yield {
            type: 'tool_call',
            call: { id: 'tc-1', name: 'exercise-progress', args: { exercise: 'bench', range: '30D' } },
          };
          yield { type: 'done', finishReason: 'tool_calls' };
          return;
        }
        const toolMsg = request.messages.find((m) => m.role === 'tool');
        sawToolResult = toolMsg?.role === 'tool' ? toolMsg.content : '';
        yield { type: 'text', text: 'Your bench hit 220.5 lb. ' };
        yield { type: 'text', text: 'Google Health needs reconnect.' };
        yield { type: 'done', finishReason: 'stop' };
      },
      async testConnection() {
        return { ok: true, provider: 'openai', model: 'gpt-4o-mini', latencyMs: 5, message: 'OK' };
      },
    };

    const app1 = createApp({
      dbHandle: handle1,
      env: { WB2_LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-stream-1234' },
      llmProviderFactory: () => mockProvider,
      now: () => NOW,
    });

    const streamRes = await app1.request('/api/ask/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'How is my bench press trending?', range: '30D' }),
    });
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');

    const events = await readSseEvents(streamRes);
    expect(events.some((e) => e.type === 'tool_start' && e.tool === 'exercise-progress')).toBe(true);
    expect(events.some((e) => e.type === 'tool_result' && e.tool === 'exercise-progress' && e.ok)).toBe(true);
    expect(sawToolResult).toContain('Barbell Bench Press');

    const startEv = events.find((e) => e.type === 'start');
    expect(startEv?.type === 'start' && startEv.partialSource).toBe(true);

    const doneEv = events.find((e) => e.type === 'done');
    expect(doneEv?.type).toBe('done');
    const conversationId = doneEv?.type === 'done' ? doneEv.conversationId : '';
    handle1.close();

    // Verify provenance persisted after DB reopen
    const handle2 = createDb(dbPath);
    const app2 = createApp({ dbHandle: handle2, env: {}, now: () => NOW });
    const convRes = await app2.request(`/api/conversations/${conversationId}`);
    expect(convRes.status).toBe(200);
    const conv = (await convRes.json()) as ConversationDetail;
    expect(conv.messages).toHaveLength(2);
    const assistantMeta = conv.messages[1]?.metadata;
    expect(assistantMeta?.queries).toEqual(['exercise-progress']);
    expect(assistantMeta?.windowRange).toBe('30D');
    expect(assistantMeta?.partialSource).toBe(true);
    expect(assistantMeta?.provider).toBe('openai');
    expect(assistantMeta?.mode).toBe('tool-calling');
    expect(assistantMeta?.sources?.fitbod?.state).toBe('connected');
    expect(assistantMeta?.sources?.['google-health']?.state).toBe('needs-reconnect');

    handle2.close();
  });

  it('automatically falls back to structured snapshot when Ollama rejects tools', async () => {
    const dbHandle = createDb(':memory:');
    const attempts: LlmStreamRequest[] = [];
    const fallbackProvider: LlmProvider = {
      id: 'ollama',
      model: 'llama3:8b',
      async *streamChat(request: LlmStreamRequest) {
        attempts.push(request);
        if (request.tools && request.tools.length > 0) {
          throw new LlmProviderError({
            code: 'tools_unsupported',
            provider: 'ollama',
            status: 400,
            message: 'does not support tools',
            userMessage: 'does not support tools',
          });
        }
        yield { type: 'text', text: 'Answer from local snapshot.' };
        yield { type: 'done', finishReason: 'stop' };
      },
      async testConnection() {
        return { ok: true, provider: 'ollama', model: 'llama3:8b', latencyMs: 5, message: 'OK' };
      },
    };

    const app = createApp({
      dbHandle,
      env: { WB2_LLM_PROVIDER: 'ollama', OLLAMA_MODEL: 'llama3:8b' },
      llmProviderFactory: () => fallbackProvider,
      now: () => NOW,
    });

    const streamRes = await app.request('/api/ask/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'Give me a weekly recap', range: '7D' }),
    });
    expect(streamRes.status).toBe(200);
    const events = await readSseEvents(streamRes);
    expect(attempts).toHaveLength(2);
    expect(attempts[1]?.tools).toBeUndefined();
    const systemMsg = attempts[1]?.messages[0];
    expect(systemMsg?.role === 'system' && systemMsg.content).toContain('Fallback Mode');

    expect(events.some((e) => e.type === 'fallback' && e.mode === 'snapshot-fallback')).toBe(true);
    const doneEv = events.find((e) => e.type === 'done');
    expect(doneEv?.type).toBe('done');
    if (doneEv?.type === 'done') {
      expect(doneEv.message.content).toBe('Answer from local snapshot.');
      expect(doneEv.message.metadata?.mode).toBe('snapshot-fallback');
      expect(doneEv.message.metadata?.queries).toContain('recent-training');
      expect(doneEv.message.metadata?.queries).toContain('recovery');
    }

    dbHandle.close();
  });

  it('caps multi-turn context sent to the LLM at the last 10 messages', async () => {
    const dbHandle = createDb(':memory:');
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 11, 22, 10, 0, tick++ * 10));

    let capturedHistoryCount = 0;
    const mockProvider: LlmProvider = {
      id: 'openai',
      model: 'gpt-4o-mini',
      async *streamChat(request: LlmStreamRequest) {
        capturedHistoryCount = request.messages.filter((m) => m.role !== 'system').length;
        yield { type: 'text', text: 'Latest reply.' };
        yield { type: 'done', finishReason: 'stop' };
      },
      async testConnection() {
        return { ok: true, provider: 'openai', model: 'gpt-4o-mini', latencyMs: 1, message: 'OK' };
      },
    };

    const app = createApp({
      dbHandle,
      env: { WB2_LLM_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-window-9999' },
      llmProviderFactory: () => mockProvider,
      now,
    });

    const created = (await (
      await app.request('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Long Thread' }),
      })
    ).json()) as ConversationDetail;

    for (let i = 1; i <= 12; i += 1) {
      await app.request(`/api/conversations/${created.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: i % 2 === 1 ? 'user' : 'assistant', content: `Msg ${i}` }),
      });
    }

    const res = await app.request('/api/ask/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: created.id, prompt: 'Msg 13' }),
    });
    expect(res.status).toBe(200);
    await readSseEvents(res);
    expect(capturedHistoryCount).toBe(10);

    dbHandle.close();
  });
});
