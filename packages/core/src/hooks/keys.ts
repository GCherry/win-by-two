import type { QueryClient } from '@tanstack/react-query';
import type { PersonalRecordsParams, UnifiedFeedParams } from '../api/index.js';
import type { TimeRange } from '../types/index.js';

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
      params.exercise?.trim() ?? '',
      params.muscleGroup?.trim() ?? '',
      params.q?.trim() ?? '',
      params.limit ?? 'default',
    ] as const,
  biometricsAll: () => [...wb2Keys.all, 'biometrics'] as const,
  biometrics: (range: TimeRange) => [...wb2Keys.biometricsAll(), range] as const,
  llmSettings: () => [...wb2Keys.all, 'llm-settings'] as const,
  ollamaModelsAll: () => [...wb2Keys.all, 'ollama-models'] as const,
  ollamaModels: (baseUrl?: string) =>
    [...wb2Keys.ollamaModelsAll(), baseUrl?.trim() || 'default'] as const,
  googleDriveExportStatus: () => [...wb2Keys.all, 'google-drive-export-status'] as const,
  backups: () => [...wb2Keys.all, 'backups'] as const,
  pelotonStatus: () => [...wb2Keys.all, 'peloton-status'] as const,
};

export const WB2_SYNCED_DATA_QUERY_KEYS = [
  wb2Keys.health(),
  wb2Keys.dashboards(),
  wb2Keys.feeds(),
  wb2Keys.workoutDetails(),
  wb2Keys.activityDetails(),
  wb2Keys.personalRecordsAll(),
  wb2Keys.biometricsAll(),
  wb2Keys.backups(),
  wb2Keys.pelotonStatus(),
] as const;

export const WB2_DEDUP_QUERY_KEYS = [
  wb2Keys.feeds(),
  wb2Keys.dashboards(),
  wb2Keys.workoutDetails(),
  wb2Keys.activityDetails(),
] as const;

export async function invalidateSyncedData(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    WB2_SYNCED_DATA_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export async function invalidateDedupData(queryClient: QueryClient): Promise<void> {
  await Promise.all(
    WB2_DEDUP_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

export async function invalidateConversations(
  queryClient: QueryClient,
  conversationId?: string,
): Promise<void> {
  if (conversationId !== undefined) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: wb2Keys.conversations(), exact: true }),
      queryClient.invalidateQueries({ queryKey: wb2Keys.conversation(conversationId), exact: true }),
    ]);
    return;
  }
  await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() });
}

export async function removeConversationDetail(
  queryClient: QueryClient,
  conversationId: string,
): Promise<void> {
  const queryKey = wb2Keys.conversation(conversationId);
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.removeQueries({ queryKey, exact: true });
}

function isConversationDetailKey(queryKey: readonly unknown[]): boolean {
  const listKey = wb2Keys.conversations();
  return (
    queryKey.length > listKey.length &&
    queryKey[0] === listKey[0] &&
    queryKey[1] === listKey[1]
  );
}

export async function removeAllConversationDetails(queryClient: QueryClient): Promise<void> {
  const predicate = (query: { queryKey: readonly unknown[] }) =>
    isConversationDetailKey(query.queryKey);
  await queryClient.cancelQueries({ predicate });
  queryClient.removeQueries({ predicate });
}

export async function invalidateGoogleDriveExportStatus(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: wb2Keys.googleDriveExportStatus() });
}

export async function invalidateBackups(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: wb2Keys.backups() });
}
