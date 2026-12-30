import type {
  BiometricBaselineRange,
  MuscleLoadItem,
  PelotonConnectionStatus,
  SyncSourceStatus,
} from '@wb2/core/types';
import type { ValidatedExportRequest } from './validation.js';

export interface ExportWorkoutRow {
  id: string;
  date: string;
  startedAt: string;
  durationSec: number;
  totalVolumeKg: number;
  setsCount: number;
  muscleGroups: string[];
}

export interface ExportWorkoutSetRow {
  date: string;
  workoutId: string;
  exerciseName: string;
  muscleGroup: string | null;
  setOrder: number;
  reps: number | null;
  weightKg: number | null;
  volumeKg: number | null;
  durationSec: number | null;
  distanceM: number | null;
}

export interface ExportActivityRow {
  id: string;
  date: string;
  startedAt: string;
  name: string;
  durationSec: number;
  distanceM: number | null;
  caloriesKcal: number | null;
  source: string;
  pelotonClassTitle?: string | null;
  pelotonInstructor?: string | null;
  pelotonDiscipline?: string | null;
  pelotonTotalOutputKj?: number | null;
  pelotonIsTotalWorkPr?: boolean | null;
  pelotonAvgOutputWatts?: number | null;
  pelotonAvgCadenceRpm?: number | null;
  pelotonAvgResistancePct?: number | null;
  pelotonStriveScore?: number | null;
  pelotonFtpWatts?: number | null;
  pelotonLeaderboardRank?: number | null;
}

export interface ExportPrRow {
  id: string;
  date: string;
  achievedAt: string;
  exerciseName: string;
  metricType: string;
  value: number;
  unit: string;
  workoutId: string | null;
}

export interface ExportDailyRollupRow {
  date: string;
  steps: number | null;
  activeZoneMinutes: number | null;
  caloriesKcal: number | null;
  restingHeartRateBpm: number | null;
  rhrBaselineLowBpm: number | null;
  rhrBaselineHighBpm: number | null;
  hrvMs: number | null;
  hrvBaselineLowMs: number | null;
  hrvBaselineHighMs: number | null;
  sleepDurationSec: number | null;
  sleepEfficiencyPct: number | null;
  deepSleepSec: number | null;
  lightSleepSec: number | null;
  remSleepSec: number | null;
  awakeSleepSec: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  workoutsCount: number;
  workoutVolumeKg: number;
  activitiesCount: number;
  activityDurationSec: number;
}

export interface LoadedExportData {
  request: ValidatedExportRequest;
  title: string;
  filename: string;
  exportedAt: string;
  exportedAtDate: Date;
  windowStartDate: string;
  windowEndDate: string;
  windowDays: number;
  sources: SyncSourceStatus[];
  pelotonStatus?: PelotonConnectionStatus;
  pelotonRowsInRange?: number;
  fitbodRowsInRange: number;
  googleHealthRowsInRange: number;
  workouts: ExportWorkoutRow[];
  workoutSets: ExportWorkoutSetRow[];
  activities: ExportActivityRow[];
  personalRecords: ExportPrRow[];
  dailyRollup: ExportDailyRollupRow[];
  muscleLoad: MuscleLoadItem[];
  latestStrengthScore: number | null;
  latestWeightKg: number | null;
  weightDeltaKg: number | null;
  latestBodyFatPct: number | null;
  rhrBaseline: BiometricBaselineRange;
  hrvBaseline: BiometricBaselineRange;
  avgSleepSec: number | null;
  avgSleepEfficiencyPct: number | null;
  avgHrvMs: number | null;
  avgRhrBpm: number | null;
  avgSteps: number | null;
  avgAzm: number | null;
  avgCaloriesKcal: number | null;
}
