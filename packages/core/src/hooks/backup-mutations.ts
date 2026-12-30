import type { QueryClient } from '@tanstack/react-query';
import type { Wb2Client } from '../api/index.js';
import type {
  BackupStatusResponse,
  DeleteBackupSnapshotResponse,
  RunBackupResponse,
  UpdateBackupSettingsInput,
} from '../types/index.js';
import { invalidateBackups, wb2Keys } from './keys.js';
import type { Wb2MutationCallbacks, Wb2MutationOptions } from './mutations.js';

function composeBackupCallbacks<TData, TError, TVariables, TContext>(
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

export function updateBackupSettingsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<BackupStatusResponse, Error, UpdateBackupSettingsInput>,
): Wb2MutationOptions<BackupStatusResponse, UpdateBackupSettingsInput> {
  return {
    mutationFn: (input: UpdateBackupSettingsInput) => client.updateBackupSettings(input),
    ...composeBackupCallbacks(
      {
        onSuccess: async (data) => {
          queryClient.setQueryData(wb2Keys.backups(), data);
          await invalidateBackups(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function runBackupMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<RunBackupResponse, Error, void>,
): Wb2MutationOptions<RunBackupResponse, void> {
  return {
    mutationFn: () => client.runBackup(),
    ...composeBackupCallbacks(
      {
        onSuccess: async (data) => {
          queryClient.setQueryData<BackupStatusResponse>(wb2Keys.backups(), (prev) => ({
            settings: data.settings,
            snapshots: data.snapshots,
            directoryWritable: prev?.directoryWritable ?? true,
            directoryError: null,
          }));
          await invalidateBackups(queryClient);
        },
        onError: async () => {
          await invalidateBackups(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export function deleteBackupSnapshotMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<DeleteBackupSnapshotResponse, Error, string>,
): Wb2MutationOptions<DeleteBackupSnapshotResponse, string> {
  return {
    mutationFn: (filename: string) => client.deleteBackupSnapshot(filename),
    ...composeBackupCallbacks(
      {
        onSuccess: async (data) => {
          queryClient.setQueryData<BackupStatusResponse>(wb2Keys.backups(), (prev) => ({
            settings: data.settings,
            snapshots: data.snapshots,
            directoryWritable: prev?.directoryWritable ?? true,
            directoryError: prev?.directoryError ?? null,
          }));
          await invalidateBackups(queryClient);
        },
      },
      callbacks,
    ),
  };
}
