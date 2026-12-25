import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getDefaultAppSettings } from '@wb2/core/domain';
import type { AppSettings, LlmSettingsResponse, UpdateAppSettingsInput } from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/AppShell.js';
import { AppProviders, createTestQueryClient } from '../app/providers.js';
import { DEFAULT_TEST_NOW_ISO, DEFAULT_TEST_NOW_MS } from '../test/setup.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function createMockBackend(initial?: Partial<AppSettings>) {
  let state: AppSettings = {
    ...getDefaultAppSettings('2026-12-15T12:00:00.000Z'),
    ...initial,
    targets: {
      ...getDefaultAppSettings('2026-12-15T12:00:00.000Z').targets,
      ...(initial?.targets ?? {}),
    },
  };

  const putBodies: UpdateAppSettingsInput[] = [];

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    if (input === '/api/health') {
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wb2-server',
          version: '0.1.0',
          timestamp: '2026-12-15T12:00:00.000Z',
          sources: [],
        }),
        { status: 200 },
      );
    }

    if (input === '/api/settings' && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify(state), { status: 200 });
    }

    if (input === '/api/settings' && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body)) as UpdateAppSettingsInput;
      putBodies.push(body);
      state = {
        ...state,
        ...(body.unitSystem ? { unitSystem: body.unitSystem } : {}),
        ...(body.themePalette ? { themePalette: body.themePalette } : {}),
        ...(body.themeMode ? { themeMode: body.themeMode } : {}),
        ...(body.timeRange ? { timeRange: body.timeRange } : {}),
        targets: {
          ...state.targets,
          ...(body.targets ?? {}),
        },
        updatedAt: new Date(DEFAULT_TEST_NOW_MS + putBodies.length * 1000).toISOString(),
      };
      return new Response(JSON.stringify(state), { status: 200 });
    }

    return new Response('Not Found', { status: 404 });
  });

  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, putBodies, getState: () => state };
}

describe('SettingsView', () => {
  it('hydrates targets from SQLite API, converts target weight to SI kg on save, and persists changes', async () => {
    const backend = createMockBackend({
      unitSystem: 'imperial',
      targets: {
        workoutsPerWeek: 4,
        dailySteps: 10000,
        weeklyAzm: 150,
        sleepSec: 28800,
        weightKg: 80,
        bodyFatPct: 16,
        dailyCaloriesKcal: 2300,
      },
    });

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    await waitFor(() => {
      expect(screen.getByLabelText(/Target Weight \(lb\)/i)).toHaveValue(176.4);
    });

    fireEvent.change(screen.getByLabelText(/Daily Steps/i), { target: { value: '12500' } });
    fireEvent.change(screen.getByLabelText(/Target Weight \(lb\)/i), { target: { value: '180' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Targets/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Targets saved to local SQLite/i);
    });

    const lastPut = backend.putBodies.at(-1);
    expect(lastPut?.targets?.dailySteps).toBe(12500);
    expect(lastPut?.targets?.weightKg).toBeCloseTo(81.647, 2);
  });

  it('switches unit system and theme preferences via PUT /api/settings', async () => {
    const backend = createMockBackend();
    const queryClient = createTestQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Metric (kg / km)' }));

    await waitFor(() => {
      expect(backend.getState().unitSystem).toBe('metric');
    });

    expect(screen.getByLabelText(/Target Weight \(kg\)/i)).toBeInTheDocument();
  });

  it('shows validation alert for out-of-range target inputs without calling API', async () => {
    const backend = createMockBackend();
    const queryClient = createTestQueryClient();

    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    const stepsInput = await screen.findByLabelText(/Daily Steps/i);
    fireEvent.change(stepsInput, { target: { value: '-50' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Targets/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/Daily steps must be a whole number/i);
    expect(backend.putBodies).toHaveLength(0);
  });

  it('retains user draft and shows error alert when PUT /api/settings fails', async () => {
    const hydratedSettings: AppSettings = {
      ...getDefaultAppSettings('2026-12-15T12:00:00.000Z'),
      targets: {
        ...getDefaultAppSettings('2026-12-15T12:00:00.000Z').targets,
        dailySteps: 9500,
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        if (input === '/api/settings' && init?.method === 'PUT') {
          return new Response(JSON.stringify({ error: 'Disk full' }), { status: 500 });
        }
        if (input === '/api/settings') {
          return new Response(JSON.stringify(hydratedSettings), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'wb2-server',
            version: '0.1.0',
            timestamp: '2026-12-15T12:00:00.000Z',
            sources: [],
          }),
          { status: 200 },
        );
      }),
    );

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await waitFor(() => {
      expect(screen.getByLabelText(/Daily Steps/i)).toHaveValue(9500);
    });

    fireEvent.change(screen.getByLabelText(/Daily Steps/i), { target: { value: '14000' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Targets/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/WB2 API request failed \(500\)/i);
    });
    expect(screen.getByLabelText(/Daily Steps/i)).toHaveValue(14000);
  });

  it('displays Google Health connection panel with expiry badge, Sync Now, and Disconnect actions', async () => {
    const nowIso = DEFAULT_TEST_NOW_ISO;
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 10 * 60 * 60 * 1000).toISOString();
    let googleState: 'connected' | 'disconnected' = 'connected';

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/settings') {
        return new Response(
          JSON.stringify(getDefaultAppSettings('2026-12-15T12:00:00.000Z')),
          { status: 200 },
        );
      }
      if (input === '/api/sync/google-health' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            source: 'google-health',
            mode: 'incremental',
            status: {
              source: 'google-health',
              label: 'Google Health',
              state: 'connected',
              lastSyncedAt: nowIso,
              refreshTokenExpiresAt: soonIso,
              expiringSoon: true,
              detail: 'Synced',
              oauthConfigured: true,
            },
            counts: { dailyMetrics: 1, sleepSessions: 0, activities: 0, bodyMeasurements: 0 },
          }),
          { status: 200 },
        );
      }
      if (input === '/auth/google/disconnect' && init?.method === 'POST') {
        googleState = 'disconnected';
        return new Response(
          JSON.stringify({
            source: 'google-health',
            label: 'Google Health',
            state: 'disconnected',
            lastSyncedAt: nowIso,
            detail: 'Not connected yet',
            oauthConfigured: true,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wb2-server',
          version: '0.1.0',
          timestamp: nowIso,
          sources: [
            {
              source: 'google-health',
              label: 'Google Health',
              state: googleState,
              lastSyncedAt: nowIso,
              refreshTokenExpiresAt: googleState === 'connected' ? soonIso : null,
              expiringSoon: googleState === 'connected',
              detail: googleState === 'connected' ? 'Synced' : 'Not connected yet',
              oauthConfigured: true,
            },
          ],
        }),
        { status: 200 },
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

    expect(await screen.findByText(/Expires in ≤ 24h/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sync Google Health' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync/google-health',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Google Health' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/auth/google/disconnect',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    expect(await screen.findByRole('link', { name: /Connect Google Health/i })).toHaveAttribute(
      'href',
      '/auth/google/start?returnTo=%2F%3Fnav%3Dsettings',
    );
  });

  it('displays Fitbod MCP panel with Full History Backfill, Sync Now, and Disconnect actions', async () => {
    const nowIso = DEFAULT_TEST_NOW_ISO;
    const soonIso = new Date(DEFAULT_TEST_NOW_MS + 8 * 60 * 60 * 1000).toISOString();
    let fitbodState: 'connected' | 'disconnected' = 'connected';

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/settings') {
        return new Response(
          JSON.stringify(getDefaultAppSettings('2026-12-18T12:00:00.000Z')),
          { status: 200 },
        );
      }
      if (input === '/api/sync/fitbod' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            source: 'fitbod',
            mode: 'full',
            status: {
              source: 'fitbod',
              label: 'Fitbod MCP',
              state: 'connected',
              lastSyncedAt: nowIso,
              refreshTokenExpiresAt: soonIso,
              expiringSoon: true,
              detail: 'Synced',
              oauthConfigured: true,
            },
            counts: {
              dailyMetrics: 0,
              sleepSessions: 0,
              activities: 0,
              bodyMeasurements: 0,
              workouts: 24,
              workoutSets: 280,
            },
          }),
          { status: 200 },
        );
      }
      if (input === '/auth/fitbod/disconnect' && init?.method === 'POST') {
        fitbodState = 'disconnected';
        return new Response(
          JSON.stringify({
            source: 'fitbod',
            label: 'Fitbod MCP',
            state: 'disconnected',
            lastSyncedAt: nowIso,
            detail: 'Not connected yet',
            oauthConfigured: true,
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wb2-server',
          version: '0.1.0',
          timestamp: nowIso,
          sources: [
            {
              source: 'fitbod',
              label: 'Fitbod MCP',
              state: fitbodState,
              lastSyncedAt: nowIso,
              refreshTokenExpiresAt: fitbodState === 'connected' ? soonIso : null,
              expiringSoon: fitbodState === 'connected',
              detail: fitbodState === 'connected' ? 'Synced' : 'Not connected yet',
              oauthConfigured: true,
            },
          ],
        }),
        { status: 200 },
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const fullBackfillBtn = await screen.findByRole('button', {
      name: 'Full History Backfill Fitbod MCP',
    });

    fireEvent.click(fullBackfillBtn);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/sync/fitbod',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ mode: 'full' }),
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Fitbod MCP' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/auth/fitbod/disconnect',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    expect(await screen.findByRole('link', { name: /Connect Fitbod MCP/i })).toHaveAttribute(
      'href',
      '/auth/fitbod/start?returnTo=%2F%3Fnav%3Dsettings',
    );
  });

  it('discovers Ollama models, saves write-only BYO keys with privacy notice, clears key, and tests connection', async () => {
    let llmState: LlmSettingsResponse = {
      activeProvider: 'none',
      activeModel: null,
      ready: false,
      notReadyReason: 'No in-app LLM provider selected.',
      allowLanHttp: false,
      ollama: { baseUrl: 'http://localhost:11434', model: '' },
      gemini: {
        model: 'gemini-2.5-flash',
        key: {
          provider: 'gemini',
          configured: false,
          source: 'none',
          hasEnvKey: false,
          hasSavedKey: false,
        },
      },
      anthropic: {
        model: 'claude-sonnet-4-20250514',
        key: {
          provider: 'anthropic',
          configured: false,
          source: 'none',
          hasEnvKey: false,
          hasSavedKey: false,
        },
      },
      openai: {
        model: 'gpt-4o-mini',
        key: {
          provider: 'openai',
          configured: false,
          source: 'none',
          hasEnvKey: false,
          hasSavedKey: false,
        },
      },
      openaiCompatible: {
        baseUrl: '',
        model: '',
        key: {
          provider: 'openai-compatible',
          configured: false,
          source: 'none',
          hasEnvKey: false,
          hasSavedKey: false,
        },
      },
      updatedAt: '2026-12-22T10:00:00.000Z',
    };

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      if (input === '/api/health') {
        return new Response(
          JSON.stringify({
            status: 'ok',
            service: 'wb2-server',
            version: '0.1.0',
            timestamp: '2026-12-22T10:00:00.000Z',
            sources: [],
          }),
          { status: 200 },
        );
      }
      if (input === '/api/settings') {
        return new Response(JSON.stringify(getDefaultAppSettings('2026-12-22T10:00:00.000Z')), {
          status: 200,
        });
      }
      if (input === '/api/llm/settings' && method === 'GET') {
        return new Response(JSON.stringify(llmState), { status: 200 });
      }
      if (input.startsWith('/api/llm/ollama/models')) {
        return new Response(
          JSON.stringify({
            baseUrl: 'http://localhost:11434',
            reachable: true,
            models: [{ name: 'qwen2.5:7b', parameterSize: '7B' }],
            error: null,
          }),
          { status: 200 },
        );
      }
      if (input === '/api/llm/settings' && method === 'PUT') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          activeProvider?: 'none' | 'ollama' | 'gemini';
          ollama?: { baseUrl?: string; model?: string };
          gemini?: { model?: string; apiKey?: string | null };
        };
        if (body.activeProvider === 'ollama') {
          llmState = {
            ...llmState,
            activeProvider: 'ollama',
            activeModel: body.ollama?.model ?? null,
            ready: Boolean(body.ollama?.model),
            ollama: {
              baseUrl: body.ollama?.baseUrl ?? llmState.ollama.baseUrl,
              model: body.ollama?.model ?? llmState.ollama.model,
            },
            updatedAt: '2026-12-22T10:01:00.000Z',
          };
        } else if (body.activeProvider === 'gemini') {
          const savedKey = Boolean(body.gemini?.apiKey) || llmState.gemini.key.hasSavedKey;
          llmState = {
            ...llmState,
            activeProvider: 'gemini',
            activeModel: body.gemini?.model ?? llmState.gemini.model,
            ready: savedKey,
            gemini: {
              model: body.gemini?.model ?? llmState.gemini.model,
              key: {
                provider: 'gemini',
                configured: savedKey,
                source: savedKey ? 'saved' : 'none',
                hasEnvKey: false,
                hasSavedKey: savedKey,
              },
            },
            updatedAt: '2026-12-22T10:02:00.000Z',
          };
        }
        return new Response(JSON.stringify(llmState), { status: 200 });
      }
      if (input === '/api/llm/settings/api-key/gemini' && method === 'DELETE') {
        llmState = {
          ...llmState,
          ready: false,
          gemini: {
            ...llmState.gemini,
            key: {
              provider: 'gemini',
              configured: false,
              source: 'none',
              hasEnvKey: false,
              hasSavedKey: false,
            },
          },
          updatedAt: '2026-12-22T10:03:00.000Z',
        };
        return new Response(JSON.stringify(llmState), { status: 200 });
      }
      if (input === '/api/llm/test' && method === 'POST') {
        return new Response(
          JSON.stringify({
            ok: true,
            provider: 'gemini',
            model: 'gemini-2.5-flash',
            latencyMs: 42,
            message: 'Connected to Gemini (model: gemini-2.5-flash).',
            toolsHint: 'supported',
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = createTestQueryClient();
    render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByTestId('llm-provider-panel')).toBeInTheDocument();
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(([url]) => url === '/api/llm/settings'),
      ).toBe(true);
    });

    // Switch to Ollama and confirm model discovery
    fireEvent.click(screen.getByRole('button', { name: 'Ollama (Local)' }));
    const ollamaSelect = await screen.findByRole('combobox', { name: 'Ollama model' });
    await waitFor(() => {
      expect(screen.getByRole('option', { name: /qwen2\.5:7b/i })).toBeInTheDocument();
    });
    fireEvent.change(ollamaSelect, { target: { value: 'qwen2.5:7b' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save AI Settings' }));
    await waitFor(() => {
      expect(screen.getByText('Active: ollama (qwen2.5:7b)')).toBeInTheDocument();
    });

    // Switch to Gemini: verify privacy notice, write-only API key clearing, test connection, and clear saved key
    fireEvent.click(screen.getByRole('button', { name: 'Gemini (BYO Key)' }));
    expect(screen.getByText(/never OAuth tokens or unrequested tables/i)).toBeInTheDocument();
    const keyInput = screen.getByLabelText('API key') as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: 'AIzaSyTestSecretKey12345' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save AI Settings' }));
    await waitFor(() => {
      expect(screen.getByText(/Saved locally in SQLite/i)).toBeInTheDocument();
    });
    expect((screen.getByLabelText('API key') as HTMLInputElement).value).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Test Connection' }));
    await waitFor(() => {
      expect(screen.getByText(/Connected to Gemini/i)).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Clear Saved Key' }));
    await waitFor(() => {
      expect(screen.getByText('No API key configured')).toBeInTheDocument();
    });
  });
});
