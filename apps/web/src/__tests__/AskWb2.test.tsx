import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ASK_WB2_BENCHMARK_QUESTIONS } from '@wb2/core/domain';
import { wb2Keys } from '@wb2/core/hooks';
import type { ConversationDetail, ConversationSummary } from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppProviders, createTestQueryClient } from '../app/providers.js';
import { AskWb2View } from '../features/ask-wb2/AskWb2View.js';
import { AskWb2Drawer } from '../features/ask-wb2/components/AskWb2Drawer.js';
import { AskWb2RightRailWidget } from '../features/ask-wb2/components/AskWb2RightRailWidget.js';
import { NoLlmPanel } from '../features/ask-wb2/components/NoLlmPanel.js';
import { DEFAULT_TEST_NOW_ISO, DEFAULT_TEST_NOW_MS } from '../test/setup.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createConversationFixtures() {
  const conv1Messages = Array.from({ length: 12 }, (_, idx) => ({
    id: `m-${idx + 1}`,
    conversationId: 'conv-1',
    role: (idx % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    content: `Turn ${idx + 1} content`,
    metadata:
      idx === 11
        ? {
            queries: ['recent-training' as const],
            windowRange: '7D' as const,
            partialSource: true,
          }
        : null,
    createdAt: `2026-12-20T12:${String(idx).padStart(2, '0')}:00.000Z`,
  }));

  const store = new Map<string, ConversationDetail>([
    [
      'conv-1',
      {
        id: 'conv-1',
        title: 'Bench & Sleep Thread',
        createdAt: '2026-12-20T12:00:00.000Z',
        updatedAt: '2026-12-20T12:11:00.000Z',
        messages: conv1Messages,
      },
    ],
    [
      'conv-2',
      {
        id: 'conv-2',
        title: 'Cardio Balance',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:05:00.000Z',
        messages: [
          {
            id: 'm-c2-1',
            conversationId: 'conv-2',
            role: 'user',
            content: 'Compare lifting vs cardio',
            metadata: null,
            createdAt: '2026-12-20T10:05:00.000Z',
          },
        ],
      },
    ],
  ]);

  let nextId = 3;

  const toSummaries = (): ConversationSummary[] =>
    Array.from(store.values()).map((c) => ({
      id: c.id,
      title: c.title,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
      messageCount: c.messages.length,
      lastMessagePreview: c.messages.at(-1)?.content ?? null,
    }));

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';

    if (input === '/api/health') {
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wb2-server',
          version: '0.1.0',
          timestamp: '2026-12-20T12:30:00.000Z',
          sources: [
            {
              source: 'fitbod',
              label: 'Fitbod MCP',
              state: 'connected',
              lastSyncedAt: new Date(DEFAULT_TEST_NOW_MS - 10 * 60 * 1000).toISOString(),
              detail: 'Synced',
            },
            {
              source: 'google-health',
              label: 'Google Health',
              state: 'needs-reconnect',
              lastSyncedAt: '2026-12-10T12:00:00.000Z',
              errorCode: 'token_expired',
              detail: 'Token expired — Reconnect required',
            },
          ],
        }),
        { status: 200 },
      );
    }

    if (input === '/api/settings') {
      return new Response(
        JSON.stringify({
          unitSystem: 'imperial',
          themePalette: 'mint-gold-black',
          themeMode: 'dark',
          timeRange: '7D',
          targets: {
            workoutsPerWeek: 4,
            dailySteps: 10000,
            weeklyAzm: 150,
            sleepSec: 28800,
            weightKg: null,
            bodyFatPct: null,
            dailyCaloriesKcal: null,
          },
          updatedAt: '2026-12-20T12:00:00.000Z',
        }),
        { status: 200 },
      );
    }

    if (input === '/api/sync' && method === 'POST') {
      return new Response(
        JSON.stringify({
          triggeredAt: DEFAULT_TEST_NOW_ISO,
          onlyStale: false,
          results: {},
        }),
        { status: 200 },
      );
    }

    if (input === '/api/conversations' && method === 'GET') {
      return new Response(JSON.stringify({ conversations: toSummaries() }), { status: 200 });
    }

    if (input === '/api/conversations' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        title?: string;
        initialMessage?: { role: 'user' | 'assistant'; content: string; metadata?: null };
      };
      const id = `conv-${nextId++}`;
      const nowIso = '2026-12-20T13:00:00.000Z';
      const detail: ConversationDetail = {
        id,
        title: body.title ?? 'New Conversation',
        createdAt: nowIso,
        updatedAt: nowIso,
        messages: body.initialMessage
          ? [
              {
                id: `m-${nextId++}`,
                conversationId: id,
                role: body.initialMessage.role,
                content: body.initialMessage.content,
                metadata: body.initialMessage.metadata ?? null,
                createdAt: nowIso,
              },
            ]
          : [],
      };
      store.set(id, detail);
      return new Response(JSON.stringify(detail), { status: 201 });
    }

    if (input === '/api/conversations' && method === 'DELETE') {
      const count = store.size;
      store.clear();
      return new Response(JSON.stringify({ deletedCount: count }), { status: 200 });
    }

    const detailMatch = /^\/api\/conversations\/([^/]+)$/.exec(input);
    if (detailMatch) {
      const id = decodeURIComponent(detailMatch[1]!);
      if (method === 'GET') {
        const found = store.get(id);
        return found
          ? new Response(JSON.stringify(found), { status: 200 })
          : new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }
      if (method === 'DELETE') {
        store.delete(id);
        return new Response(JSON.stringify({ deleted: true, id }), { status: 200 });
      }
    }

    return new Response(JSON.stringify({ error: `Unhandled ${method} ${input}` }), { status: 404 });
  });

  vi.stubGlobal('fetch', fetchMock);
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  });

  return { fetchMock, writeText, store };
}

describe('Ask WB2 No-LLM, Right-Rail Drawer & Conversation History', () => {
  it('displays No-LLM freshness, Refresh/Sync CTA, all 6 benchmark chips with 1-click copy, and expands drawer', async () => {
    const { fetchMock, writeText } = createConversationFixtures();
    const queryClient = createTestQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <AskWb2RightRailWidget />
        <AskWb2Drawer />
      </AppProviders>,
    );

    expect(screen.getByText('No-LLM')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('Reconnect')).toBeInTheDocument();
    });

    for (const chip of ASK_WB2_BENCHMARK_QUESTIONS) {
      expect(
        screen.getByRole('button', { name: `Copy benchmark question: ${chip.label}` }),
      ).toBeInTheDocument();
    }

    fireEvent.click(
      screen.getByRole('button', {
        name: `Copy benchmark question: ${ASK_WB2_BENCHMARK_QUESTIONS[0]!.label}`,
      }),
    );
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(ASK_WB2_BENCHMARK_QUESTIONS[0]!.prompt);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Refresh / Sync' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Expand Ask WB2 Conversation drawer/i }));
    expect(await screen.findByTestId('ask-wb2-drawer')).toBeInTheDocument();
  });

  it('lists Conversations, shows 10-message context window, copies Markdown, deletes single, and clears all', async () => {
    const { writeText } = createConversationFixtures();
    const queryClient = createTestQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <AskWb2View />
      </AppProviders>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Ask WB2' })).toBeInTheDocument();
    expect(screen.getByText('No-LLM Mode')).toBeInTheDocument();

    // Context window capped at last 10 of 12 messages
    const ctxIndicator = await screen.findByTestId('conversation-context-window');
    expect(ctxIndicator).toHaveTextContent('Context window: last 10 of 12 messages');

    // Copy Markdown
    fireEvent.click(screen.getByRole('button', { name: 'Copy Markdown' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining('# Bench & Sleep Thread'),
      );
    });

    // Delete single Conversation
    fireEvent.click(screen.getByRole('button', { name: 'Delete Conversation Cardio Balance' }));
    await waitFor(() => {
      expect(screen.queryByText('Cardio Balance')).not.toBeInTheDocument();
    });

    // Clear all Conversations
    fireEvent.click(screen.getByRole('button', { name: 'Clear All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Clear All' }));
    await waitFor(() => {
      expect(screen.getByText(/No saved Conversations yet/i)).toBeInTheDocument();
    });
  });

  it('streams live Ask WB2 answers, renders partial-source notice, snapshot fallback, and collapsible Data used provenance', async () => {
    const { store, fetchMock: baseFetch } = createConversationFixtures();
    const encoder = new TextEncoder();

    const streamSseBody = () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          const savedMsg = {
            id: 'm-stream-assistant',
            conversationId: 'conv-1',
            role: 'assistant' as const,
            content: 'Bench is trending up (+10 lb). Google Health needs reconnect.',
            metadata: {
              queries: ['exercise-progress' as const, 'recovery' as const],
              windowRange: '7D' as const,
              partialSource: true,
              provider: 'ollama',
              model: 'llama3:8b',
              mode: 'snapshot-fallback' as const,
              fallbackReason: 'Model does not support tool calling.',
              sources: {
                fitbod: { state: 'connected' as const, lastSyncedAt: '2026-12-20T12:20:00.000Z', freshnessLabel: '10m ago' },
                'google-health': { state: 'needs-reconnect' as const, lastSyncedAt: null, freshnessLabel: 'Never synced' },
              },
            },
            createdAt: '2026-12-20T12:30:00.000Z',
          };
          store.get('conv-1')!.messages.push(savedMsg);

          const frames = [
            `data: ${JSON.stringify({ type: 'start', conversationId: 'conv-1', userMessageId: 'u-1', provider: 'ollama', model: 'llama3:8b', partialSource: true, warnings: ['Google Health needs reconnect'] })}\n\n`,
            `data: ${JSON.stringify({ type: 'tool_start', callId: 'c1', tool: 'exercise-progress', args: { exercise: 'bench' } })}\n\n`,
            `data: ${JSON.stringify({ type: 'tool_result', callId: 'c1', tool: 'exercise-progress', ok: true, summary: 'exercise-progress · 7D' })}\n\n`,
            `data: ${JSON.stringify({ type: 'fallback', mode: 'snapshot-fallback', reason: 'Model does not support tool calling.' })}\n\n`,
            `data: ${JSON.stringify({ type: 'delta', text: 'Bench is trending up (+10 lb). ' })}\n\n`,
            `data: ${JSON.stringify({ type: 'done', conversationId: 'conv-1', message: savedMsg })}\n\n`,
          ];
          for (const frame of frames) {
            controller.enqueue(encoder.encode(frame));
          }
          controller.close();
        },
      });

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/llm/settings') {
        return new Response(
          JSON.stringify({
            activeProvider: 'ollama',
            activeModel: 'llama3:8b',
            ready: true,
            notReadyReason: null,
            allowLanHttp: false,
            ollama: { baseUrl: 'http://localhost:11434', model: 'llama3:8b' },
            gemini: { model: 'gemini-2.5-flash', key: { provider: 'gemini', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
            anthropic: { model: 'claude-sonnet-4-20250514', key: { provider: 'anthropic', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
            openai: { model: 'gpt-4o-mini', key: { provider: 'openai', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
            openaiCompatible: { baseUrl: '', model: '', key: { provider: 'openai-compatible', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false } },
            updatedAt: '2026-12-20T12:00:00.000Z',
          }),
          { status: 200 },
        );
      }
      if (input === '/api/ask/stream' && init?.method === 'POST') {
        return new Response(streamSseBody(), {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return baseFetch(input, init);
    });
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AskWb2View />
      </AppProviders>,
    );

    expect(await screen.findByTestId('partial-source-notice')).toBeInTheDocument();
    expect(screen.getByText(/ollama · llama3:8b/i)).toBeInTheDocument();

    // Direct-ask benchmark chip streams response
    fireEvent.click(
      screen.getByRole('button', {
        name: `Ask prompt: ${ASK_WB2_BENCHMARK_QUESTIONS[0]!.label}`,
      }),
    );

    await waitFor(() => {
      expect(
        screen.getAllByText(/Bench is trending up \(\+10 lb\)\. Google Health needs reconnect\./i)
          .length,
      ).toBeGreaterThanOrEqual(1);
    });

    // Collapsible Data used provenance is collapsed by default and reveals details on click
    const disclosures = screen.getAllByTestId('provenance-disclosure');
    const latestDisclosure = disclosures.at(-1) as HTMLDetailsElement;
    expect(latestDisclosure.open).toBe(false);
    fireEvent.click(latestDisclosure.querySelector('summary')!);
    expect(latestDisclosure).toHaveTextContent('exercise-progress, recovery');
    expect(latestDisclosure).toHaveTextContent('ollama / llama3:8b');
    expect(latestDisclosure).toHaveTextContent('Snapshot fallback');
  });

  it.each([
    { label: 'AskWb2RightRailWidget', renderTarget: () => <AskWb2RightRailWidget /> },
    { label: 'NoLlmPanel', renderTarget: () => <NoLlmPanel /> },
  ])(
    'invalidates all 7 synced query key roots when Refresh / Sync runs from $label',
    async ({ renderTarget }) => {
      const { fetchMock } = createConversationFixtures();
      const queryClient = createTestQueryClient();

      const inactiveSyncedKeys = [
        wb2Keys.dashboard('7D'),
        wb2Keys.feed({ range: '7D', source: 'all' }),
        wb2Keys.workoutDetail('w-1'),
        wb2Keys.activityDetail('a-1'),
        wb2Keys.personalRecords({ range: '7D' }),
        wb2Keys.biometrics('7D'),
      ] as const;

      queryClient.setQueryData(wb2Keys.health(), {
        status: 'ok',
        service: 'wb2-server',
        version: '0.1.0',
        timestamp: DEFAULT_TEST_NOW_ISO,
        sources: [],
      });
      for (const key of inactiveSyncedKeys) {
        queryClient.setQueryData(key, { seeded: true });
      }

      for (const key of [wb2Keys.health(), ...inactiveSyncedKeys]) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(false);
      }

      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

      render(<AppProviders queryClient={queryClient}>{renderTarget()}</AppProviders>);

      fireEvent.click(screen.getByRole('button', { name: 'Refresh / Sync' }));

      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/sync',
          expect.objectContaining({ method: 'POST' }),
        );
      });
      await waitFor(() => {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: wb2Keys.dashboards() });
      });

      const expectedRoots = [
        wb2Keys.health(),
        wb2Keys.dashboards(),
        wb2Keys.feeds(),
        wb2Keys.workoutDetails(),
        wb2Keys.activityDetails(),
        wb2Keys.personalRecordsAll(),
        wb2Keys.biometricsAll(),
      ];
      for (const root of expectedRoots) {
        expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: root });
      }
      for (const key of inactiveSyncedKeys) {
        expect(queryClient.getQueryState(key)?.isInvalidated).toBe(true);
      }
    },
  );
});
