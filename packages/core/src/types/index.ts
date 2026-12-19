export type UnitSystem = 'imperial' | 'metric';

export type TimeRange = '7D' | '30D' | '90D' | 'YTD' | 'All';

export type ThemePalette = 'mint-gold-black' | 'gold-black-white';

export type ThemeMode = 'dark' | 'light';

export type NavDestination =
  | 'dashboard'
  | 'workouts-biometrics'
  | 'ask-wb2'
  | 'export-excel'
  | 'settings';

export type DataSourceId = 'fitbod' | 'google-health';

export type SyncConnectionState =
  | 'connected'
  | 'syncing'
  | 'needs-reconnect'
  | 'disconnected'
  | 'error';

export type SyncErrorCode =
  | 'token_expired'
  | 'auth_revoked'
  | 'rate_limited'
  | 'upstream_error'
  | 'network_error'
  | 'missing_credentials';

export interface SyncSourceStatus {
  source: DataSourceId;
  label: string;
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  detail: string | null;
  lastAttemptAt?: string | null;
  refreshTokenExpiresAt?: string | null;
  expiringSoon?: boolean;
  errorCode?: SyncErrorCode | null;
  oauthConfigured?: boolean;
}

export type SyncTriggerMode = 'default' | 'full';

export interface SyncRunCounts {
  dailyMetrics: number;
  sleepSessions: number;
  activities: number;
  bodyMeasurements: number;
  workouts?: number;
  workoutSets?: number;
  personalRecords?: number;
  muscleBalanceSnapshots?: number;
  strengthScoreSnapshots?: number;
}

export interface SyncRunResult {
  source: DataSourceId;
  mode: 'backfill' | 'incremental' | 'full';
  status: SyncSourceStatus;
  counts: SyncRunCounts;
}

export interface ParallelSyncSourceOutcome {
  source: DataSourceId;
  outcome: 'synced' | 'skipped' | 'error';
  reason?: string;
  result?: SyncRunResult;
  errorCode?: SyncErrorCode;
  errorMessage?: string;
  status: SyncSourceStatus;
}

export interface ParallelSyncResponse {
  triggeredAt: string;
  onlyStale: boolean;
  results: Record<DataSourceId, ParallelSyncSourceOutcome>;
}

export interface StrengthScoreSnapshot {
  id: string;
  overallScore: number;
  muscleScores: Record<string, number>;
  capturedAt: string;
}

export interface HealthResponse {
  status: 'ok';
  service: 'wb2-server';
  version: string;
  timestamp: string;
  sources: SyncSourceStatus[];
}

export interface WorkoutSet {
  id: string;
  workoutId: string;
  exerciseName: string;
  reps: number | null;
  weightKg: number | null;
  durationSec: number | null;
  distanceM: number | null;
}

export interface Workout {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  totalVolumeKg: number;
  muscleGroups: string[];
}

export interface Activity {
  id: string;
  source: DataSourceId;
  name: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  distanceM: number | null;
  caloriesKcal: number | null;
}

export interface HealthMetric {
  date: string;
  steps: number | null;
  activeZoneMinutes: number | null;
  restingHeartRateBpm: number | null;
  hrvMs: number | null;
  bodyWeightKg: number | null;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserTargets {
  workoutsPerWeek: number | null;
  dailySteps: number | null;
  weeklyAzm: number | null;
  sleepSec: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  dailyCaloriesKcal: number | null;
}

export interface AppSettings {
  unitSystem: UnitSystem;
  themePalette: ThemePalette;
  themeMode: ThemeMode;
  timeRange: TimeRange;
  targets: UserTargets;
  updatedAt: string;
}

export interface UpdateAppSettingsInput {
  unitSystem?: UnitSystem;
  themePalette?: ThemePalette;
  themeMode?: ThemeMode;
  timeRange?: TimeRange;
  targets?: Partial<UserTargets>;
}

export type DedupRecordKind = 'workout' | 'activity';

export type DedupMatchReason = 'cross-source-overlap' | 'in-source-cardio';

export type DedupOverrideAction =
  | 'prefer-primary'
  | 'prefer-fitbod'
  | 'prefer-google-health'
  | 'keep-both';

export interface DedupOverride {
  id: string;
  primaryRecordId: string;
  secondaryRecordId: string;
  action: DedupOverrideAction;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertDedupOverrideInput {
  primaryRecordId: string;
  secondaryRecordId: string;
  action: DedupOverrideAction;
}

export interface UnifiedActivityRecord {
  id: string;
  kind: DedupRecordKind;
  source: DataSourceId;
  name: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  totalVolumeKg: number | null;
  muscleGroups: string[];
  distanceM: number | null;
  caloriesKcal: number | null;
  setsCount: number;
  dedupGroupId: string | null;
  isDuplicate: boolean;
}

export interface DedupGroup {
  dedupGroupId: string;
  reason: DedupMatchReason;
  primary: UnifiedActivityRecord;
  duplicates: UnifiedActivityRecord[];
  activeOverride: DedupOverride | null;
}

export interface DedupGroupsResponse {
  groups: DedupGroup[];
  suppressedPairs: DedupOverride[];
  counts: {
    groupCount: number;
    duplicateRecordCount: number;
    overrideCount: number;
  };
}

export interface UnifiedFeedItem extends UnifiedActivityRecord {
  duplicateCount: number;
  linkedDuplicates: UnifiedActivityRecord[];
  matchReason: DedupMatchReason | null;
  activeOverride: DedupOverride | null;
}

export interface UnifiedFeedResponse {
  includeDuplicates: boolean;
  items: UnifiedFeedItem[];
  counts: {
    totalRaw: number;
    totalDeduplicated: number;
    hiddenDuplicates: number;
    workouts: number;
    activities: number;
  };
}

