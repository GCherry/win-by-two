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
  FeedSourceFilter,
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
  TimeRange,
  UnifiedFeedResponse,
  UpdateAppSettingsInput,
  UpdateLlmSettingsInput,
  UpsertDedupOverrideInput,
  UpsertDedupOverrideResponse,
  WorkoutDetailResponse,
} from '../types/index.js';
import { parseSseChunk } from '../domain/index.js';

export interface Wb2AbortSignal {
  readonly aborted: boolean;
}

export interface Wb2StreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel?(): Promise<unknown>;
}

export interface Wb2FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
  readonly body?: { getReader(): Wb2StreamReader } | null;
}

export interface Wb2FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: Wb2AbortSignal;
}

export type Wb2Fetch = (input: string, init?: Wb2FetchInit) => Promise<Wb2FetchResponse>;

export class Wb2ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string, message?: string) {
    super(message ?? `WB2 API request failed (${status}) for ${path}`);
    this.name = 'Wb2ApiError';
    this.status = status;
    this.path = path;
  }
}

export interface Wb2ClientConfig {
  baseUrl: string;
  fetch?: Wb2Fetch;
}

export interface DashboardQueryParams {
  range?: TimeRange;
  month?: string;
}

export interface UnifiedFeedParams {
  range?: TimeRange;
  source?: FeedSourceFilter;
  includeDuplicates?: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

export interface PersonalRecordsParams {
  range?: TimeRange;
  exercise?: string;
  limit?: number;
}

export interface BiometricsQueryParams {
  range?: TimeRange;
}

export interface Wb2Client {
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

function authRouteSegment(source: DataSourceId): string {
  return source === 'google-health' ? 'google' : source;
}

function buildDashboardPath(params?: DashboardQueryParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  if (params?.month) {
    parts.push(`month=${encodeURIComponent(params.month)}`);
  }
  return parts.length > 0 ? `/api/dashboard?${parts.join('&')}` : '/api/dashboard';
}

function buildUnifiedFeedPath(params?: UnifiedFeedParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  if (params?.source) {
    parts.push(`source=${encodeURIComponent(params.source)}`);
  }
  if (params?.includeDuplicates) {
    parts.push('includeDuplicates=true');
  }
  if (params?.from) {
    parts.push(`from=${encodeURIComponent(params.from)}`);
  }
  if (params?.to) {
    parts.push(`to=${encodeURIComponent(params.to)}`);
  }
  if (params?.limit !== undefined) {
    parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
  }
  return parts.length > 0
    ? `/api/workouts-activities?${parts.join('&')}`
    : '/api/workouts-activities';
}

function buildPersonalRecordsPath(params?: PersonalRecordsParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  if (params?.exercise) {
    parts.push(`exercise=${encodeURIComponent(params.exercise)}`);
  }
  if (params?.limit !== undefined) {
    parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
  }
  return parts.length > 0 ? `/api/personal-records?${parts.join('&')}` : '/api/personal-records';
}

function buildBiometricsPath(params?: BiometricsQueryParams): string {
  if (params?.range) {
    return `/api/biometrics?range=${encodeURIComponent(params.range)}`;
  }
  return '/api/biometrics';
}

interface StructuralTextDecoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}

function createUtf8Decoder(): {
  decode: (chunk: Uint8Array, stream: boolean) => string;
} {
  const ctor = (
    globalThis as unknown as {
      TextDecoder?: new (label?: string) => StructuralTextDecoder;
    }
  ).TextDecoder;
  if (typeof ctor === 'function') {
    const decoder = new ctor('utf-8');
    return {
      decode: (chunk, stream) => decoder.decode(chunk, { stream }),
    };
  }
  // Minimal ES2022 fallback when TextDecoder is unavailable (never imports Node or DOM types)
  let pending: number[] = [];
  return {
    decode: (chunk, stream) => {
      const bytes = pending.length > 0 ? [...pending, ...chunk] : Array.from(chunk);
      pending = [];
      let out = '';
      let i = 0;
      while (i < bytes.length) {
        const b0 = bytes[i]!;
        if (b0 < 0x80) {
          out += String.fromCharCode(b0);
          i += 1;
        } else if ((b0 & 0xe0) === 0xc0) {
          if (i + 1 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
          i += 2;
        } else if ((b0 & 0xf0) === 0xe0) {
          if (i + 2 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          const b2 = bytes[i + 2] ?? 0;
          out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
          i += 3;
        } else if ((b0 & 0xf8) === 0xf0) {
          if (i + 3 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          const b2 = bytes[i + 2] ?? 0;
          const b3 = bytes[i + 3] ?? 0;
          const cp =
            ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
          const adjusted = cp - 0x10000;
          out += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
          i += 4;
        } else {
          out += '\ufffd';
          i += 1;
        }
      }
      return out;
    },
  };
}

async function extractApiErrorMessage(response: Wb2FetchResponse): Promise<string | undefined> {
  try {
    const parsed = (await response.json()) as { error?: unknown } | null;
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
      const trimmed = parsed.error.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
  } catch {
    // Response may be plain text or empty; fall back to default status message.
  }
  return undefined;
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
      const detail = await extractApiErrorMessage(response);
      const message = detail
        ? `WB2 API request failed (${response.status}) for ${path}: ${detail}`
        : undefined;
      throw new Wb2ApiError(response.status, path, message);
    }

    return (await response.json()) as T;
  }

  return {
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
