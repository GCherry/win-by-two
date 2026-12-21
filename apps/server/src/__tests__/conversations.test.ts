import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createDb } from '../db/client.js';
import { conversationMessages } from '../db/schema.js';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb2-conversations-'));
  tempDirs.push(dir);
  return path.join(dir, 'wb2.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('Conversations API & SQLite persistence', () => {
  it('creates, lists, reads, appends messages, and persists across DB reopen', async () => {
    const dbPath = createTempDbPath();
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 11, 20, 12, 0, tick++ * 10));

    const handle1 = createDb(dbPath);
    const app1 = createApp({ dbHandle: handle1, now });

    const emptyRes = await app1.request('/api/conversations');
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ conversations: [] });

    const createRes = await app1.request('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Bench PR & Sleep check',
        initialMessage: {
          role: 'user',
          content: 'How did my sleep affect my bench PRs?',
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      id: string;
      title: string;
      messages: Array<{ id: string; role: string; content: string }>;
    };
    expect(created.title).toBe('Bench PR & Sleep check');
    expect(created.messages).toHaveLength(1);

    const appendRes = await app1.request(`/api/conversations/${created.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        role: 'assistant',
        content: 'Your bench 1RM peaked after 8h10m sleep.',
        metadata: {
          queries: ['recent-training', 'recovery'],
          windowRange: '7D',
          from: '',
          partialSource: false,
          sources: {
            fitbod: {
              state: 'connected',
              lastSyncedAt: '2026-12-20T11:50:00.000Z',
              freshnessLabel: '10m ago',
            },
          },
        },
      }),
    });
    expect(appendRes.status).toBe(201);
    const appended = (await appendRes.json()) as {
      id: string;
      metadata: { queries?: string[]; from?: string };
    };
    expect(appended.metadata.queries).toEqual(['recent-training', 'recovery']);
    expect(appended.metadata.from).toBeUndefined();

    handle1.close();

    // Reopen SQLite file to verify persistence across restarts
    const handle2 = createDb(dbPath);
    const app2 = createApp({ dbHandle: handle2 });

    const listRes = await app2.request('/api/conversations');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      conversations: Array<{ id: string; messageCount: number; lastMessagePreview: string }>;
    };
    expect(listBody.conversations).toHaveLength(1);
    expect(listBody.conversations[0]?.messageCount).toBe(2);
    expect(listBody.conversations[0]?.lastMessagePreview).toContain('8h10m sleep');

    const detailRes = await app2.request(`/api/conversations/${created.id}`);
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      messages: Array<{ role: string; metadata: { windowRange?: string } | null }>;
    };
    expect(detail.messages).toHaveLength(2);
    expect(detail.messages[1]?.metadata?.windowRange).toBe('7D');

    handle2.close();
  });

  it('caps context window at the last 10 messages while preserving compact provenance', async () => {
    const dbPath = createTempDbPath();
    let tick = 0;
    const now = () => new Date(Date.UTC(2026, 11, 20, 14, 0, tick++));

    const handle = createDb(dbPath);
    const app = createApp({ dbHandle: handle, now });

    const createRes = await app.request('/api/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Long Thread' }),
    });
    const created = (await createRes.json()) as { id: string };

    for (let i = 1; i <= 14; i += 1) {
      const role = i % 2 === 1 ? 'user' : 'assistant';
      const res = await app.request(`/api/conversations/${created.id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          role,
          content: `Turn ${i}`,
          metadata:
            role === 'assistant'
              ? {
                  queries: ['rollup'],
                  windowRange: '30D',
                  partialSource: true,
                }
              : null,
        }),
      });
      expect(res.status).toBe(201);
    }

    const ctxRes = await app.request(`/api/conversations/${created.id}/context`);
    expect(ctxRes.status).toBe(200);
    const ctx = (await ctxRes.json()) as {
      maxMessages: number;
      totalMessages: number;
      truncatedCount: number;
      messages: Array<{ content: string; metadata: { queries?: string[] } | null }>;
    };
    expect(ctx.maxMessages).toBe(10);
    expect(ctx.totalMessages).toBe(14);
    expect(ctx.truncatedCount).toBe(4);
    expect(ctx.messages).toHaveLength(10);
    expect(ctx.messages[0]?.content).toBe('Turn 5');
    expect(ctx.messages[9]?.content).toBe('Turn 14');
    expect(ctx.messages[9]?.metadata?.queries).toEqual(['rollup']);

    handle.close();
  });

  it('supports single-Conversation delete (with cascade) and clear-all', async () => {
    const dbPath = createTempDbPath();
    const handle = createDb(dbPath);
    const app = createApp({ dbHandle: handle });

    const c1 = (await (
      await app.request('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'First',
          initialMessage: { role: 'user', content: 'Message A' },
        }),
      })
    ).json()) as { id: string };

    const c2 = (await (
      await app.request('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Second',
          initialMessage: { role: 'user', content: 'Message B' },
        }),
      })
    ).json()) as { id: string };

    const delOne = await app.request(`/api/conversations/${c1.id}`, {
      method: 'DELETE',
    });
    expect(delOne.status).toBe(200);
    expect(await delOne.json()).toEqual({ deleted: true, id: c1.id });

    // Cascade check: only Message B remains
    const remainingMessages = handle.db.select().from(conversationMessages).all();
    expect(remainingMessages).toHaveLength(1);
    expect(remainingMessages[0]?.conversationId).toBe(c2.id);

    const clearRes = await app.request('/api/conversations', { method: 'DELETE' });
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ deletedCount: 1 });

    expect(handle.db.select().from(conversationMessages).all()).toHaveLength(0);
    handle.close();
  });

  it('fails closed on invalid payloads, missing ids, wrong content-type, and cross-site CSRF', async () => {
    const dbPath = createTempDbPath();
    const handle = createDb(dbPath);
    const app = createApp({ dbHandle: handle });

    const csrfRes = await app.request('/api/conversations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ title: 'Blocked' }),
    });
    expect(csrfRes.status).toBe(403);

    const missingConv = await app.request('/api/conversations/does-not-exist');
    expect(missingConv.status).toBe(404);

    const missingDel = await app.request('/api/conversations/does-not-exist', {
      method: 'DELETE',
    });
    expect(missingDel.status).toBe(404);

    const badCtxLimit = await app.request('/api/conversations/does-not-exist/context?limit=0');
    expect(badCtxLimit.status).toBe(400);

    const created = (await (
      await app.request('/api/conversations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'Valid' }),
      })
    ).json()) as { id: string };

    const emptyMsg = await app.request(`/api/conversations/${created.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'user', content: '   ' }),
    });
    expect(emptyMsg.status).toBe(400);

    const badContentType = await app.request(`/api/conversations/${created.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: '{"role":"user","content":"hi"}',
    });
    expect(badContentType.status).toBe(415);

    handle.close();
  });
});
