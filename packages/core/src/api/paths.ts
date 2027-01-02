import type { DataSourceId, FeedSourceFilter, TimeRange } from '../types/index.js';

export interface DashboardQueryParams {
  range?: TimeRange;
  month?: string;
}

export interface UnifiedFeedParams {
  range?: TimeRange;
  source?: FeedSourceFilter;
  includeDuplicates?: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

export interface PersonalRecordsParams {
  range?: TimeRange;
  exercise?: string;
  muscleGroup?: string;
  q?: string;
  limit?: number;
}

export interface BiometricsQueryParams {
  range?: TimeRange;
}

export function authRouteSegment(source: DataSourceId): string {
  return source === 'google-health' ? 'google' : source;
}

export function buildDashboardPath(params?: DashboardQueryParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  if (params?.month) {
    parts.push(`month=${encodeURIComponent(params.month)}`);
  }
  return parts.length > 0 ? `/api/dashboard?${parts.join('&')}` : '/api/dashboard';
}

export function buildUnifiedFeedPath(params?: UnifiedFeedParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  if (params?.source) {
    parts.push(`source=${encodeURIComponent(params.source)}`);
  }
  if (params?.includeDuplicates) {
    parts.push('includeDuplicates=true');
  }
  if (params?.from) {
    parts.push(`from=${encodeURIComponent(params.from)}`);
  }
  if (params?.to) {
    parts.push(`to=${encodeURIComponent(params.to)}`);
  }
  if (params?.limit !== undefined) {
    parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
  }
  return parts.length > 0
    ? `/api/workouts-activities?${parts.join('&')}`
    : '/api/workouts-activities';
}

export function buildPersonalRecordsPath(params?: PersonalRecordsParams): string {
  const parts: string[] = [];
  if (params?.range) {
    parts.push(`range=${encodeURIComponent(params.range)}`);
  }
  const exercise = params?.exercise?.trim();
  if (exercise) {
    parts.push(`exercise=${encodeURIComponent(exercise)}`);
  }
  const muscleGroup = params?.muscleGroup?.trim();
  if (muscleGroup) {
    parts.push(`muscleGroup=${encodeURIComponent(muscleGroup)}`);
  }
  const q = params?.q?.trim();
  if (q) {
    parts.push(`q=${encodeURIComponent(q)}`);
  }
  if (params?.limit !== undefined) {
    parts.push(`limit=${encodeURIComponent(String(params.limit))}`);
  }
  return parts.length > 0 ? `/api/personal-records?${parts.join('&')}` : '/api/personal-records';
}

export function buildBiometricsPath(params?: BiometricsQueryParams): string {
  if (params?.range) {
    return `/api/biometrics?range=${encodeURIComponent(params.range)}`;
  }
  return '/api/biometrics';
}

export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const GOOGLE_DRIVE_EXPORT_STATUS_PATH = '/api/export/google-drive/status';
export const GOOGLE_DRIVE_DISCONNECT_PATH = '/auth/google-drive/disconnect';
export const EXPORT_XLSX_PATH = '/api/export/xlsx';
export const EXPORT_GOOGLE_SHEETS_PATH = '/api/export/google-sheets';

export const BACKUPS_PATH = '/api/backups';
export const BACKUP_SETTINGS_PATH = '/api/backups/settings';
export const BACKUP_RUN_PATH = '/api/backups/run';

export function buildBackupSnapshotPath(filename: string): string {
  return `/api/backups/snapshots/${encodeURIComponent(filename)}`;
}

export const PELOTON_STATUS_PATH = '/api/peloton/status';
export const PELOTON_CONNECT_PATH = '/auth/peloton/connect';
export const PELOTON_DISCONNECT_PATH = '/auth/peloton/disconnect';
export const PELOTON_SYNC_PATH = '/api/sync/peloton';
