import type {
  ActivityDetailResponse,
  AppendConversationMessageInput,
  AppSettings,
  AskWb2StreamEvent,
  AskWb2StreamRequest,
  BiometricsResponse,
  ByoLlmProviderId,
  ClearConversationsResponse,
  ConversationContextWindow,
  ConversationDetail,
  ConversationListResponse,
  ConversationMessage,
  CreateConversationInput,
  DashboardResponse,
  DataSourceId,
  DeleteConversationResponse,
  DeleteDedupOverrideResponse,
  HealthResponse,
  LlmConnectionTestResponse,
  LlmProviderId,
  LlmSettingsResponse,
  OllamaModelsResponse,
  ParallelSyncResponse,
  PersonalRecordsResponse,
  SyncRunResult,
  SyncSourceStatus,
  SyncTriggerMode,
  UnifiedFeedResponse,
  UpdateAppSettingsInput,
  UpdateLlmSettingsInput,
  UpsertDedupOverrideInput,
  UpsertDedupOverrideResponse,
  WorkoutDetailResponse,
} from '../types/index.js';
import { parseSseChunk } from '../domain/index.js';
import {
  authRouteSegment,
  buildBiometricsPath,
  buildDashboardPath,
  buildPersonalRecordsPath,
  buildUnifiedFeedPath,
  type BiometricsQueryParams,
  type DashboardQueryParams,
  type PersonalRecordsParams,
  type UnifiedFeedParams,
} from './paths.js';
import { createBackupClientMethods, type BackupClientMethods } from './backup-client.js';
import { createExportClientMethods, type ExportClientMethods } from './export-client.js';
import { createPelotonClientMethods, type PelotonClientMethods } from './peloton-client.js';
import {
  createUtf8Decoder,
  extractApiErrorDetails,
  extractApiErrorMessage,
  Wb2ApiError,
  type Wb2AbortSignal,
  type Wb2ClientConfig,
  type Wb2Fetch,
} from './transport.js';

export {
  Wb2ApiError,
  type Wb2AbortSignal,
  type Wb2ApiErrorOptions,
  type Wb2ClientConfig,
  type Wb2Fetch,
  type Wb2FetchHeaders,
  type Wb2FetchInit,
  type Wb2FetchResponse,
  type Wb2StreamReader,
} from './transport.js';
export type {
  BiometricsQueryParams,
  DashboardQueryParams,
  PersonalRecordsParams,
  UnifiedFeedParams,
} from './paths.js';

export interface Wb2Client extends ExportClientMethods, BackupClientMethods, PelotonClientMethods {
  getHealth(options?: { signal?: Wb2AbortSignal }): Promise<HealthResponse>;
  getDashboard(
    params?: DashboardQueryParams,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<DashboardResponse>;
  getUnifiedFeed(
    params?: UnifiedFeedParams,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<UnifiedFeedResponse>;
  getWorkoutDetail(
    workoutId: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<WorkoutDetailResponse>;
  getActivityDetail(
    activityId: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<ActivityDetailResponse>;
  getPersonalRecords(
    params?: PersonalRecordsParams,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<PersonalRecordsResponse>;
  getBiometrics(
    params?: BiometricsQueryParams,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<BiometricsResponse>;
  upsertDedupOverride(
    input: UpsertDedupOverrideInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<UpsertDedupOverrideResponse>;
  deleteDedupOverride(
    overrideId: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<DeleteDedupOverrideResponse>;
  getSettings(options?: { signal?: Wb2AbortSignal }): Promise<AppSettings>;
  updateSettings(
    input: UpdateAppSettingsInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<AppSettings>;
  triggerSync(
    source: DataSourceId,
    options?: { mode?: SyncTriggerMode; signal?: Wb2AbortSignal },
  ): Promise<SyncRunResult>;
  triggerParallelSync(options?: {
    sources?: DataSourceId[];
    onlyStale?: boolean;
    signal?: Wb2AbortSignal;
  }): Promise<ParallelSyncResponse>;
  disconnectSource(
    source: DataSourceId,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<SyncSourceStatus>;
  listConversations(options?: { signal?: Wb2AbortSignal }): Promise<ConversationListResponse>;
  getConversation(
    id: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<ConversationDetail>;
  getConversationContext(
    id: string,
    options?: { limit?: number; signal?: Wb2AbortSignal },
  ): Promise<ConversationContextWindow>;
  createConversation(
    input?: CreateConversationInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<ConversationDetail>;
  appendConversationMessage(
    conversationId: string,
    input: AppendConversationMessageInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<ConversationMessage>;
  deleteConversation(
    id: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<DeleteConversationResponse>;
  clearConversations(options?: { signal?: Wb2AbortSignal }): Promise<ClearConversationsResponse>;
  getLlmSettings(options?: { signal?: Wb2AbortSignal }): Promise<LlmSettingsResponse>;
  updateLlmSettings(
    input: UpdateLlmSettingsInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<LlmSettingsResponse>;
  clearLlmApiKey(
    provider: ByoLlmProviderId,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<LlmSettingsResponse>;
  listOllamaModels(options?: {
    baseUrl?: string;
    signal?: Wb2AbortSignal;
  }): Promise<OllamaModelsResponse>;
  testLlmConnection(
    input?: { provider?: LlmProviderId },
    options?: { signal?: Wb2AbortSignal },
  ): Promise<LlmConnectionTestResponse>;
  streamAsk(
    input: AskWb2StreamRequest,
    handlers: {
      onEvent: (event: AskWb2StreamEvent) => void;
      signal?: Wb2AbortSignal;
    },
  ): Promise<void>;
}

export function createWb2Client(config: Wb2ClientConfig): Wb2Client {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');

  function getFetch(): Wb2Fetch {
    const candidateFetch =
      config.fetch ?? (globalThis as unknown as { fetch?: Wb2Fetch }).fetch;
    if (!candidateFetch) {
      throw new Error('createWb2Client requires a fetch implementation');
    }
    return candidateFetch;
  }

  async function requestJson<T>(
    path: string,
    options?: {
      method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      signal?: Wb2AbortSignal;
    },
  ): Promise<T> {
    const fetchFn = getFetch();
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    let serializedBody: string | undefined;
    if (options?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(options.body);
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      method: options?.method ?? 'GET',
      headers,
      body: serializedBody,
      signal: options?.signal,
    });

    if (!response.ok) {
      const details = await extractApiErrorDetails(response);
      const message = details.message
        ? `WB2 API request failed (${response.status}) for ${path}: ${details.message}`
        : undefined;
      throw new Wb2ApiError(response.status, path, message, {
        code: details.code,
        requiresReconnect: details.requiresReconnect,
      });
    }

    return (await response.json()) as T;
  }

  return {
    ...createExportClientMethods({ baseUrl, getFetch, requestJson }),
    ...createBackupClientMethods({ requestJson }),
    ...createPelotonClientMethods({ requestJson }),
    getHealth(options) {
      return requestJson<HealthResponse>('/api/health', options);
    },
    getDashboard(params, options) {
      return requestJson<DashboardResponse>(buildDashboardPath(params), options);
    },
    getUnifiedFeed(params, options) {
      return requestJson<UnifiedFeedResponse>(buildUnifiedFeedPath(params), options);
    },
    getWorkoutDetail(workoutId, options) {
      return requestJson<WorkoutDetailResponse>(
        `/api/workouts/detail?id=${encodeURIComponent(workoutId)}`,
        options,
      );
    },
    getActivityDetail(activityId, options) {
      return requestJson<ActivityDetailResponse>(
        `/api/activities/detail?id=${encodeURIComponent(activityId)}`,
        options,
      );
    },
    getPersonalRecords(params, options) {
      return requestJson<PersonalRecordsResponse>(buildPersonalRecordsPath(params), options);
    },
    getBiometrics(params, options) {
      return requestJson<BiometricsResponse>(buildBiometricsPath(params), options);
    },
    upsertDedupOverride(input, options) {
      return requestJson<UpsertDedupOverrideResponse>('/api/dedup/overrides', {
        method: 'PUT',
        body: input,
        signal: options?.signal,
      });
    },
    deleteDedupOverride(overrideId, options) {
      return requestJson<DeleteDedupOverrideResponse>(
        `/api/dedup/overrides/${encodeURIComponent(overrideId)}`,
        {
          method: 'DELETE',
          signal: options?.signal,
        },
      );
    },
    getSettings(options) {
      return requestJson<AppSettings>('/api/settings', options);
    },
    updateSettings(input, options) {
      return requestJson<AppSettings>('/api/settings', {
        method: 'PUT',
        body: input,
        signal: options?.signal,
      });
    },
    triggerSync(source, options) {
      return requestJson<SyncRunResult>(`/api/sync/${source}`, {
        method: 'POST',
        body: options?.mode ? { mode: options.mode } : undefined,
        signal: options?.signal,
      });
    },
    triggerParallelSync(options) {
      const hasBody = options?.sources !== undefined || options?.onlyStale !== undefined;
      return requestJson<ParallelSyncResponse>('/api/sync', {
        method: 'POST',
        body: hasBody
          ? {
              ...(options?.sources !== undefined ? { sources: options.sources } : {}),
              ...(options?.onlyStale !== undefined ? { onlyStale: options.onlyStale } : {}),
            }
          : undefined,
        signal: options?.signal,
      });
    },
    disconnectSource(source, options) {
      return requestJson<SyncSourceStatus>(`/auth/${authRouteSegment(source)}/disconnect`, {
        method: 'POST',
        signal: options?.signal,
      });
    },
    listConversations(options) {
      return requestJson<ConversationListResponse>('/api/conversations', options);
    },
    getConversation(id, options) {
      return requestJson<ConversationDetail>(
        `/api/conversations/${encodeURIComponent(id)}`,
        options,
      );
    },
    getConversationContext(id, options) {
      const query =
        options?.limit !== undefined ? `?limit=${encodeURIComponent(String(options.limit))}` : '';
      return requestJson<ConversationContextWindow>(
        `/api/conversations/${encodeURIComponent(id)}/context${query}`,
        { signal: options?.signal },
      );
    },
    createConversation(input, options) {
      return requestJson<ConversationDetail>('/api/conversations', {
        method: 'POST',
        body: input ?? {},
        signal: options?.signal,
      });
    },
    appendConversationMessage(conversationId, input, options) {
      return requestJson<ConversationMessage>(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
        {
          method: 'POST',
          body: input,
          signal: options?.signal,
        },
      );
    },
    deleteConversation(id, options) {
      return requestJson<DeleteConversationResponse>(
        `/api/conversations/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          signal: options?.signal,
        },
      );
    },
    clearConversations(options) {
      return requestJson<ClearConversationsResponse>('/api/conversations', {
        method: 'DELETE',
        signal: options?.signal,
      });
    },
    getLlmSettings(options) {
      return requestJson<LlmSettingsResponse>('/api/llm/settings', options);
    },
    updateLlmSettings(input, options) {
      return requestJson<LlmSettingsResponse>('/api/llm/settings', {
        method: 'PUT',
        body: input,
        signal: options?.signal,
      });
    },
    clearLlmApiKey(provider, options) {
      return requestJson<LlmSettingsResponse>(
        `/api/llm/settings/api-key/${encodeURIComponent(provider)}`,
        {
          method: 'DELETE',
          signal: options?.signal,
        },
      );
    },
    listOllamaModels(options) {
      const baseUrlParam = options?.baseUrl?.trim();
      const query = baseUrlParam ? `?baseUrl=${encodeURIComponent(baseUrlParam)}` : '';
      return requestJson<OllamaModelsResponse>(`/api/llm/ollama/models${query}`, {
        signal: options?.signal,
      });
    },
    testLlmConnection(input, options) {
      return requestJson<LlmConnectionTestResponse>('/api/llm/test', {
        method: 'POST',
        body: input,
        signal: options?.signal,
      });
    },
    async streamAsk(input, handlers) {
      const fetchFn = getFetch();
      const response = await fetchFn(`${baseUrl}/api/ask/stream`, {
        method: 'POST',
        headers: {
          Accept: 'text/event-stream',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(input),
        signal: handlers.signal,
      });

      if (!response.ok) {
        const message = await extractApiErrorMessage(response);
        throw new Wb2ApiError(response.status, '/api/ask/stream', message);
      }

      const emitFrame = (data: string) => {
        try {
          const parsed = JSON.parse(data) as AskWb2StreamEvent;
          if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
            handlers.onEvent(parsed);
          }
        } catch {
          // Ignore malformed SSE JSON frames so valid subsequent events still render.
        }
      };

      const reader = response.body?.getReader?.();
      if (!reader) {
        const raw = response.text ? await response.text() : '';
        const parsed = parseSseChunk(`${raw}\n\n`, '');
        for (const ev of parsed.events) {
          emitFrame(ev.data);
        }
        return;
      }

      const decoder = createUtf8Decoder();
      let buffer = '';
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            break;
          }
          if (value && value.byteLength > 0) {
            const text = decoder.decode(value, true);
            const parsed = parseSseChunk(text, buffer);
            buffer = parsed.buffer;
            for (const ev of parsed.events) {
              emitFrame(ev.data);
            }
          }
        }
        const tail = decoder.decode(new Uint8Array(0), false);
        const flushed = parseSseChunk(`${tail}\n\n`, buffer);
        for (const ev of flushed.events) {
          emitFrame(ev.data);
        }
      } finally {
        if (handlers.signal?.aborted) {
          await reader.cancel?.().catch(() => undefined);
        }
      }
    },
  };
}

