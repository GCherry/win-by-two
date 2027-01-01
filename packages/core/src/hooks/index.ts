import { queryOptions } from '@tanstack/react-query';
import type { PersonalRecordsParams, UnifiedFeedParams, Wb2Client } from '../api/index.js';
import type { TimeRange } from '../types/index.js';
import { wb2Keys } from './keys.js';

export * from './keys.js';
export * from './mutations.js';
export * from './backup-mutations.js';
export * from './peloton-hooks.js';
export * from './ask-session.js';

export function healthQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.health(),
    queryFn: ({ signal }) => client.getHealth({ signal }),
    staleTime: 30_000,
    retry: 1,
    refetchInterval: (query) =>
      query.state.data?.sources?.some((s) => s.state === 'syncing') ||
      query.state.data?.peloton?.state === 'syncing'
        ? 2_000
        : false,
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

export function settingsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.settings(),
    queryFn: ({ signal }) => client.getSettings({ signal }),
    staleTime: 60_000,
    retry: 1,
  });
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

export function llmSettingsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.llmSettings(),
    queryFn: ({ signal }) => client.getLlmSettings({ signal }),
    staleTime: 30_000,
    retry: 0,
  });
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

export function googleDriveExportStatusQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.googleDriveExportStatus(),
    queryFn: ({ signal }) => client.getGoogleDriveExportStatus({ signal }),
    staleTime: 30_000,
    retry: 1,
  });
}

export function backupsQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.backups(),
    queryFn: ({ signal }) => client.getBackups({ signal }),
    staleTime: 30_000,
    retry: 0,
  });
}
