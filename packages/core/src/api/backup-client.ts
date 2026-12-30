import type {
  BackupStatusResponse,
  DeleteBackupSnapshotResponse,
  RunBackupResponse,
  UpdateBackupSettingsInput,
} from '../types/index.js';
import {
  BACKUP_RUN_PATH,
  BACKUP_SETTINGS_PATH,
  BACKUPS_PATH,
  buildBackupSnapshotPath,
} from './paths.js';
import type { Wb2AbortSignal } from './transport.js';

export interface BackupClientMethods {
  getBackups(options?: { signal?: Wb2AbortSignal }): Promise<BackupStatusResponse>;
  updateBackupSettings(
    input: UpdateBackupSettingsInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<BackupStatusResponse>;
  runBackup(options?: { signal?: Wb2AbortSignal }): Promise<RunBackupResponse>;
  deleteBackupSnapshot(
    filename: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<DeleteBackupSnapshotResponse>;
}

export function createBackupClientMethods(deps: {
  requestJson: <T>(
    path: string,
    options?: {
      method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      signal?: Wb2AbortSignal;
    },
  ) => Promise<T>;
}): BackupClientMethods {
  return {
    getBackups(options) {
      return deps.requestJson<BackupStatusResponse>(BACKUPS_PATH, options);
    },
    updateBackupSettings(input, options) {
      return deps.requestJson<BackupStatusResponse>(BACKUP_SETTINGS_PATH, {
        method: 'PUT',
        body: input,
        signal: options?.signal,
      });
    },
    runBackup(options) {
      return deps.requestJson<RunBackupResponse>(BACKUP_RUN_PATH, {
        method: 'POST',
        signal: options?.signal,
      });
    },
    deleteBackupSnapshot(filename, options) {
      return deps.requestJson<DeleteBackupSnapshotResponse>(buildBackupSnapshotPath(filename), {
        method: 'DELETE',
        signal: options?.signal,
      });
    },
  };
}
