import { queryOptions } from '@tanstack/react-query';
import type { PersonalRecordsParams, UnifiedFeedParams, Wb2Client } from '../api/index.js';
import type {
  DataSourceId,
  SyncTriggerMode,
  TimeRange,
  UpdateAppSettingsInput,
  UpsertDedupOverrideInput,
} from '../types/index.js';

export const wb2Keys = {
  all: ['wb2'] as const,
  health: () => [...wb2Keys.all, 'health'] as const,
  settings: () => [...wb2Keys.all, 'settings'] as const,
  dashboards: () => [...wb2Keys.all, 'dashboard'] as const,
  dashboard: (range: TimeRange, month?: string) =>
    [...wb2Keys.dashboards(), range, month ?? 'current'] as const,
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
      params.exercise ?? 'all',
      params.limit ?? 'default',
    ] as const,
  biometricsAll: () => [...wb2Keys.all, 'biometrics'] as const,
  biometrics: (range: TimeRange) => [...wb2Keys.biometricsAll(), range] as const,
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
