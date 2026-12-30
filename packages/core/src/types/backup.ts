export const BACKUP_RETENTION_MIN = 1;
export const BACKUP_RETENTION_MAX = 365;

export type BackupTrigger = 'manual' | 'post-sync';

export type BackupSnapshotKind = 'backup' | 'pre-restore';

export interface BackupSettings {
  autoBackupEnabled: boolean;
  backupDir: string | null;
  effectiveBackupDir: string;
  isEnvOverride: boolean;
  retentionCount: number;
  lastBackupAt: string | null;
  lastBackupFilename: string | null;
  lastBackupSizeBytes: number | null;
  lastBackupTrigger: BackupTrigger | null;
  lastErrorAt: string | null;
  lastErrorMessage: string | null;
  updatedAt: string;
}

export interface UpdateBackupSettingsInput {
  autoBackupEnabled?: boolean;
  backupDir?: string | null;
  retentionCount?: number;
}

export interface BackupSnapshotInfo {
  filename: string;
  fullPath: string;
  kind: BackupSnapshotKind;
  sizeBytes: number;
  createdAt: string;
  restoreCommand: string;
}

export interface BackupStatusResponse {
  settings: BackupSettings;
  snapshots: BackupSnapshotInfo[];
  directoryWritable: boolean;
  directoryError: string | null;
}

export interface RunBackupResponse {
  snapshot: BackupSnapshotInfo;
  prunedFilenames: string[];
  settings: BackupSettings;
  snapshots: BackupSnapshotInfo[];
}

export interface DeleteBackupSnapshotResponse {
  deleted: true;
  filename: string;
  settings: BackupSettings;
  snapshots: BackupSnapshotInfo[];
}
