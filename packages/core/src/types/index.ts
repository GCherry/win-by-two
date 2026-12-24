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

export type ConversationRole = 'user' | 'assistant';

export interface ConversationSourceProvenance {
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  freshnessLabel?: string;
}

export type ConversationAnswerMode = 'tool-calling' | 'snapshot-fallback';

export interface ConversationMessageProvenance {
  queries?: QueryName[];
  windowRange?: TimeRange;
  from?: string | null;
  to?: string | null;
  sources?: Partial<Record<DataSourceId, ConversationSourceProvenance>>;
  partialSource?: boolean;
  provider?: string | null;
  model?: string | null;
  mode?: ConversationAnswerMode | null;
  fallbackReason?: string | null;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: ConversationRole;
  content: string;
  metadata: ConversationMessageProvenance | null;
  createdAt: string;
}

export interface ConversationSummary extends Conversation {
  messageCount: number;
  lastMessagePreview: string | null;
}

export interface ConversationDetail extends Conversation {
  messages: ConversationMessage[];
}

export interface ConversationContextMessage {
  id: string;
  role: ConversationRole;
  content: string;
  metadata: ConversationMessageProvenance | null;
  createdAt: string;
}

export interface ConversationContextWindow {
  maxMessages: number;
  totalMessages: number;
  truncatedCount: number;
  messages: ConversationContextMessage[];
}

export interface AppendConversationMessageInput {
  role: ConversationRole;
  content: string;
  metadata?: ConversationMessageProvenance | null;
}

export interface CreateConversationInput {
  title?: string;
  initialMessage?: AppendConversationMessageInput;
}

export interface ConversationListResponse {
  conversations: ConversationSummary[];
}

export interface DeleteConversationResponse {
  deleted: true;
  id: string;
}

export interface ClearConversationsResponse {
  deletedCount: number;
}

export interface BenchmarkQuestionChip {
  id: string;
  label: string;
  prompt: string;
  queryHint: QueryName;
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

export type BaselineRangeSource = 'google' | `derived-${number}d` | 'insufficient';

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

export type QueryName =
  | 'recent-training'
  | 'muscle-balance'
  | 'exercise-progress'
  | 'recovery'
  | 'activity-balance'
  | 'body-trends'
  | 'rollup'
  | 'status';

export interface QueryWindow {
  range: TimeRange;
  from: string | null;
  to: string;
}

export interface SourceFreshness {
  source: DataSourceId;
  label: string;
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  freshnessLabel: string;
  isStale: boolean;
  hasData: boolean;
  warning: string | null;
}

export interface QueryFreshnessMetadata {
  queriedAt: string;
  unitSystem: UnitSystem;
  partialSource: boolean;
  warnings: string[];
  sources: Record<DataSourceId, SourceFreshness>;
}

export interface QueryEnvelope<TData> {
  query: QueryName;
  params: Record<string, unknown>;
  freshness: QueryFreshnessMetadata;
  data: TData;
}

export interface QueryWorkoutSummary {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  durationLabel: string;
  totalVolumeKg: number;
  totalVolumeLabel: string;
  muscleGroups: string[];
  setsCount: number;
  exercisesCount: number;
  isDuplicate: boolean;
}

export interface QueryTopExercise {
  exerciseName: string;
  setsCount: number;
  totalReps: number;
  totalVolumeKg: number;
  totalVolumeLabel: string;
  maxWeightKg: number | null;
  maxWeightLabel: string | null;
}

export interface QueryPersonalRecordItem {
  id: string;
  exerciseName: string;
  metricType: string;
  value: number;
  unit: string;
  formattedValue: string;
  achievedAt: string;
  workoutId: string | null;
}

export interface RecentTrainingQueryData {
  window: QueryWindow;
  workoutCount: number;
  hiddenDuplicates: number;
  totalDurationSec: number;
  totalDurationLabel: string;
  totalVolumeKg: number;
  totalVolumeLabel: string;
  workouts: QueryWorkoutSummary[];
  topExercises: QueryTopExercise[];
  personalRecords: QueryPersonalRecordItem[];
}

export interface MuscleBalanceQueryData {
  windowKey: string;
  source: MuscleLoadSource;
  muscles: MuscleLoadItem[];
  neglectedMuscles: MuscleLoadItem[];
  strengthScore: StrengthScoreSnapshot | null;
}

export interface RecoveryMetricRange {
  latest: number | null;
  avg: number | null;
  min: number | null;
  max: number | null;
  baseline: BiometricBaselineRange;
}

export interface RecoverySleepSummary {
  nightsCount: number;
  avgDurationSec: number | null;
  avgDurationLabel: string | null;
  minDurationSec: number | null;
  maxDurationSec: number | null;
  avgEfficiencyPct: number | null;
  targetSec: number | null;
  targetLabel: string | null;
  targetDeltaSec: number | null;
}

export interface RecoveryDailyEntry {
  date: string;
  hrvMs: number | null;
  restingHeartRateBpm: number | null;
  sleepDurationSec: number | null;
  sleepDurationLabel: string | null;
  sleepEfficiencyPct: number | null;
}

export interface RecoveryQueryData {
  window: QueryWindow;
  baselineDays: number;
  sleep: RecoverySleepSummary;
  hrv: RecoveryMetricRange;
  rhr: RecoveryMetricRange;
  daily: RecoveryDailyEntry[];
}

export interface ActivityBalanceQueryData {
  window: QueryWindow;
  fitbodWorkoutsCount: number;
  fitbodDurationSec: number;
  fitbodDurationLabel: string;
  fitbodVolumeKg: number;
  fitbodVolumeLabel: string;
  googleActivitiesCount: number;
  googleDurationSec: number;
  googleDurationLabel: string;
  googleDistanceM: number;
  googleDistanceLabel: string;
  googleCaloriesKcal: number;
  dedup: {
    totalRaw: number;
    totalDeduplicated: number;
    hiddenDuplicates: number;
  };
  dailyActivity: {
    daysCount: number;
    avgDailySteps: number | null;
    totalSteps: number;
    stepsTargetDaily: number | null;
    totalAzm: number;
    avgDailyAzm: number | null;
    azmTargetWeekly: number | null;
  };
  recentItems: UnifiedFeedItem[];
}

export interface BodyTrendMetricSummary {
  sampleCount: number;
  start: number | null;
  latest: number | null;
  delta: number | null;
  min: number | null;
  max: number | null;
  avg: number | null;
  latestLabel: string | null;
  target: number | null;
  targetLabel: string | null;
}

export interface BodyTrendSeriesPoint {
  date: string;
  weightKg: number | null;
  weightLabel: string | null;
  bodyFatPct: number | null;
  caloriesKcal: number | null;
}

export interface BodyTrendsQueryData {
  window: QueryWindow;
  weight: BodyTrendMetricSummary;
  bodyFatPct: BodyTrendMetricSummary;
  dailyCaloriesKcal: BodyTrendMetricSummary;
  series: BodyTrendSeriesPoint[];
}

export type RollupPeriod = 'weekly' | 'monthly';

export interface RollupBucket {
  periodKey: string;
  startDate: string;
  endDate: string;
  workoutsCount: number;
  workoutDurationSec: number;
  workoutVolumeKg: number;
  workoutVolumeLabel: string;
  activitiesCount: number;
  activityDurationSec: number;
  activityDistanceM: number;
  activityDistanceLabel: string;
  activityCaloriesKcal: number;
  avgDailySteps: number | null;
  totalAzm: number;
  avgSleepSec: number | null;
  avgSleepLabel: string | null;
  avgRhrBpm: number | null;
  avgHrvMs: number | null;
  avgCaloriesKcal: number | null;
  latestWeightKg: number | null;
  latestWeightLabel: string | null;
}

export interface RollupQueryData {
  period: RollupPeriod;
  window: QueryWindow;
  buckets: RollupBucket[];
}

export interface CacheTableCounts {
  workouts: number;
  workoutSets: number;
  personalRecords: number;
  muscleBalanceSnapshots: number;
  strengthScoreSnapshots: number;
  dailyHealthMetrics: number;
  sleepSessions: number;
  activities: number;
  bodyMeasurements: number;
}

export interface CacheStatusQueryData {
  unitSystem: UnitSystem;
  defaultTimeRange: TimeRange;
  targets: UserTargets;
  tableCounts: CacheTableCounts;
}

export interface ExerciseProgressSessionPoint {
  workoutId: string;
  date: string;
  startedAt: string;
  exerciseName: string;
  setsCount: number;
  totalReps: number;
  maxWeightKg: number | null;
  maxWeightLabel: string | null;
  totalVolumeKg: number;
  totalVolumeLabel: string;
  estimated1RmKg: number | null;
  estimated1RmLabel: string | null;
}

export interface ExerciseProgressQueryData {
  exerciseQuery: string;
  matchedExercises: string[];
  availableExercises: string[];
  window: QueryWindow;
  sessionsCount: number;
  bestWeightKg: number | null;
  bestWeightLabel: string | null;
  bestEstimated1RmKg: number | null;
  bestEstimated1RmLabel: string | null;
  weightDeltaKg: number | null;
  totalVolumeKg: number;
  totalVolumeLabel: string;
  sessions: ExerciseProgressSessionPoint[];
  personalRecords: QueryPersonalRecordItem[];
}

export type LlmProviderId =
  | 'none'
  | 'ollama'
  | 'gemini'
  | 'anthropic'
  | 'openai'
  | 'openai-compatible';

export type ByoLlmProviderId = 'gemini' | 'anthropic' | 'openai' | 'openai-compatible';

export type LlmApiKeySource = 'env' | 'saved' | 'none';

export interface LlmProviderKeyStatus {
  provider: ByoLlmProviderId;
  configured: boolean;
  source: LlmApiKeySource;
  hasEnvKey: boolean;
  hasSavedKey: boolean;
}

export interface LlmSettingsResponse {
  activeProvider: LlmProviderId;
  activeModel: string | null;
  ready: boolean;
  notReadyReason: string | null;
  allowLanHttp: boolean;
  ollama: {
    baseUrl: string;
    model: string;
  };
  gemini: {
    model: string;
    key: LlmProviderKeyStatus;
  };
  anthropic: {
    model: string;
    key: LlmProviderKeyStatus;
  };
  openai: {
    model: string;
    key: LlmProviderKeyStatus;
  };
  openaiCompatible: {
    baseUrl: string;
    model: string;
    key: LlmProviderKeyStatus;
  };
  updatedAt: string;
}

export interface UpdateLlmSettingsInput {
  activeProvider?: LlmProviderId;
  ollama?: {
    baseUrl?: string;
    model?: string;
  };
  gemini?: {
    model?: string;
    apiKey?: string | null;
  };
  anthropic?: {
    model?: string;
    apiKey?: string | null;
  };
  openai?: {
    model?: string;
    apiKey?: string | null;
  };
  openaiCompatible?: {
    baseUrl?: string;
    model?: string;
    apiKey?: string | null;
  };
}

export interface OllamaModelInfo {
  name: string;
  sizeBytes?: number;
  modifiedAt?: string;
  parameterSize?: string;
  family?: string;
}

export interface OllamaModelsResponse {
  baseUrl: string;
  reachable: boolean;
  models: OllamaModelInfo[];
  error: string | null;
}

export interface LlmConnectionTestResponse {
  ok: boolean;
  provider: LlmProviderId;
  model: string | null;
  latencyMs: number;
  message: string;
  toolsHint?: 'supported' | 'fallback-ready' | 'unknown';
}

export interface AskWb2StreamRequest {
  conversationId?: string | null;
  prompt: string;
  range?: TimeRange;
}

export type AskWb2StreamEvent =
  | {
      type: 'start';
      conversationId: string;
      userMessageId: string;
      provider: LlmProviderId;
      model: string;
      partialSource: boolean;
      warnings: string[];
    }
  | {
      type: 'tool_start';
      callId: string;
      tool: QueryName;
      args: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      callId: string;
      tool: QueryName;
      ok: boolean;
      summary: string;
    }
  | {
      type: 'fallback';
      mode: 'snapshot-fallback';
      reason: string;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'done';
      conversationId: string;
      message: ConversationMessage;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };
