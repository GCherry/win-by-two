import type { TimeRange, UnitSystem } from './core.js';

export type ExportTabId =
  | 'summary'
  | 'daily-rollup'
  | 'workouts'
  | 'workout-sets'
  | 'activities'
  | 'prs';

export type ExportPresetId = 'full' | 'shareable' | 'custom';

export type ExportDateMode = 'preset' | 'custom';

export interface ExportWorkbookRequest {
  preset?: ExportPresetId;
  tabs?: ExportTabId[];
  dateMode?: ExportDateMode;
  range?: TimeRange;
  from?: string;
  to?: string;
  unitSystem?: UnitSystem;
}

export interface ExportXlsxResult {
  bytes: Uint8Array;
  filename: string;
  contentType: string;
}

export type GoogleDriveConnectionState = 'connected' | 'needs-reconnect' | 'disconnected';

export interface GoogleDriveExportStatus {
  source: 'google-drive';
  label: 'Google Drive';
  state: GoogleDriveConnectionState;
  oauthConfigured: boolean;
  refreshTokenExpiresAt: string | null;
  expiringSoon: boolean;
  detail: string | null;
}

export interface GoogleSheetsExportResponse {
  fileId: string;
  fileName: string;
  webViewLink: string;
  exportedAt: string;
  tabs: ExportTabId[];
  rangeLabel: string;
}

export type ExportErrorCode =
  | 'invalid_request'
  | 'missing_credentials'
  | 'token_expired'
  | 'auth_revoked'
  | 'drive_api_disabled'
  | 'storage_quota_exceeded'
  | 'rate_limited'
  | 'upstream_error'
  | 'network_error';
