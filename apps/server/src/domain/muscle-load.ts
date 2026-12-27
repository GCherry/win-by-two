import { MUSCLE_NEGLECTED_THRESHOLD_PCT } from '@wb2/core/domain';
import type { MuscleLoadItem, MuscleLoadSource, TimeRange } from '@wb2/core/types';
import { extractMuscleLoadFromWorkoutRawJson } from '../fitbod/parsers.js';
import { compareUtf16 } from '../shared/sort.js';
import { compareTimestampsAsc } from './window.js';

export interface RawMuscleLoadEntry {
  muscleGroup: string;
  volumeKg: number;
  setsCount: number;
  percentageHint?: number;
}

export interface MuscleLoadWorkoutInput {
  id: string;
  rawJson: string;
  muscleGroupsJson: string;
  totalVolumeKg: number;
}

export interface MuscleLoadSnapshotInput {
  windowKey: string;
  muscleGroup: string;
  volumeKg: number;
  setsCount: number;
  percentage: number;
  capturedAt: string;
}

export interface ComputedMuscleLoad {
  windowKey: string;
  source: MuscleLoadSource;
  allItems: MuscleLoadItem[];
  neglectedItems: MuscleLoadItem[];
  neglected: MuscleLoadItem | null;
}

function roundTo(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function finiteNonNegative(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } catch {
    // Ignore malformed JSON arrays stored in fallback muscle_groups_json
  }
  return [];
}

/**
 * Canonical set volume formula matching Fitbod ingestion and workout detail.
 * Requires finite non-negative weight and strictly positive reps (`reps > 0`).
 */
export function computeSetVolumeKg(
  weightKg: number | null,
  reps: number | null,
): number | null {
  if (
    weightKg === null ||
    !Number.isFinite(weightKg) ||
    weightKg < 0 ||
    reps === null ||
    !Number.isFinite(reps) ||
    reps <= 0
  ) {
    return null;
  }
  return weightKg * reps;
}

/**
 * Ranks all muscle groups before any caller slicing, computes `% of top muscle`,
 * uses UTF-16 code-unit tie-breaking, and avoids flagging all-zero groups as neglected.
 */
export function finalizeMuscleLoadItems(
  source: MuscleLoadSource,
  rawItems: readonly RawMuscleLoadEntry[],
): {
  source: MuscleLoadSource;
  allItems: MuscleLoadItem[];
  neglectedItems: MuscleLoadItem[];
  neglected: MuscleLoadItem | null;
} {
  if (rawItems.length === 0) {
    return { source: 'none', allItems: [], neglectedItems: [], neglected: null };
  }

  const sanitized = rawItems.map((item) => ({
    muscleGroup: item.muscleGroup,
    volumeKg: finiteNonNegative(item.volumeKg),
    setsCount: finiteNonNegative(item.setsCount),
    percentageHint: finiteNonNegative(item.percentageHint),
  }));

  const hasVolume = sanitized.some((item) => item.volumeKg > 0);
  const hasSets = sanitized.some((item) => item.setsCount > 0);
  const useHint = !hasVolume && !hasSets && sanitized.some((item) => item.percentageHint > 0);

  const sorted = [...sanitized].sort((a, b) => {
    if (useHint) {
      return (
        b.percentageHint - a.percentageHint ||
        compareUtf16(a.muscleGroup, b.muscleGroup)
      );
    }
    if (hasVolume && b.volumeKg !== a.volumeKg) {
      return b.volumeKg - a.volumeKg;
    }
    if (b.setsCount !== a.setsCount) {
      return b.setsCount - a.setsCount;
    }
    return compareUtf16(a.muscleGroup, b.muscleGroup);
  });

  const topMetric = useHint
    ? sorted[0]!.percentageHint
    : hasVolume
      ? sorted[0]!.volumeKg
      : sorted[0]!.setsCount;

  const allItems: MuscleLoadItem[] = sorted.map((entry) => {
    const metricVal = useHint
      ? entry.percentageHint
      : hasVolume
        ? entry.volumeKg
        : entry.setsCount;
    const percentage = topMetric > 0 ? Math.min(100, Math.round((metricVal / topMetric) * 100)) : 0;
    const neglected =
      topMetric > 0 && sorted.length >= 2 && percentage < MUSCLE_NEGLECTED_THRESHOLD_PCT;
    return {
      muscleGroup: entry.muscleGroup,
      volumeKg: roundTo(entry.volumeKg, 1),
      setsCount: Math.round(entry.setsCount),
      percentage,
      neglected,
    };
  });

  const neglectedItems = allItems
    .filter((item) => item.neglected)
    .sort((a, b) => a.percentage - b.percentage || compareUtf16(a.muscleGroup, b.muscleGroup));

  return {
    source,
    allItems,
    neglectedItems,
    neglected: neglectedItems[0] ?? null,
  };
}

function aggregateWorkoutsMuscleLoad(
  workoutsInWindow: readonly MuscleLoadWorkoutInput[],
  setCountsByWorkoutId: ReadonlyMap<string, number>,
): RawMuscleLoadEntry[] {
  const aggregate = new Map<string, { volumeKg: number; setsCount: number }>();

  for (const w of workoutsInWindow) {
    const fromRaw = extractMuscleLoadFromWorkoutRawJson(w.rawJson);
    if (fromRaw.size > 0) {
      for (const [group, stats] of fromRaw.entries()) {
        const prev = aggregate.get(group) ?? { volumeKg: 0, setsCount: 0 };
        aggregate.set(group, {
          volumeKg: prev.volumeKg + finiteNonNegative(stats.volumeKg),
          setsCount: prev.setsCount + finiteNonNegative(stats.setsCount),
        });
      }
      continue;
    }

    const fallbackGroups = parseStringArray(w.muscleGroupsJson);
    if (fallbackGroups.length > 0) {
      const volShare = finiteNonNegative(w.totalVolumeKg) / fallbackGroups.length;
      const setsShare = finiteNonNegative(setCountsByWorkoutId.get(w.id)) / fallbackGroups.length;
      for (const group of fallbackGroups) {
        const prev = aggregate.get(group) ?? { volumeKg: 0, setsCount: 0 };
        aggregate.set(group, {
          volumeKg: prev.volumeKg + volShare,
          setsCount: prev.setsCount + setsShare,
        });
      }
    }
  }

  return [...aggregate.entries()].map(([muscleGroup, stats]) => ({
    muscleGroup,
    volumeKg: stats.volumeKg,
    setsCount: stats.setsCount,
  }));
}

function selectLatestSnapshotRows(
  snapshotRows: readonly MuscleLoadSnapshotInput[],
  windowKey: string,
): MuscleLoadSnapshotInput[] {
  const matching = snapshotRows.filter((row) => row.windowKey === windowKey);
  if (matching.length === 0) {
    return [];
  }
  let latestCapturedAt = matching[0]!.capturedAt;
  for (let i = 1; i < matching.length; i += 1) {
    if (compareTimestampsAsc(matching[i]!.capturedAt, latestCapturedAt) > 0) {
      latestCapturedAt = matching[i]!.capturedAt;
    }
  }
  return matching.filter((row) => row.capturedAt === latestCapturedAt);
}

export const VALID_MUSCLE_WINDOW_KEYS = ['4w', '52w'] as const;
export type MuscleWindowKey = (typeof VALID_MUSCLE_WINDOW_KEYS)[number];

function finalizeSnapshotRows(
  windowKey: MuscleWindowKey,
  rows: readonly MuscleLoadSnapshotInput[],
): ComputedMuscleLoad {
  let maxRawPct = 0;
  for (const row of rows) {
    if (Number.isFinite(row.percentage) && row.percentage > maxRawPct) {
      maxRawPct = row.percentage;
    }
  }
  const scaleFactor = maxRawPct > 0 && maxRawPct <= 1 ? 100 : 1;
  const source: MuscleLoadSource = windowKey === '52w' ? 'snapshot-52w' : 'snapshot-4w';
  const finalized = finalizeMuscleLoadItems(
    source,
    rows.map((row) => ({
      muscleGroup: row.muscleGroup,
      volumeKg: finiteNonNegative(row.volumeKg),
      setsCount: finiteNonNegative(row.setsCount),
      percentageHint: finiteNonNegative(row.percentage) * scaleFactor,
    })),
  );
  return { windowKey, ...finalized };
}

export interface ComputeMuscleLoadOptions {
  range: TimeRange;
  workoutsInWindow: readonly MuscleLoadWorkoutInput[];
  setCountsByWorkoutId: ReadonlyMap<string, number>;
  snapshotRows: readonly MuscleLoadSnapshotInput[];
  explicitWindowKey?: MuscleWindowKey;
}

/**
 * Canonical muscle-load computation shared by Dashboard and `queryMuscleBalance`.
 * Default precedence is workouts -> snapshots (`4w` for 7D/30D, `52w` otherwise, with alternate fallback).
 * When an explicit `explicitWindowKey` is passed, snapshots for that key are preferred first.
 */
export function computeMuscleLoad(options: ComputeMuscleLoadOptions): ComputedMuscleLoad {
  const defaultWindowKey: MuscleWindowKey =
    options.range === '7D' || options.range === '30D' ? '4w' : '52w';
  const validExplicitKey: MuscleWindowKey | undefined =
    options.explicitWindowKey !== undefined &&
    VALID_MUSCLE_WINDOW_KEYS.includes(options.explicitWindowKey)
      ? options.explicitWindowKey
      : undefined;
  const resolvedWindowKey: MuscleWindowKey = validExplicitKey ?? defaultWindowKey;

  if (validExplicitKey) {
    const explicitRows = selectLatestSnapshotRows(options.snapshotRows, validExplicitKey);
    if (explicitRows.length > 0) {
      return finalizeSnapshotRows(validExplicitKey, explicitRows);
    }
  }

  const workoutItems = aggregateWorkoutsMuscleLoad(
    options.workoutsInWindow,
    options.setCountsByWorkoutId,
  );
  if (workoutItems.length > 0) {
    return {
      windowKey: resolvedWindowKey,
      ...finalizeMuscleLoadItems('workouts', workoutItems),
    };
  }

  const preferredRows = selectLatestSnapshotRows(options.snapshotRows, resolvedWindowKey);
  if (preferredRows.length > 0) {
    return finalizeSnapshotRows(resolvedWindowKey, preferredRows);
  }

  const fallbackKey = resolvedWindowKey === '4w' ? '52w' : '4w';
  const fallbackRows = selectLatestSnapshotRows(options.snapshotRows, fallbackKey);
  if (fallbackRows.length > 0) {
    return finalizeSnapshotRows(fallbackKey, fallbackRows);
  }

  return {
    windowKey: resolvedWindowKey,
    source: 'none',
    allItems: [],
    neglectedItems: [],
    neglected: null,
  };
}
