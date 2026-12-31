import type {
  DailyBiometricBaselinePair,
  DailyMetricRow,
  DatedSleepSessionRow,
} from '../db/fitness-reader/index.js';
import { addDaysToUtcDateStr } from '../domain/window.js';
import { compareUtf16 } from '../shared/sort.js';
import { meanOf } from '../shared/stats.js';
import type {
  ExportActivityRow,
  ExportDailyRollupRow,
  ExportWorkoutRow,
} from './data-types.js';
import { finiteOrNull } from './validation.js';

const CONTINUOUS_DAILY_ROLLUP_MAX_DAYS = 400;

export function buildExportDailyRollup(params: {
  windowStartDate: string;
  windowDays: number;
  dailyByDate: ReadonlyMap<string, DailyMetricRow>;
  sleepByDate: ReadonlyMap<string, DatedSleepSessionRow>;
  bodyByDate: ReadonlyMap<string, { weightKg: number | null; bodyFatPct: number | null }>;
  perDayBaselines: ReadonlyMap<string, DailyBiometricBaselinePair>;
  exportWorkouts: readonly ExportWorkoutRow[];
  exportActivities: readonly ExportActivityRow[];
}): ExportDailyRollupRow[] {
  const {
    windowStartDate,
    windowDays,
    dailyByDate,
    sleepByDate,
    bodyByDate,
    perDayBaselines,
    exportWorkouts,
    exportActivities,
  } = params;

  const workoutsByDate = new Map<string, { count: number; volumeKg: number }>();
  for (const w of exportWorkouts) {
    const prev = workoutsByDate.get(w.date) ?? { count: 0, volumeKg: 0 };
    workoutsByDate.set(w.date, {
      count: prev.count + 1,
      volumeKg: prev.volumeKg + w.totalVolumeKg,
    });
  }
  const activitiesByDate = new Map<string, { count: number; durationSec: number }>();
  for (const a of exportActivities) {
    const prev = activitiesByDate.get(a.date) ?? { count: 0, durationSec: 0 };
    activitiesByDate.set(a.date, {
      count: prev.count + 1,
      durationSec: prev.durationSec + a.durationSec,
    });
  }

  let rollupDates: string[];
  if (windowDays <= CONTINUOUS_DAILY_ROLLUP_MAX_DAYS) {
    rollupDates = [];
    for (let i = 0; i < windowDays; i += 1) {
      rollupDates.push(addDaysToUtcDateStr(windowStartDate, i));
    }
  } else {
    const active = new Set<string>([
      ...dailyByDate.keys(),
      ...sleepByDate.keys(),
      ...bodyByDate.keys(),
      ...workoutsByDate.keys(),
      ...activitiesByDate.keys(),
    ]);
    rollupDates = [...active].sort(compareUtf16);
  }

  return rollupDates.map((date) => {
    const dm = dailyByDate.get(date);
    const sl = sleepByDate.get(date);
    const bd = bodyByDate.get(date);
    const wk = workoutsByDate.get(date);
    const ac = activitiesByDate.get(date);
    const dayBaselines = perDayBaselines.get(date);
    const hasRhr = dm !== undefined && finiteOrNull(dm.restingHeartRateBpm) !== null;
    const hasHrv = dm !== undefined && finiteOrNull(dm.hrvMs) !== null;

    return {
      date,
      steps: dm ? finiteOrNull(dm.steps) : null,
      activeZoneMinutes: dm ? finiteOrNull(dm.activeZoneMinutes) : null,
      caloriesKcal: dm ? finiteOrNull(dm.caloriesKcal) : null,
      restingHeartRateBpm: dm ? finiteOrNull(dm.restingHeartRateBpm) : null,
      rhrBaselineLowBpm: hasRhr ? (dayBaselines?.rhr.min ?? null) : null,
      rhrBaselineHighBpm: hasRhr ? (dayBaselines?.rhr.max ?? null) : null,
      hrvMs: dm ? finiteOrNull(dm.hrvMs) : null,
      hrvBaselineLowMs: hasHrv ? (dayBaselines?.hrv.min ?? null) : null,
      hrvBaselineHighMs: hasHrv ? (dayBaselines?.hrv.max ?? null) : null,
      sleepDurationSec: sl ? finiteOrNull(sl.durationSec) : null,
      sleepEfficiencyPct: sl ? finiteOrNull(sl.efficiency) : null,
      deepSleepSec: sl ? finiteOrNull(sl.deepSec) : null,
      lightSleepSec: sl ? finiteOrNull(sl.lightSec) : null,
      remSleepSec: sl ? finiteOrNull(sl.remSec) : null,
      awakeSleepSec: sl ? finiteOrNull(sl.awakeSec) : null,
      weightKg: bd?.weightKg ?? null,
      bodyFatPct: bd?.bodyFatPct ?? null,
      workoutsCount: wk?.count ?? 0,
      workoutVolumeKg: wk?.volumeKg ?? 0,
      activitiesCount: ac?.count ?? 0,
      activityDurationSec: ac?.durationSec ?? 0,
    };
  });
}

function finiteMean<T>(rows: readonly T[], pick: (row: T) => number | null): number | null {
  return meanOf(rows.map((r) => finiteOrNull(pick(r))).filter((v): v is number => v !== null));
}

export function computeExportMetricAverages(params: {
  dailyInWindow: readonly DailyMetricRow[];
  primarySleepSessions: readonly DatedSleepSessionRow[];
}) {
  const { dailyInWindow, primarySleepSessions } = params;
  return {
    avgSleepSec: finiteMean(primarySleepSessions, (s) => s.durationSec),
    avgSleepEfficiencyPct: finiteMean(primarySleepSessions, (s) => s.efficiency),
    avgHrvMs: finiteMean(dailyInWindow, (r) => r.hrvMs),
    avgRhrBpm: finiteMean(dailyInWindow, (r) => r.restingHeartRateBpm),
    avgSteps: finiteMean(dailyInWindow, (r) => r.steps),
    avgAzm: finiteMean(dailyInWindow, (r) => r.activeZoneMinutes),
    avgCaloriesKcal: finiteMean(dailyInWindow, (r) => r.caloriesKcal),
  };
}
