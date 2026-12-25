import type { SyncSourceStatus, TimeRange } from './core.js';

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
