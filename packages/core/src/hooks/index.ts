import { queryOptions } from '@tanstack/react-query';
import type { PersonalRecordsParams, UnifiedFeedParams, Wb2Client } from '../api/index.js';
import type {
  AppendConversationMessageInput,
  ByoLlmProviderId,
  CreateConversationInput,
  DataSourceId,
  ExportWorkbookRequest,
  LlmProviderId,
  SyncTriggerMode,
  TimeRange,
  UpdateAppSettingsInput,
  UpdateLlmSettingsInput,
  UpsertDedupOverrideInput,
} from '../types/index.js';

export const wb2Keys = {
  all: ['wb2'] as const,
  health: () => [...wb2Keys.all, 'health'] as const,
  settings: () => [...wb2Keys.all, 'settings'] as const,
  dashboards: () => [...wb2Keys.all, 'dashboard'] as const,
  dashboard: (range: TimeRange, month?: string) =>
    [...wb2Keys.dashboards(), range, month ?? 'current'] as const,
  conversations: () => [...wb2Keys.all, 'conversations'] as const,
  conversation: (id: string) => [...wb2Keys.conversations(), id] as const,
  feeds: () => [...wb2Keys.all, 'feed'] as const,
  feed: (params: UnifiedFeedParams) =>
    [
      ...wb2Keys.feeds(),
      params.range ?? 'all-ranges',
      params.source ?? 'all',
      params.includeDuplicates ? 'with-dups' : 'deduped',
      params.from ?? '',
      params.to ?? '',
      params.limit ?? 'default',
    ] as const,
  workoutDetails: () => [...wb2Keys.all, 'workout-detail'] as const,
  workoutDetail: (workoutId: string) => [...wb2Keys.workoutDetails(), workoutId] as const,
  activityDetails: () => [...wb2Keys.all, 'activity-detail'] as const,
  activityDetail: (activityId: string) => [...wb2Keys.activityDetails(), activityId] as const,
  personalRecordsAll: () => [...wb2Keys.all, 'personal-records'] as const,
  personalRecords: (params: PersonalRecordsParams) =>
    [
      ...wb2Keys.personalRecordsAll(),
      params.range ?? '7D',
      params.exercise ?? '',
      params.limit ?? 'default',
    ] as const,
  biometricsAll: () => [...wb2Keys.all, 'biometrics'] as const,
  biometrics: (range: TimeRange) => [...wb2Keys.biometricsAll(), range] as const,
  llmSettings: () => [...wb2Keys.all, 'llm-settings'] as const,
  ollamaModelsAll: () => [...wb2Keys.all, 'ollama-models'] as const,
  ollamaModels: (baseUrl?: string) =>
    [...wb2Keys.ollamaModelsAll(), baseUrl?.trim() || 'default'] as const,
  googleDriveExportStatus: () => [...wb2Keys.all, 'google-drive-export-status'] as const,
};

export function healthQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.health(),
    queryFn: ({ signal }) => client.getHealth({ signal }),
    staleTime: 30_000,
    retry: 1,
    refetchInterval: (query) =>
      query.state.data?.sources.some((s) => s.state === 'syncing') ? 2_000 : false,
  });
}

export function dashboardQueryOptions(
  client: Wb2Client,
  params: { range: TimeRange; month?: string },
) {
  return queryOptions({
    queryKey: wb2Keys.dashboard(params.range, params.month),
    queryFn: ({ signal }) => client.getDashboard(params, { signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function unifiedFeedQueryOptions(client: Wb2Client, params: UnifiedFeedParams) {
  return queryOptions({
    queryKey: wb2Keys.feed(params),
    queryFn: ({ signal }) => client.getUnifiedFeed(params, { signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function workoutDetailQueryOptions(
  client: Wb2Client,
  workoutId: string,
  enabled = true,
) {
  return queryOptions({
    queryKey: wb2Keys.workoutDetail(workoutId),
    queryFn: ({ signal }) => client.getWorkoutDetail(workoutId, { signal }),
    enabled: enabled && workoutId.trim().length > 0,
    staleTime: 60_000,
    retry: 1,
  });
}

export function activityDetailQueryOptions(
  client: Wb2Client,
  activityId: string,
  enabled = true,
) {
  return queryOptions({
    queryKey: wb2Keys.activityDetail(activityId),
    queryFn: ({ signal }) => client.getActivityDetail(activityId, { signal }),
    enabled: enabled && activityId.trim().length > 0,
    staleTime: 60_000,
    retry: 1,
  });
}

export function personalRecordsQueryOptions(client: Wb2Client, params: PersonalRecordsParams) {
  return queryOptions({
    queryKey: wb2Keys.personalRecords(params),
    queryFn: ({ signal }) => client.getPersonalRecords(params, { signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function biometricsQueryOptions(client: Wb2Client, range: TimeRange) {
  return queryOptions({
    queryKey: wb2Keys.biometrics(range),
    queryFn: ({ signal }) => client.getBiometrics({ range }, { signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function upsertDedupOverrideMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: UpsertDedupOverrideInput) => client.upsertDedupOverride(input),
  };
}

export function deleteDedupOverrideMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (overrideId: string) => client.deleteDedupOverride(overrideId),
  };
}

export function settingsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.settings(),
    queryFn: ({ signal }) => client.getSettings({ signal }),
    staleTime: 60_000,
    retry: 1,
  });
}

export function updateSettingsMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: UpdateAppSettingsInput) => client.updateSettings(input),
  };
}

export type TriggerSyncVariables =
  | DataSourceId
  | { source: DataSourceId; mode?: SyncTriggerMode };

export function triggerSyncMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: TriggerSyncVariables) => {
      if (typeof input === 'string') {
        return client.triggerSync(input);
      }
      return client.triggerSync(input.source, { mode: input.mode });
    },
  };
}

export interface TriggerParallelSyncVariables {
  sources?: DataSourceId[];
  onlyStale?: boolean;
}

export function triggerParallelSyncMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input?: TriggerParallelSyncVariables) => client.triggerParallelSync(input),
  };
}

export function disconnectSourceMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (source: DataSourceId) => client.disconnectSource(source),
  };
}

export function conversationsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.conversations(),
    queryFn: ({ signal }) => client.listConversations({ signal }),
    staleTime: 15_000,
    retry: 1,
  });
}

export function conversationQueryOptions(client: Wb2Client, id: string | null) {
  return queryOptions({
    queryKey: wb2Keys.conversation(id ?? 'none'),
    queryFn: ({ signal }) => client.getConversation(id!, { signal }),
    enabled: id !== null,
    staleTime: 15_000,
    retry: 1,
  });
}

export function createConversationMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input?: CreateConversationInput) => client.createConversation(input),
  };
}

export function appendConversationMessageMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: { conversationId: string; message: AppendConversationMessageInput }) =>
      client.appendConversationMessage(input.conversationId, input.message),
  };
}

export function deleteConversationMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (id: string) => client.deleteConversation(id),
  };
}

export function clearConversationsMutationOptions(client: Wb2Client) {
  return {
    mutationFn: () => client.clearConversations(),
  };
}

export function llmSettingsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.llmSettings(),
    queryFn: ({ signal }) => client.getLlmSettings({ signal }),
    staleTime: 30_000,
    retry: 0,
  });
}

export function updateLlmSettingsMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: UpdateLlmSettingsInput) => client.updateLlmSettings(input),
  };
}

export function clearLlmApiKeyMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (provider: ByoLlmProviderId) => client.clearLlmApiKey(provider),
  };
}

export function ollamaModelsQueryOptions(
  client: Wb2Client,
  options?: { baseUrl?: string; enabled?: boolean },
) {
  const baseUrl = options?.baseUrl?.trim() || undefined;
  return queryOptions({
    queryKey: wb2Keys.ollamaModels(baseUrl),
    queryFn: ({ signal }) => client.listOllamaModels({ baseUrl, signal }),
    enabled: options?.enabled ?? false,
    staleTime: 15_000,
    retry: 0,
  });
}

export function testLlmConnectionMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input?: { provider?: LlmProviderId }) => client.testLlmConnection(input),
  };
}

export function googleDriveExportStatusQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.googleDriveExportStatus(),
    queryFn: ({ signal }) => client.getGoogleDriveExportStatus({ signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function disconnectGoogleDriveMutationOptions(client: Wb2Client) {
  return {
    mutationFn: () => client.disconnectGoogleDrive(),
  };
}

export function exportXlsxMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: ExportWorkbookRequest) => client.exportXlsx(input),
  };
}

export function exportGoogleSheetsMutationOptions(client: Wb2Client) {
  return {
    mutationFn: (input: ExportWorkbookRequest) => client.exportGoogleSheets(input),
  };
}
