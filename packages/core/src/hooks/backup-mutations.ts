import type { QueryClient } from '@tanstack/react-query';
import type { Wb2Client } from '../api/index.js';
import type {
  BackupStatusResponse,
  DeleteBackupSnapshotResponse,
  RunBackupResponse,
  UpdateBackupSettingsInput,
} from '../types/index.js';
import { invalidateBackups, wb2Keys } from './keys.js';
import {
  composeMutationCallbacks,
  type Wb2MutationCallbacks,
  type Wb2MutationOptions,
} from './mutations.js';

export function updateBackupSettingsMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<BackupStatusResponse, Error, UpdateBackupSettingsInput>,
): Wb2MutationOptions<BackupStatusResponse, UpdateBackupSettingsInput> {
  return {
    mutationFn: (input: UpdateBackupSettingsInput) => client.updateBackupSettings(input),
    ...composeMutationCallbacks(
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
    ...composeMutationCallbacks(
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
    ...composeMutationCallbacks(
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
