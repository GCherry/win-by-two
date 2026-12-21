import { queryOptions } from '@tanstack/react-query';
import type { Wb2Client } from '../api/index.js';
import type {
  AppendConversationMessageInput,
  CreateConversationInput,
  DataSourceId,
  SyncTriggerMode,
  TimeRange,
  UpdateAppSettingsInput,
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
