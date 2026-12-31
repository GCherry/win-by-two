import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { Wb2ApiError, type Wb2Client } from '../api/index.js';
import {
  DEFAULT_SYNC_SOURCES,
  DEFAULT_USER_TARGETS,
  getDefaultAppSettings,
  mergeAppSettings,
  normalizeAppSettings,
} from '../domain/index.js';
import {
  appendConversationMessageMutationOptions,
  clearConversationsMutationOptions,
  clearLlmApiKeyMutationOptions,
  createConversationMutationOptions,
  deleteConversationMutationOptions,
  deleteDedupOverrideMutationOptions,
  disconnectGoogleDriveMutationOptions,
  disconnectSourceMutationOptions,
  exportGoogleSheetsMutationOptions,
  exportXlsxMutationOptions,
  invalidateConversations,
  testLlmConnectionMutationOptions,
  triggerParallelSyncMutationOptions,
  triggerSyncMutationOptions,
  updateLlmSettingsMutationOptions,
  updateSettingsMutationOptions,
  upsertDedupOverrideMutationOptions,
  WB2_DEDUP_QUERY_KEYS,
  WB2_SYNCED_DATA_QUERY_KEYS,
  wb2Keys,
  type Wb2MutationOptions,
} from '../hooks/index.js';
import type {
  AppSettings,
  ConversationDetail,
  LlmSettingsResponse,
  SyncSourceStatus,
} from '../types/index.js';

const PINNED_NOW_ISO = '2026-12-27T12:00:00.000Z';

function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createMockClient(overrides: Partial<Wb2Client> = {}): Wb2Client {
  return overrides as Wb2Client;
}

function runMutation<TData, TVariables, TContext, TError>(
  queryClient: QueryClient,
  options: Wb2MutationOptions<TData, TVariables, TContext, TError>,
  variables: TVariables,
): Promise<TData> {
  return queryClient.getMutationCache().build(queryClient, options).execute(variables);
}

function seedAllKeys(queryClient: QueryClient) {
  const syncedKeys = [
    wb2Keys.health(),
    wb2Keys.dashboard('7D'),
    wb2Keys.feed({ range: '7D', source: 'all' }),
    wb2Keys.workoutDetail('w-1'),
    wb2Keys.activityDetail('a-1'),
    wb2Keys.personalRecords({ range: '7D' }),
    wb2Keys.biometrics('7D'),
    wb2Keys.backups(),
    wb2Keys.pelotonStatus(),
  ] as const;

  const unrelatedKeys = [
    wb2Keys.settings(),
    wb2Keys.conversations(),
    wb2Keys.conversation('c-1'),
    wb2Keys.llmSettings(),
    wb2Keys.googleDriveExportStatus(),
  ] as const;

  for (const key of [...syncedKeys, ...unrelatedKeys]) {
    queryClient.setQueryData(key, { seeded: true });
  }
  return { syncedKeys, unrelatedKeys };
}

function makeLlmSettings(activeProvider: LlmSettingsResponse['activeProvider']): LlmSettingsResponse {
  return {
    activeProvider,
    activeModel: activeProvider === 'ollama' ? 'qwen2.5' : null,
    ready: activeProvider === 'ollama',
    notReadyReason: activeProvider === 'none' ? 'No provider configured' : null,
    allowLanHttp: false,
    ollama: { baseUrl: 'http://127.0.0.1:11434', model: 'qwen2.5' },
    gemini: {
      model: 'gemini-2.5-flash',
      key: { provider: 'gemini', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false },
    },
    anthropic: {
      model: 'claude-sonnet-4-20250514',
      key: { provider: 'anthropic', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false },
    },
    openai: {
      model: 'gpt-4o-mini',
      key: { provider: 'openai', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false },
    },
    openaiCompatible: {
      baseUrl: '',
      model: '',
      key: { provider: 'openai-compatible', configured: false, source: 'none', hasEnvKey: false, hasSavedKey: false },
    },
    updatedAt: PINNED_NOW_ISO,
  };
}

describe('@wb2/core/domain defaults and settings helpers', () => {
  it('exports frozen disconnected DEFAULT_SYNC_SOURCES', () => {
    expect(Object.isFrozen(DEFAULT_SYNC_SOURCES)).toBe(true);
    expect(DEFAULT_SYNC_SOURCES.map((source) => source.source)).toEqual(['fitbod', 'google-health']);
    for (const source of DEFAULT_SYNC_SOURCES) {
      expect(Object.isFrozen(source)).toBe(true);
      expect(source.state).toBe('disconnected');
      expect(source.lastSyncedAt).toBeNull();
      expect(source.detail).toBe('Not connected yet');
    }
  });

  it('normalizes missing settings with empty updatedAt and merges patches preserving server updatedAt', () => {
    const emptyNormalized = normalizeAppSettings(undefined);
    expect(emptyNormalized.updatedAt).toBe('');
    expect(emptyNormalized.targets).toEqual(DEFAULT_USER_TARGETS);

    const partialNormalized = normalizeAppSettings({
      unitSystem: 'metric',
      targets: { ...DEFAULT_USER_TARGETS, dailySteps: 12000 },
    });
    expect(partialNormalized.unitSystem).toBe('metric');
    expect(partialNormalized.themePalette).toBe('mint-gold-black');
    expect(partialNormalized.targets.dailySteps).toBe(12000);
    expect(partialNormalized.updatedAt).toBe('');

    const current = getDefaultAppSettings(PINNED_NOW_ISO);
    const merged = mergeAppSettings(current, {
      themeMode: 'light',
      targets: { workoutsPerWeek: 5 },
    });
    expect(merged.themeMode).toBe('light');
    expect(merged.targets.workoutsPerWeek).toBe(5);
    expect(merged.targets.dailySteps).toBe(DEFAULT_USER_TARGETS.dailySteps);
    expect(merged.updatedAt).toBe(PINNED_NOW_ISO);
  });
});

describe('@wb2/core/hooks deepened mutation option builders', () => {
  it('invalidates all 9 synced roots on success and error for sync and disconnect mutations without touching unrelated keys', async () => {
    expect(WB2_SYNCED_DATA_QUERY_KEYS).toHaveLength(9);

    const cases = [
      {
        name: 'triggerSync (success)',
        shouldFail: false,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            triggerSyncMutationOptions(
              createMockClient({
                triggerSync: vi.fn(async () => ({
                  source: 'fitbod' as const,
                  mode: 'incremental' as const,
                  status: DEFAULT_SYNC_SOURCES[0]!,
                  counts: {},
                })),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.biometrics('7D'))?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            'fitbod',
          ),
      },
      {
        name: 'triggerSync (error)',
        shouldFail: true,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            triggerSyncMutationOptions(
              createMockClient({
                triggerSync: vi.fn(async () => {
                  throw new Error('sync boom');
                }),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.feed({ range: '7D', source: 'all' }))?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            { source: 'fitbod', mode: 'full' },
          ),
      },
      {
        name: 'triggerParallelSync (success)',
        shouldFail: false,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            triggerParallelSyncMutationOptions(
              createMockClient({
                triggerParallelSync: vi.fn(async () => ({
                  triggeredAt: PINNED_NOW_ISO,
                  onlyStale: false,
                  results: {},
                })),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.personalRecords({ range: '7D' }))?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            undefined,
          ),
      },
      {
        name: 'triggerParallelSync (error)',
        shouldFail: true,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            triggerParallelSyncMutationOptions(
              createMockClient({
                triggerParallelSync: vi.fn(async () => {
                  throw new Error('parallel boom');
                }),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.workoutDetail('w-1'))?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            { onlyStale: true },
          ),
      },
      {
        name: 'disconnectSource (success)',
        shouldFail: false,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            disconnectSourceMutationOptions(
              createMockClient({
                disconnectSource: vi.fn(async (): Promise<SyncSourceStatus> => DEFAULT_SYNC_SOURCES[1]!),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.activityDetail('a-1'))?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            'google-health',
          ),
      },
      {
        name: 'disconnectSource (error)',
        shouldFail: true,
        exec: (qc: QueryClient, events: string[]) =>
          runMutation(
            qc,
            disconnectSourceMutationOptions(
              createMockClient({
                disconnectSource: vi.fn(async () => {
                  throw new Error('disconnect boom');
                }),
              }),
              qc,
              {
                onSettled: () => {
                  expect(qc.getQueryState(wb2Keys.health())?.isInvalidated).toBe(true);
                  events.push('caller-settled');
                },
              },
            ),
            'google-health',
          ),
      },
    ];

    for (const testCase of cases) {
      const qc = createTestQueryClient();
      const { syncedKeys, unrelatedKeys } = seedAllKeys(qc);
      const events: string[] = [];

      if (testCase.shouldFail) {
        await expect(testCase.exec(qc, events)).rejects.toThrow();
      } else {
        await testCase.exec(qc, events);
      }

      for (const key of syncedKeys) {
        expect(qc.getQueryState(key)?.isInvalidated, `${testCase.name}: ${JSON.stringify(key)}`).toBe(true);
      }
      for (const key of unrelatedKeys) {
        expect(qc.getQueryState(key)?.isInvalidated, `${testCase.name}: ${JSON.stringify(key)}`).toBe(false);
      }
      expect(events).toEqual(['caller-settled']);
    }
  });

  it('invalidates all 4 dedup roots on success only and composes caller callbacks', async () => {
    expect(WB2_DEDUP_QUERY_KEYS).toHaveLength(4);
    const dedupInput = {
      primaryRecordId: 'fitbod:1',
      secondaryRecordId: 'google-health:1',
      action: 'keep-both' as const,
    };

    const okClient = createMockClient({
      upsertDedupOverride: vi.fn(async () => ({
        override: {
          id: 'ovr-1',
          primaryRecordId: 'fitbod:1',
          secondaryRecordId: 'google-health:1',
          action: 'keep-both' as const,
          createdAt: PINNED_NOW_ISO,
        },
        group: {
          groupId: 'grp-1',
          primaryRecordId: 'fitbod:1',
          primarySource: 'fitbod' as const,
          reason: 'overlap' as const,
          memberIds: ['fitbod:1', 'google-health:1'],
          duplicateIds: [],
          override: {
            id: 'ovr-1',
            primaryRecordId: 'fitbod:1',
            secondaryRecordId: 'google-health:1',
            action: 'keep-both' as const,
            createdAt: PINNED_NOW_ISO,
          },
        },
      })),
      deleteDedupOverride: vi.fn(async () => ({ deleted: true, id: 'ovr-1' })),
    });

    for (const op of ['upsert', 'delete'] as const) {
      const qc = createTestQueryClient();
      const { unrelatedKeys } = seedAllKeys(qc);
      const events: string[] = [];

      if (op === 'upsert') {
        await runMutation(
          qc,
          upsertDedupOverrideMutationOptions(okClient, qc, {
            onSuccess: () => {
              expect(qc.getQueryState(wb2Keys.feed({ range: '7D', source: 'all' }))?.isInvalidated).toBe(true);
              events.push('caller-success');
            },
          }),
          dedupInput,
        );
      } else {
        await runMutation(
          qc,
          deleteDedupOverrideMutationOptions(okClient, qc, {
            onSuccess: () => {
              expect(qc.getQueryState(wb2Keys.dashboard('7D'))?.isInvalidated).toBe(true);
              events.push('caller-success');
            },
          }),
          'ovr-1',
        );
      }

      for (const key of [
        wb2Keys.feed({ range: '7D', source: 'all' }),
        wb2Keys.dashboard('7D'),
        wb2Keys.workoutDetail('w-1'),
        wb2Keys.activityDetail('a-1'),
      ]) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(true);
      }
      for (const key of [
        wb2Keys.health(),
        wb2Keys.personalRecords({ range: '7D' }),
        wb2Keys.biometrics('7D'),
        ...unrelatedKeys,
      ]) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(false);
      }
      expect(events).toEqual(['caller-success']);
    }

    const failQc = createTestQueryClient();
    seedAllKeys(failQc);
    const failClient = createMockClient({
      upsertDedupOverride: vi.fn(async () => {
        throw new Error('dedup fail');
      }),
      deleteDedupOverride: vi.fn(async () => {
        throw new Error('dedup delete fail');
      }),
    });

    await expect(
      runMutation(failQc, upsertDedupOverrideMutationOptions(failClient, failQc), dedupInput),
    ).rejects.toThrow('dedup fail');
    await expect(
      runMutation(failQc, deleteDedupOverrideMutationOptions(failClient, failQc), 'ovr-1'),
    ).rejects.toThrow('dedup delete fail');

    for (const key of [
      wb2Keys.feed({ range: '7D', source: 'all' }),
      wb2Keys.dashboard('7D'),
      wb2Keys.workoutDetail('w-1'),
      wb2Keys.activityDetail('a-1'),
    ]) {
      expect(failQc.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });

  it('manages Conversation list/detail invalidation and removes deleted detail entries without touching siblings', async () => {
    const createdConv: ConversationDetail = {
      id: 'c-new',
      title: 'New',
      createdAt: PINNED_NOW_ISO,
      updatedAt: PINNED_NOW_ISO,
      messages: [],
    };
    const client = createMockClient({
      createConversation: vi.fn(async () => createdConv),
      appendConversationMessage: vi.fn(async () => ({
        id: 'm-1',
        conversationId: 'c-1',
        role: 'user' as const,
        content: 'Hi',
        metadata: null,
        createdAt: PINNED_NOW_ISO,
      })),
      deleteConversation: vi.fn(async () => ({ deleted: true, id: 'c-1' })),
      clearConversations: vi.fn(async () => ({ deletedCount: 2 })),
    });

    // Create invalidates exact list and created detail only
    const createQc = createTestQueryClient();
    createQc.setQueryData(wb2Keys.conversations(), { conversations: [] });
    createQc.setQueryData(wb2Keys.conversation('c-new'), createdConv);
    createQc.setQueryData(wb2Keys.conversation('c-other'), createdConv);
    const createEvents: string[] = [];
    await runMutation(
      createQc,
      createConversationMutationOptions(client, createQc, {
        onSuccess: () => {
          expect(createQc.getQueryState(wb2Keys.conversations())?.isInvalidated).toBe(true);
          expect(createQc.getQueryState(wb2Keys.conversation('c-new'))?.isInvalidated).toBe(true);
          createEvents.push('created');
        },
      }),
      undefined,
    );
    expect(createQc.getQueryState(wb2Keys.conversation('c-other'))?.isInvalidated).toBe(false);
    expect(createEvents).toEqual(['created']);

    // Append invalidates exact list and target detail only
    const appendQc = createTestQueryClient();
    appendQc.setQueryData(wb2Keys.conversations(), { conversations: [] });
    appendQc.setQueryData(wb2Keys.conversation('c-1'), createdConv);
    appendQc.setQueryData(wb2Keys.conversation('c-2'), createdConv);
    await runMutation(
      appendQc,
      appendConversationMessageMutationOptions(client, appendQc),
      { conversationId: 'c-1', message: { role: 'user', content: 'Hi' } },
    );
    expect(appendQc.getQueryState(wb2Keys.conversations())?.isInvalidated).toBe(true);
    expect(appendQc.getQueryState(wb2Keys.conversation('c-1'))?.isInvalidated).toBe(true);
    expect(appendQc.getQueryState(wb2Keys.conversation('c-2'))?.isInvalidated).toBe(false);

    // Delete cancels & removes deleted detail and exact-invalidates list without touching sibling
    const deleteQc = createTestQueryClient();
    deleteQc.setQueryData(wb2Keys.conversations(), { conversations: [] });
    deleteQc.setQueryData(wb2Keys.conversation('c-1'), createdConv);
    deleteQc.setQueryData(wb2Keys.conversation('c-2'), createdConv);
    const cancelSpy = vi.spyOn(deleteQc, 'cancelQueries');
    const deleteEvents: string[] = [];
    await runMutation(
      deleteQc,
      deleteConversationMutationOptions(client, deleteQc, {
        onSuccess: () => {
          expect(deleteQc.getQueryState(wb2Keys.conversation('c-1'))).toBeUndefined();
          expect(deleteQc.getQueryState(wb2Keys.conversations())?.isInvalidated).toBe(true);
          deleteEvents.push('deleted');
        },
      }),
      'c-1',
    );
    expect(cancelSpy).toHaveBeenCalledWith({ queryKey: wb2Keys.conversation('c-1'), exact: true });
    expect(deleteQc.getQueryState(wb2Keys.conversation('c-1'))).toBeUndefined();
    expect(deleteQc.getQueryState(wb2Keys.conversation('c-2'))?.isInvalidated).toBe(false);
    expect(deleteEvents).toEqual(['deleted']);

    // Clear cancels & removes all detail entries and exact-invalidates list without touching unrelated keys
    const clearQc = createTestQueryClient();
    clearQc.setQueryData(wb2Keys.conversations(), { conversations: [] });
    clearQc.setQueryData(wb2Keys.conversation('c-1'), createdConv);
    clearQc.setQueryData(wb2Keys.conversation('c-2'), createdConv);
    clearQc.setQueryData(wb2Keys.settings(), getDefaultAppSettings(PINNED_NOW_ISO));
    await runMutation(clearQc, clearConversationsMutationOptions(client, clearQc), undefined);
    expect(clearQc.getQueryState(wb2Keys.conversation('c-1'))).toBeUndefined();
    expect(clearQc.getQueryState(wb2Keys.conversation('c-2'))).toBeUndefined();
    expect(clearQc.getQueryState(wb2Keys.conversations())?.isInvalidated).toBe(true);
    expect(clearQc.getQueryState(wb2Keys.settings())?.isInvalidated).toBe(false);

    // Helper without conversationId invalidates conversations prefix
    const helperQc = createTestQueryClient();
    helperQc.setQueryData(wb2Keys.conversations(), { conversations: [] });
    helperQc.setQueryData(wb2Keys.conversation('c-1'), createdConv);
    await invalidateConversations(helperQc);
    expect(helperQc.getQueryState(wb2Keys.conversations())?.isInvalidated).toBe(true);
    expect(helperQc.getQueryState(wb2Keys.conversation('c-1'))?.isInvalidated).toBe(true);
  });

  it('isolates Google Drive invalidation to googleDriveExportStatus and triggers only on reconnect errors for Sheets export', async () => {
    for (const shouldFail of [false, true]) {
      const qc = createTestQueryClient();
      const { syncedKeys } = seedAllKeys(qc);
      const client = createMockClient({
        disconnectGoogleDrive: vi.fn(async () => {
          if (shouldFail) {
            throw new Error('drive error');
          }
          return {
            source: 'google-drive' as const,
            label: 'Google Drive',
            state: 'disconnected' as const,
            oauthConfigured: true,
            refreshTokenExpiresAt: null,
            expiringSoon: false,
            detail: 'Not connected yet',
          };
        }),
      });

      if (shouldFail) {
        await expect(
          runMutation(qc, disconnectGoogleDriveMutationOptions(client, qc), undefined),
        ).rejects.toThrow('drive error');
      } else {
        await runMutation(qc, disconnectGoogleDriveMutationOptions(client, qc), undefined);
      }

      expect(qc.getQueryState(wb2Keys.googleDriveExportStatus())?.isInvalidated).toBe(true);
      for (const key of syncedKeys) {
        expect(qc.getQueryState(key)?.isInvalidated).toBe(false);
      }
    }

    const req = { preset: 'full' as const, range: '7D' as const };
    // Success -> does not invalidate drive status
    const okQc = createTestQueryClient();
    seedAllKeys(okQc);
    await runMutation(
      okQc,
      exportGoogleSheetsMutationOptions(
        createMockClient({
          exportGoogleSheets: vi.fn(async () => ({
            fileId: 'id-1',
            fileName: 'Report',
            webViewLink: 'https://docs.google.com/spreadsheets/d/id-1/edit',
            exportedAt: PINNED_NOW_ISO,
            tabs: ['summary'],
            rangeLabel: '7D',
          })),
        }),
        okQc,
      ),
      req,
    );
    expect(okQc.getQueryState(wb2Keys.googleDriveExportStatus())?.isInvalidated).toBe(false);

    // requiresReconnect: false -> does not invalidate
    const nonReconnectQc = createTestQueryClient();
    seedAllKeys(nonReconnectQc);
    await expect(
      runMutation(
        nonReconnectQc,
        exportGoogleSheetsMutationOptions(
          createMockClient({
            exportGoogleSheets: vi.fn(async () => {
              throw new Wb2ApiError(403, '/api/export/google-sheets', 'API disabled', {
                code: 'drive_api_disabled',
                requiresReconnect: false,
              });
            }),
          }),
          nonReconnectQc,
        ),
        req,
      ),
    ).rejects.toThrow(Wb2ApiError);
    expect(nonReconnectQc.getQueryState(wb2Keys.googleDriveExportStatus())?.isInvalidated).toBe(false);

    // requiresReconnect: true -> invalidates drive status only
    const reconnectQc = createTestQueryClient();
    const { syncedKeys } = seedAllKeys(reconnectQc);
    await expect(
      runMutation(
        reconnectQc,
        exportGoogleSheetsMutationOptions(
          createMockClient({
            exportGoogleSheets: vi.fn(async () => {
              throw new Wb2ApiError(401, '/api/export/google-sheets', 'Expired', {
                code: 'token_expired',
                requiresReconnect: true,
              });
            }),
          }),
          reconnectQc,
        ),
        req,
      ),
    ).rejects.toThrow(Wb2ApiError);
    expect(reconnectQc.getQueryState(wb2Keys.googleDriveExportStatus())?.isInvalidated).toBe(true);
    for (const key of syncedKeys) {
      expect(reconnectQc.getQueryState(key)?.isInvalidated).toBe(false);
    }
  });

  it('updates llmSettings cache before caller onSuccess and keeps testLlmConnection and exportXlsx cache-neutral', async () => {
    const updatedOllama = makeLlmSettings('ollama');
    const updatedNone = makeLlmSettings('none');
    const client = createMockClient({
      updateLlmSettings: vi.fn(async () => updatedOllama),
      clearLlmApiKey: vi.fn(async () => updatedNone),
      testLlmConnection: vi.fn(async () => ({
        ok: true,
        provider: 'ollama' as const,
        model: 'qwen2.5',
        latencyMs: 12,
        message: 'Connected',
      })),
      exportXlsx: vi.fn(async () => ({
        bytes: new Uint8Array([1, 2, 3]),
        filename: 'report.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      })),
    });

    const qc = createTestQueryClient();
    const events: string[] = [];

    await runMutation(
      qc,
      updateLlmSettingsMutationOptions(client, qc, {
        onSuccess: (data) => {
          expect(qc.getQueryData(wb2Keys.llmSettings())).toEqual(updatedOllama);
          expect(data).toEqual(updatedOllama);
          events.push('updated');
        },
      }),
      { activeProvider: 'ollama' },
    );

    await runMutation(
      qc,
      clearLlmApiKeyMutationOptions(client, qc, {
        onSuccess: (data) => {
          expect(qc.getQueryData(wb2Keys.llmSettings())).toEqual(updatedNone);
          expect(data).toEqual(updatedNone);
          events.push('cleared');
        },
      }),
      'gemini',
    );

    await runMutation(
      qc,
      testLlmConnectionMutationOptions(client, {
        onSuccess: (res) => {
          expect(res.ok).toBe(true);
          events.push('tested');
        },
      }),
      { provider: 'ollama' },
    );

    await runMutation(
      qc,
      exportXlsxMutationOptions(client, {
        onSuccess: (res) => {
          expect(res.filename).toBe('report.xlsx');
          events.push('exported');
        },
      }),
      { preset: 'full', range: '7D' },
    );

    expect(qc.getQueryData(wb2Keys.llmSettings())).toEqual(updatedNone);
    expect(events).toEqual(['updated', 'cleared', 'tested', 'exported']);
  });

  it('handles updateSettings optimistic merge, conditional dashboard invalidation, populated rollback, and empty-cache removal', async () => {
    const initial: AppSettings = {
      ...getDefaultAppSettings('2026-12-20T00:00:00.000Z'),
      themeMode: 'dark',
    };

    // Case 1: theme patch optimistically preserves updatedAt, stores server response, does not invalidate dashboards
    const themeQc = createTestQueryClient();
    themeQc.setQueryData(wb2Keys.settings(), initial);
    themeQc.setQueryData(wb2Keys.dashboard('7D'), { seeded: true });
    let seenOptimisticDuringMutation: AppSettings | undefined;
    const themeServerResult: AppSettings = {
      ...initial,
      themeMode: 'light',
      updatedAt: '2026-12-27T12:01:00.000Z',
    };
    await runMutation(
      themeQc,
      updateSettingsMutationOptions(
        createMockClient({
          updateSettings: vi.fn(async () => {
            seenOptimisticDuringMutation = themeQc.getQueryData<AppSettings>(wb2Keys.settings());
            return themeServerResult;
          }),
        }),
        themeQc,
      ),
      { themeMode: 'light' },
    );
    expect(seenOptimisticDuringMutation?.themeMode).toBe('light');
    expect(seenOptimisticDuringMutation?.updatedAt).toBe('2026-12-20T00:00:00.000Z');
    expect(themeQc.getQueryData(wb2Keys.settings())).toEqual(themeServerResult);
    expect(themeQc.getQueryState(wb2Keys.dashboard('7D'))?.isInvalidated).toBe(false);

    // Case 2: targets patch invalidates dashboards
    const targetsQc = createTestQueryClient();
    targetsQc.setQueryData(wb2Keys.settings(), initial);
    targetsQc.setQueryData(wb2Keys.dashboard('7D'), { seeded: true });
    await runMutation(
      targetsQc,
      updateSettingsMutationOptions(
        createMockClient({
          updateSettings: vi.fn(async () => ({
            ...initial,
            targets: { ...initial.targets, dailySteps: 12000 },
            updatedAt: '2026-12-27T12:02:00.000Z',
          })),
        }),
        targetsQc,
      ),
      { targets: { dailySteps: 12000 } },
    );
    expect(targetsQc.getQueryState(wb2Keys.dashboard('7D'))?.isInvalidated).toBe(true);

    // Case 3: populated cache error restores exact prev before caller onError
    const rollbackQc = createTestQueryClient();
    rollbackQc.setQueryData(wb2Keys.settings(), initial);
    const rollbackEvents: string[] = [];
    await expect(
      runMutation(
        rollbackQc,
        updateSettingsMutationOptions(
          createMockClient({
            updateSettings: vi.fn(async () => {
              throw new Error('save failed');
            }),
          }),
          rollbackQc,
          {
            onError: () => {
              expect(rollbackQc.getQueryData(wb2Keys.settings())).toEqual(initial);
              rollbackEvents.push('caller-error');
            },
          },
        ),
        { unitSystem: 'metric' },
      ),
    ).rejects.toThrow('save failed');
    expect(rollbackQc.getQueryData(wb2Keys.settings())).toEqual(initial);
    expect(rollbackEvents).toEqual(['caller-error']);

    // Case 4: empty cache (prev === undefined) removes settings entry on error so cache is never poisoned
    const emptyQc = createTestQueryClient();
    expect(emptyQc.getQueryState(wb2Keys.settings())).toBeUndefined();
    let seenEmptyOptimistic: AppSettings | undefined;
    const emptyEvents: string[] = [];
    await expect(
      runMutation(
        emptyQc,
        updateSettingsMutationOptions(
          createMockClient({
            updateSettings: vi.fn(async () => {
              seenEmptyOptimistic = emptyQc.getQueryData<AppSettings>(wb2Keys.settings());
              throw new Error('empty save failed');
            }),
          }),
          emptyQc,
          {
            onError: () => {
              expect(emptyQc.getQueryState(wb2Keys.settings())).toBeUndefined();
              emptyEvents.push('caller-empty-error');
            },
          },
        ),
        { unitSystem: 'metric' },
      ),
    ).rejects.toThrow('empty save failed');
    expect(seenEmptyOptimistic?.unitSystem).toBe('metric');
    expect(seenEmptyOptimistic?.updatedAt).toBe('');
    expect(emptyQc.getQueryState(wb2Keys.settings())).toBeUndefined();
    expect(emptyEvents).toEqual(['caller-empty-error']);
  });
});
