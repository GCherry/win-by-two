import type {
  ActivityDetailResponse,
  AppendConversationMessageInput,
  AppSettings,
  BiometricsResponse,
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
  ParallelSyncResponse,
  PersonalRecordsResponse,
  SyncRunResult,
  SyncSourceStatus,
  SyncTriggerMode,
  TimeRange,
  UnifiedFeedResponse,
  UpdateAppSettingsInput,
  UpsertDedupOverrideInput,
  UpsertDedupOverrideResponse,
  WorkoutDetailResponse,
} from '../types/index.js';

export interface Wb2AbortSignal {
  readonly aborted: boolean;
}

export interface Wb2FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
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
      throw new Wb2ApiError(response.status, path);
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
  };
}
