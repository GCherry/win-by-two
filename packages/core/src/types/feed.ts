import type { DataSourceId, TimeRange } from './core.js';
import type { PelotonEnrichmentSummary, PelotonSessionDetail } from './peloton.js';

export type ActivityRecordSource = DataSourceId | 'peloton';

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
  source: ActivityRecordSource;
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

export type FeedSourceFilter = 'all' | DataSourceId | 'peloton';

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
  peloton?: PelotonEnrichmentSummary | null;
}

export interface UnifiedFeedResponse {
  includeDuplicates: boolean;
  items: UnifiedFeedItem[];
  hasPelotonData?: boolean;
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
  muscleGroup: string | null;
  metricType: string;
  value: number;
  unit: string;
  achievedAt: string;
  workoutId: string | null;
}

export interface PersonalRecordMuscleGroupSummary {
  muscleGroup: string;
  prCount: number;
  exerciseCount: number;
}

export interface PersonalRecordExerciseDirectoryItem {
  exerciseName: string;
  muscleGroup: string | null;
  prCount: number;
}

export interface PersonalRecordsResponse {
  range: TimeRange;
  exercise: string | null;
  muscleGroup: string | null;
  q: string | null;
  totalCount: number;
  exercises: string[];
  muscleGroups: PersonalRecordMuscleGroupSummary[];
  exerciseDirectory: PersonalRecordExerciseDirectoryItem[];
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
  peloton?: PelotonSessionDetail | null;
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
  peloton?: PelotonSessionDetail | null;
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
