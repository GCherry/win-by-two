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

export type FeedSourceFilter = 'all' | DataSourceId;

export interface KeptBothLink {
  override: DedupOverride;
  linkedRecord: UnifiedActivityRecord;
  matchReason: DedupMatchReason;
}

export interface UnifiedFeedItem extends UnifiedActivityRecord {
  duplicateCount: number;
  linkedDuplicates: UnifiedActivityRecord[];
  matchReason: DedupMatchReason | null;
  activeOverride: DedupOverride | null;
  keptBothLinks?: KeptBothLink[];
  prCount?: number;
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

export interface PersonalRecordItem {
  id: string;
  exerciseName: string;
  metricType: string;
  value: number;
  unit: string;
  achievedAt: string;
  workoutId: string | null;
}

export interface PersonalRecordsResponse {
  range: TimeRange;
  exercise: string | null;
  totalCount: number;
  exercises: string[];
  records: PersonalRecordItem[];
}

export interface WorkoutSetDetail {
  id: string;
  setOrder: number;
  exerciseName: string;
  reps: number | null;
  weightKg: number | null;
  durationSec: number | null;
  distanceM: number | null;
  volumeKg: number | null;
  isPr: boolean;
  prMetricTypes: string[];
}

export interface WorkoutExerciseGroup {
  exerciseName: string;
  muscleGroup: string | null;
  setsCount: number;
  totalVolumeKg: number;
  sets: WorkoutSetDetail[];
  prs: PersonalRecordItem[];
}

export interface WorkoutDetailResponse {
  workout: UnifiedFeedItem;
  exerciseCount: number;
  setsCount: number;
  exercises: WorkoutExerciseGroup[];
  prs: PersonalRecordItem[];
}

export interface ActivitySessionMetrics {
  exerciseType: string | null;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  activeZoneMinutes: number | null;
  steps: number | null;
  elevationGainM: number | null;
}

export interface ActivityDetailResponse {
  activity: UnifiedFeedItem;
  metrics: ActivitySessionMetrics;
}

export interface BiometricDayRow {
  date: string;
  sleepDurationSec: number | null;
  sleepEfficiencyPct: number | null;
  sleepDeepSec: number | null;
  sleepLightSec: number | null;
  sleepRemSec: number | null;
  sleepAwakeSec: number | null;
  hrvMs: number | null;
  restingHeartRateBpm: number | null;
  steps: number | null;
  activeZoneMinutes: number | null;
  caloriesKcal: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
}

export interface BiometricsResponse {
  range: TimeRange;
  windowStartDate: string;
  windowEndDate: string;
  days: BiometricDayRow[];
}

export interface UpsertDedupOverrideResponse {
  override: DedupOverride;
  group: DedupGroup | null;
}

export interface DeleteDedupOverrideResponse {
  deleted: boolean;
  id: string;
}

export type BaselineRangeSource = 'google' | 'derived-30d' | 'insufficient';

export type BaselineRangeStatus =
  | 'in-range'
  | 'above'
  | 'below'
  | 'building'
  | 'no-data';

export interface BiometricBaselineRange {
  min: number | null;
  max: number | null;
  source: BaselineRangeSource;
  sampleCount: number;
  minRequiredSamples: number;
  status: BaselineRangeStatus;
}

export interface DashboardAvailability {
  hasFitbodData: boolean;
  hasGoogleHealthData: boolean;
  fitbodWorkoutCount: number;
  googleHealthDayCount: number;
  hasAnyFitbodCache: boolean;
  hasAnyGoogleHealthCache: boolean;
}

export interface DashboardOverview {
  totalVolumeKg: number | null;
  workoutsCount: number;
  workoutsTargetWeekly: number | null;
  workoutsTargetPeriod: number | null;
  workoutsWeeklyAvg: number | null;
  strengthScore: number | null;
  strengthScoreDelta: number | null;
  strengthScoreCapturedAt: string | null;
  avgDailySteps: number | null;
  stepsTargetDaily: number | null;
  totalAzm: number | null;
  azmTargetWeekly: number | null;
  azmTargetPeriod: number | null;
  azmWeeklyAvg: number | null;
  weightDeltaKg: number | null;
}

export interface DashboardSleepSummary {
  avgDurationSec: number | null;
  avgEfficiencyPct: number | null;
  avgDeepSec: number | null;
  avgLightSec: number | null;
  avgRemSec: number | null;
  avgAwakeSec: number | null;
  targetSec: number | null;
  nightsCount: number;
}

export interface DashboardRecoverySummary {
  latestHrvMs: number | null;
  avgHrvMs: number | null;
  hrvRange: BiometricBaselineRange;
  latestRhrBpm: number | null;
  avgRhrBpm: number | null;
  rhrRange: BiometricBaselineRange;
  daysCount: number;
}

export interface DashboardBodySummary {
  latestWeightKg: number | null;
  weightDeltaKg: number | null;
  latestBodyFatPct: number | null;
  bodyFatDeltaPct: number | null;
  targetWeightKg: number | null;
  targetBodyFatPct: number | null;
  measuredAt: string | null;
}

export interface DashboardCaloriesSummary {
  avgDailyKcal: number | null;
  targetDailyKcal: number | null;
  daysCount: number;
}

export interface DashboardDailyTargets {
  sleep: DashboardSleepSummary;
  recovery: DashboardRecoverySummary;
  body: DashboardBodySummary;
  calories: DashboardCaloriesSummary;
}

export type WaveGranularity = 'day' | 'week' | 'month';

export interface DualWavePoint {
  bucketKey: string;
  label: string;
  startDate: string;
  endDate: string;
  volumeKg: number | null;
  hrvMs: number | null;
  workoutCount: number;
}

export interface DashboardPersonalRecord {
  id: string;
  exerciseName: string;
  metricType: string;
  value: number;
  unit: string;
  achievedAt: string;
}

export type MuscleLoadSource = 'workouts' | 'snapshot-4w' | 'snapshot-52w' | 'none';

export interface MuscleLoadItem {
  muscleGroup: string;
  volumeKg: number;
  setsCount: number;
  percentage: number;
  neglected: boolean;
}

export interface DashboardMuscleLoad {
  source: MuscleLoadSource;
  items: MuscleLoadItem[];
  neglected: MuscleLoadItem | null;
}

export interface AttendanceCalendarDay {
  date: string;
  dayOfMonth: number;
  fitbodWorkouts: number;
  cardioActivities: number;
}

export interface AttendanceCalendarMonth {
  month: string;
  label: string;
  daysInMonth: number;
  firstWeekday: number;
  days: AttendanceCalendarDay[];
}

export interface DashboardResponse {
  range: TimeRange;
  windowStartDate: string;
  windowEndDate: string;
  windowDays: number;
  generatedAt: string;
  sources: {
    fitbod: SyncSourceStatus;
    googleHealth: SyncSourceStatus;
  };
  availability: DashboardAvailability;
  overview: DashboardOverview;
  dailyTargets: DashboardDailyTargets;
  waveGranularity: WaveGranularity;
  waveSeries: DualWavePoint[];
  recentPrs: DashboardPersonalRecord[];
  muscleLoad: DashboardMuscleLoad;
  attendance: AttendanceCalendarMonth;
}
