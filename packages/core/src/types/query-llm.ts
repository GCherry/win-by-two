import type {
  ConversationMessage,
  DataSourceId,
  StrengthScoreSnapshot,
  SyncConnectionState,
  TimeRange,
  UnitSystem,
  UserTargets,
} from './core.js';
import type { BiometricBaselineRange, MuscleLoadItem, MuscleLoadSource } from './dashboard.js';
import type { UnifiedFeedItem } from './feed.js';
import type { PelotonEnrichmentSummary, PelotonFreshness } from './peloton.js';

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
  peloton?: PelotonFreshness;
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
  peloton?: PelotonEnrichmentSummary | null;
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
  pelotonSessionsCount?: number;
  pelotonTotalOutputKj?: number | null;
  pelotonOutputPrCount?: number;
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
  pelotonEnrichedCount?: number;
  pelotonStandaloneCount?: number;
  pelotonTotalOutputKj?: number | null;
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
  pelotonSessionsCount?: number;
  pelotonOutputKj?: number | null;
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
  pelotonWorkouts?: number;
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

