import type { MutationOptions, QueryClient } from '@tanstack/react-query';
import { Wb2ApiError, type Wb2Client } from '../api/index.js';
import { mergeAppSettings, normalizeAppSettings } from '../domain/index.js';
import type {
  AppSettings,
  ByoLlmProviderId,
  ClearConversationsResponse,
  ConversationDetail,
  ConversationMessage,
  CreateConversationInput,
  DataSourceId,
  DeleteConversationResponse,
  DeleteDedupOverrideResponse,
  ExportWorkbookRequest,
  ExportXlsxResult,
  GoogleDriveExportStatus,
  GoogleSheetsExportResponse,
  LlmConnectionTestResponse,
  LlmProviderId,
  LlmSettingsResponse,
  ParallelSyncResponse,
  SyncRunResult,
  SyncSourceStatus,
  SyncTriggerMode,
  UpdateAppSettingsInput,
  UpdateLlmSettingsInput,
  UpsertDedupOverrideInput,
  UpsertDedupOverrideResponse,
  AppendConversationMessageInput,
} from '../types/index.js';
import {
  invalidateConversations,
  invalidateDedupData,
  invalidateGoogleDriveExportStatus,
  invalidateSyncedData,
  removeAllConversationDetails,
  removeConversationDetail,
  wb2Keys,
} from './keys.js';

export type Wb2MutationCallbacks<
  TData = unknown,
  TError = Error,
  TVariables = void,
  TContext = unknown,
> = Pick<MutationOptions<TData, TError, TVariables, TContext>, 'onSuccess' | 'onError' | 'onSettled'>;

export interface Wb2MutationOptions<
  TData,
  TVariables = void,
  TContext = unknown,
  TError = Error,
> extends Omit<MutationOptions<TData, TError, TVariables, TContext>, 'mutationFn'> {
  mutationFn: (variables: TVariables) => Promise<TData>;
}

export interface UpdateSettingsMutationContext {
  prev: AppSettings | undefined;
}

export type TriggerSyncVariables =
  | DataSourceId
  | { source: DataSourceId; mode?: SyncTriggerMode };

export interface TriggerParallelSyncVariables {
  sources?: DataSourceId[];
  onlyStale?: boolean;
}

export interface AppendConversationMessageVariables {
  conversationId: string;
  message: AppendConversationMessageInput;
}

export interface TestLlmConnectionVariables {
  provider?: LlmProviderId;
}

export function composeMutationCallbacks<TData, TError, TVariables, TContext>(
  core: Wb2MutationCallbacks<TData, TError, TVariables, TContext>,
  caller?: Wb2MutationCallbacks<TData, TError, TVariables, TContext>,
): Wb2MutationCallbacks<TData, TError, TVariables, TContext> {
  const composed: Wb2MutationCallbacks<TData, TError, TVariables, TContext> = {};

  if (core.onSuccess || caller?.onSuccess) {
    composed.onSuccess = async (data, variables, onMutateResult, context) => {
      if (core.onSuccess) {
        await core.onSuccess(data, variables, onMutateResult, context);
      }
      if (caller?.onSuccess) {
        await caller.onSuccess(data, variables, onMutateResult, context);
      }
    };
  }

  if (core.onError || caller?.onError) {
    composed.onError = async (error, variables, onMutateResult, context) => {
      if (core.onError) {
        await core.onError(error, variables, onMutateResult, context);
      }
      if (caller?.onError) {
        await caller.onError(error, variables, onMutateResult, context);
      }
    };
  }

  if (core.onSettled || caller?.onSettled) {
    composed.onSettled = async (data, error, variables, onMutateResult, context) => {
      if (core.onSettled) {
        await core.onSettled(data, error, variables, onMutateResult, context);
      }
      if (caller?.onSettled) {
        await caller.onSettled(data, error, variables, onMutateResult, context);
      }
    };
  }

  return composed;
}

export function upsertDedupOverrideMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<UpsertDedupOverrideResponse, Error, UpsertDedupOverrideInput>,
): Wb2MutationOptions<UpsertDedupOverrideResponse, UpsertDedupOverrideInput> {
  return {
    mutationFn: (input: UpsertDedupOverrideInput) => client.upsertDedupOverride(input),
    ...composeMutationCallbacks(
      {
        onSuccess: async () => {
          await invalidateDedupData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function deleteDedupOverrideMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<DeleteDedupOverrideResponse, Error, string>,
): Wb2MutationOptions<DeleteDedupOverrideResponse, string> {
  return {
    mutationFn: (overrideId: string) => client.deleteDedupOverride(overrideId),
    ...composeMutationCallbacks(
      {
        onSuccess: async () => {
          await invalidateDedupData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function updateSettingsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<
    AppSettings,
    Error,
    UpdateAppSettingsInput,
    UpdateSettingsMutationContext
  >,
): Wb2MutationOptions<AppSettings, UpdateAppSettingsInput, UpdateSettingsMutationContext> {
  return {
    mutationFn: (input: UpdateAppSettingsInput) => client.updateSettings(input),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: wb2Keys.settings() });
      const prev = queryClient.getQueryData<AppSettings>(wb2Keys.settings());
      const optimistic = mergeAppSettings(normalizeAppSettings(prev), input);
      queryClient.setQueryData(wb2Keys.settings(), optimistic);
      return { prev };
    },
    ...composeMutationCallbacks<
      AppSettings,
      Error,
      UpdateAppSettingsInput,
      UpdateSettingsMutationContext
    >(
      {
        onSuccess: async (updated, input) => {
          queryClient.setQueryData(wb2Keys.settings(), normalizeAppSettings(updated));
          if (input.targets !== undefined) {
            await queryClient.invalidateQueries({ queryKey: wb2Keys.dashboards() });
          }
        },
        onError: (_error, _input, context) => {
          if (context?.prev !== undefined) {
            queryClient.setQueryData(wb2Keys.settings(), context.prev);
          } else {
            queryClient.removeQueries({ queryKey: wb2Keys.settings(), exact: true });
          }
        },
      },
      callbacks,
    ),
  };
}

export function triggerSyncMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<SyncRunResult, Error, TriggerSyncVariables>,
): Wb2MutationOptions<SyncRunResult, TriggerSyncVariables> {
  return {
    mutationFn: (input: TriggerSyncVariables) => {
      if (typeof input === 'string') {
        return client.triggerSync(input);
      }
      return client.triggerSync(input.source, { mode: input.mode });
    },
    ...composeMutationCallbacks(
      {
        onSettled: async () => {
          await invalidateSyncedData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function triggerParallelSyncMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<
    ParallelSyncResponse,
    Error,
    TriggerParallelSyncVariables | void
  >,
): Wb2MutationOptions<ParallelSyncResponse, TriggerParallelSyncVariables | void> {
  return {
    mutationFn: (input: TriggerParallelSyncVariables | void) =>
      client.triggerParallelSync(input ?? undefined),
    ...composeMutationCallbacks(
      {
        onSettled: async () => {
          await invalidateSyncedData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function disconnectSourceMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<SyncSourceStatus, Error, DataSourceId>,
): Wb2MutationOptions<SyncSourceStatus, DataSourceId> {
  return {
    mutationFn: (source: DataSourceId) => client.disconnectSource(source),
    ...composeMutationCallbacks(
      {
        onSettled: async () => {
          await invalidateSyncedData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function createConversationMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<ConversationDetail, Error, CreateConversationInput | void>,
): Wb2MutationOptions<ConversationDetail, CreateConversationInput | void> {
  return {
    mutationFn: (input: CreateConversationInput | void) =>
      client.createConversation(input ?? undefined),
    ...composeMutationCallbacks(
      {
        onSuccess: async (created) => {
          await invalidateConversations(queryClient, created.id);
        },
      },
      callbacks,
    ),
  };
}

export function appendConversationMessageMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<
    ConversationMessage,
    Error,
    AppendConversationMessageVariables
  >,
): Wb2MutationOptions<ConversationMessage, AppendConversationMessageVariables> {
  return {
    mutationFn: (input: AppendConversationMessageVariables) =>
      client.appendConversationMessage(input.conversationId, input.message),
    ...composeMutationCallbacks(
      {
        onSuccess: async (_msg, variables) => {
          await invalidateConversations(queryClient, variables.conversationId);
        },
      },
      callbacks,
    ),
  };
}

export function deleteConversationMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<DeleteConversationResponse, Error, string>,
): Wb2MutationOptions<DeleteConversationResponse, string> {
  return {
    mutationFn: (id: string) => client.deleteConversation(id),
    ...composeMutationCallbacks(
      {
        onSuccess: async (_res, deletedId) => {
          await removeConversationDetail(queryClient, deletedId);
          await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations(), exact: true });
        },
      },
      callbacks,
    ),
  };
}

export function clearConversationsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<ClearConversationsResponse, Error, void>,
): Wb2MutationOptions<ClearConversationsResponse, void> {
  return {
    mutationFn: () => client.clearConversations(),
    ...composeMutationCallbacks(
      {
        onSuccess: async () => {
          await removeAllConversationDetails(queryClient);
          await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations(), exact: true });
        },
      },
      callbacks,
    ),
  };
}

export function updateLlmSettingsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<LlmSettingsResponse, Error, UpdateLlmSettingsInput>,
): Wb2MutationOptions<LlmSettingsResponse, UpdateLlmSettingsInput> {
  return {
    mutationFn: (input: UpdateLlmSettingsInput) => client.updateLlmSettings(input),
    ...composeMutationCallbacks(
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(wb2Keys.llmSettings(), updated);
        },
      },
      callbacks,
    ),
  };
}

export function clearLlmApiKeyMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<LlmSettingsResponse, Error, ByoLlmProviderId>,
): Wb2MutationOptions<LlmSettingsResponse, ByoLlmProviderId> {
  return {
    mutationFn: (provider: ByoLlmProviderId) => client.clearLlmApiKey(provider),
    ...composeMutationCallbacks(
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(wb2Keys.llmSettings(), updated);
        },
      },
      callbacks,
    ),
  };
}

export function testLlmConnectionMutationOptions(
  client: Wb2Client,
  callbacks?: Wb2MutationCallbacks<
    LlmConnectionTestResponse,
    Error,
    TestLlmConnectionVariables | void
  >,
): Wb2MutationOptions<LlmConnectionTestResponse, TestLlmConnectionVariables | void> {
  return {
    mutationFn: (input: TestLlmConnectionVariables | void) =>
      client.testLlmConnection(input ?? undefined),
    ...composeMutationCallbacks({}, callbacks),
  };
}

export function disconnectGoogleDriveMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<GoogleDriveExportStatus, Error, void>,
): Wb2MutationOptions<GoogleDriveExportStatus, void> {
  return {
    mutationFn: () => client.disconnectGoogleDrive(),
    ...composeMutationCallbacks(
      {
        onSettled: async () => {
          await invalidateGoogleDriveExportStatus(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function exportXlsxMutationOptions(
  client: Wb2Client,
  callbacks?: Wb2MutationCallbacks<ExportXlsxResult, Error, ExportWorkbookRequest>,
): Wb2MutationOptions<ExportXlsxResult, ExportWorkbookRequest> {
  return {
    mutationFn: (input: ExportWorkbookRequest) => client.exportXlsx(input),
    ...composeMutationCallbacks({}, callbacks),
  };
}

export function exportGoogleSheetsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<GoogleSheetsExportResponse, Error, ExportWorkbookRequest>,
): Wb2MutationOptions<GoogleSheetsExportResponse, ExportWorkbookRequest> {
  return {
    mutationFn: (input: ExportWorkbookRequest) => client.exportGoogleSheets(input),
    ...composeMutationCallbacks(
      {
        onError: async (error) => {
          if (error instanceof Wb2ApiError && error.requiresReconnect) {
            await invalidateGoogleDriveExportStatus(queryClient);
          }
        },
      },
      callbacks,
    ),
  };
}
