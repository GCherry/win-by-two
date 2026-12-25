import { createHash } from 'node:crypto';
import type {
  muscleBalanceSnapshots,
  personalRecords,
  strengthScoreSnapshots,
  workouts,
  workoutSets,
} from '../db/schema.js';

export type WorkoutInsert = typeof workouts.$inferInsert;
export type WorkoutSetInsert = typeof workoutSets.$inferInsert;
export type PersonalRecordInsert = typeof personalRecords.$inferInsert;
export type MuscleBalanceSnapshotInsert = typeof muscleBalanceSnapshots.$inferInsert;
export type StrengthScoreSnapshotInsert = typeof strengthScoreSnapshots.$inferInsert;

const LB_TO_KG = 0.45359237;
const MILE_TO_M = 1609.344;
const FOOT_TO_M = 0.3048;
const YARD_TO_M = 0.9144;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  return Number.isFinite(scaled) ? Math.round(scaled) / factor : value;
}

function safeAddSecondsIso(baseIso: string, durationSec: number): string {
  const baseMs = Date.parse(baseIso);
  if (!Number.isFinite(baseMs) || !Number.isFinite(durationSec)) {
    return baseIso;
  }
  const endMs = baseMs + durationSec * 1000;
  // ECMAScript Date valid range is ±8.64e15 ms.
  if (!Number.isFinite(endMs) || Math.abs(endMs) > 8_640_000_000_000_000) {
    return baseIso;
  }
  return new Date(endMs).toISOString();
}

function stableId(prefix: string, parts: readonly string[]): string {
  const hash = createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16);
  return `${prefix}:${hash}`;
}

export function normalizeWeightToKg(value: number | null, unit?: string | null): number | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  const normalizedUnit = unit?.trim().toLowerCase();
  if (
    normalizedUnit === 'lb' ||
    normalizedUnit === 'lbs' ||
    normalizedUnit === 'pound' ||
    normalizedUnit === 'pounds'
  ) {
    return roundTo(value * LB_TO_KG, 4);
  }
  return roundTo(value, 4);
}

export function normalizeDistanceToMeters(
  value: number | null,
  unit?: string | null,
): number | null {
  if (value === null || !Number.isFinite(value)) {
    return null;
  }
  const normalizedUnit = unit?.trim().toLowerCase();
  if (normalizedUnit === 'mi' || normalizedUnit === 'mile' || normalizedUnit === 'miles') {
    return roundTo(value * MILE_TO_M, 2);
  }
  if (
    normalizedUnit === 'km' ||
    normalizedUnit === 'kilometer' ||
    normalizedUnit === 'kilometers'
  ) {
    return roundTo(value * 1000, 2);
  }
  if (normalizedUnit === 'ft' || normalizedUnit === 'foot' || normalizedUnit === 'feet') {
    return roundTo(value * FOOT_TO_M, 2);
  }
  if (normalizedUnit === 'yd' || normalizedUnit === 'yard' || normalizedUnit === 'yards') {
    return roundTo(value * YARD_TO_M, 2);
  }
  return roundTo(value, 2);
}

export function extractMcpToolPayload(result: unknown): unknown {
  if (!isRecord(result)) {
    return result;
  }
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    return result.structuredContent;
  }
  if (Array.isArray(result.content)) {
    for (const block of result.content) {
      if (isRecord(block) && block.type === 'text' && typeof block.text === 'string') {
        const trimmed = block.text.trim();
        if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
          try {
            return JSON.parse(trimmed) as unknown;
          } catch {
            // Continue searching other blocks
          }
        }
      }
    }
  }
  return result;
}

function normalizeIsoTimestamp(value: unknown, fallbackIso: string): string {
  const str = asString(value);
  if (!str) return fallbackIso;
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return fallbackIso;
  return new Date(parsed).toISOString();
}

function extractDurationSec(item: Record<string, unknown>, startedAt: string, endedAt: string): number {
  const sec =
    asNumber(item.duration_sec) ??
    asNumber(item.duration_seconds) ??
    asNumber(item.durationSec);
  if (sec !== null && sec >= 0) {
    return Math.round(sec);
  }
  const mins = asNumber(item.duration_minutes) ?? asNumber(item.durationMinutes);
  if (mins !== null && mins >= 0) {
    const secs = mins * 60;
    if (Number.isFinite(secs)) {
      return Math.round(secs);
    }
  }
  const rawDuration = asNumber(item.duration);
  if (rawDuration !== null && rawDuration >= 0) {
    return Math.round(rawDuration);
  }
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(endedAt);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    return Math.round((endMs - startMs) / 1000);
  }
  return 0;
}

function extractMuscleGroups(item: Record<string, unknown>): string[] {
  const raw = item.muscle_groups ?? item.muscleGroups ?? item.muscles;
  if (!Array.isArray(raw)) {
    return [];
  }
  const unique = new Set<string>();
  for (const entry of raw) {
    if (typeof entry === 'string' && entry.trim()) {
      unique.add(entry.trim());
    } else if (isRecord(entry)) {
      const name = asString(entry.name ?? entry.muscle_group ?? entry.muscle);
      if (name) unique.add(name);
    }
  }
  return [...unique];
}

export interface FitbodWorkoutSummary {
  externalId: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  totalVolumeKg: number;
  muscleGroups: string[];
  raw: Record<string, unknown>;
}

export function parseFitbodWorkoutList(
  payload: unknown,
  fallbackNowIso: string,
): { summaries: FitbodWorkoutSummary[]; nextCursor: string | null } {
  const root = extractMcpToolPayload(payload);
  let items: unknown[] = [];
  let nextCursor: string | null = null;
  let defaultWeightUnit: string | null = null;

  if (Array.isArray(root)) {
    items = root;
  } else if (isRecord(root)) {
    if (Array.isArray(root.data)) {
      items = root.data;
    } else if (Array.isArray(root.workouts)) {
      items = root.workouts;
    } else if (Array.isArray(root.items)) {
      items = root.items;
    }
    const meta = isRecord(root.meta) ? root.meta : null;
    nextCursor =
      asString(meta?.next_cursor) ??
      asString(meta?.nextCursor) ??
      asString(root.next_cursor) ??
      asString(root.nextCursor) ??
      asString(root.cursor) ??
      asString(root.next_page_token) ??
      null;
    defaultWeightUnit = asString(meta?.weight_unit ?? root.weight_unit ?? root.unit);
  }

  const summaries: FitbodWorkoutSummary[] = [];
  for (const entry of items) {
    if (!isRecord(entry)) continue;
    const externalId =
      asString(entry.workout_id) ?? asString(entry.id) ?? asString(entry.workoutId);
    if (!externalId) continue;

    const startedAt = normalizeIsoTimestamp(
      entry.date_performed ??
        entry.started_at ??
        entry.startedAt ??
        entry.start_time ??
        entry.date,
      fallbackNowIso,
    );
    const endedAtRaw = entry.ended_at ?? entry.endedAt ?? entry.end_time;
    let endedAt = endedAtRaw ? normalizeIsoTimestamp(endedAtRaw, startedAt) : startedAt;
    const durationSec = extractDurationSec(entry, startedAt, endedAt);
    if (!endedAtRaw && durationSec > 0) {
      endedAt = safeAddSecondsIso(startedAt, durationSec);
    }

    const explicitKg = asNumber(entry.total_volume_kg) ?? asNumber(entry.volume_kg);
    const explicitLb = asNumber(entry.total_volume_lb) ?? asNumber(entry.total_volume_lbs);
    const genericVol = asNumber(entry.total_volume) ?? asNumber(entry.volume);
    const volUnit =
      asString(entry.volume_unit ?? entry.weight_unit ?? entry.unit) ?? defaultWeightUnit;

    const totalVolumeKg =
      explicitKg !== null
        ? roundTo(explicitKg, 4)
        : explicitLb !== null
          ? (normalizeWeightToKg(explicitLb, 'lb') ?? 0)
          : (normalizeWeightToKg(genericVol, volUnit) ?? 0);

    summaries.push({
      externalId,
      startedAt,
      endedAt,
      durationSec,
      totalVolumeKg,
      muscleGroups: extractMuscleGroups(entry),
      raw: entry,
    });
  }

  return { summaries, nextCursor };
}

export function parseFitbodWorkoutDetails(
  payload: unknown,
  summary: FitbodWorkoutSummary,
  nowIso: string,
): { workout: WorkoutInsert; sets: WorkoutSetInsert[] } {
  const extracted = extractMcpToolPayload(payload);
  const { unitsMeta, root, exercisesRaw, defaultWeightUnit } = unwrapFitbodWorkoutRoot(extracted);

  const workoutId = `fitbod:${summary.externalId}`;
  const startedAt = normalizeIsoTimestamp(
    root.date_performed ??
      root.started_at ??
      root.startedAt ??
      root.start_time ??
      root.date ??
      summary.startedAt,
    summary.startedAt,
  );
  const endedAtRaw = root.ended_at ?? root.endedAt ?? root.end_time;
  let endedAt = endedAtRaw ? normalizeIsoTimestamp(endedAtRaw, summary.endedAt) : summary.endedAt;
  const durationSec =
    extractDurationSec(root, startedAt, endedAt) || summary.durationSec;
  if (!endedAtRaw && durationSec > 0 && endedAt === startedAt) {
    endedAt = safeAddSecondsIso(startedAt, durationSec);
  }

  const defaultDistanceUnit = asString(unitsMeta?.distance ?? root.distance_unit);
  const defaultVolumeUnit = asString(unitsMeta?.volume ?? root.volume_unit ?? defaultWeightUnit);

  const sets: WorkoutSetInsert[] = [];
  const muscleSet = new Set<string>([
    ...summary.muscleGroups,
    ...extractMuscleGroups(root),
  ]);
  let computedVolumeKg = 0;
  let globalSetOrder = 1;

  for (const exercise of exercisesRaw) {
    if (!isRecord(exercise)) continue;
    const exerciseName =
      asString(exercise.exercise_name) ??
      asString(exercise.name) ??
      asString(exercise.exerciseName) ??
      'Unknown Exercise';

    const primaryMuscle = asString(
      exercise.muscle_group_name ??
        exercise.muscle_group ??
        exercise.primary_muscle ??
        exercise.muscleGroup,
    );
    if (primaryMuscle) {
      muscleSet.add(primaryMuscle);
    }

    const exerciseWeightUnit =
      asString(exercise.weight_unit ?? exercise.unit) ?? defaultWeightUnit;
    const exerciseDistanceUnit =
      asString(exercise.distance_unit) ?? defaultDistanceUnit;
    const rawSets = Array.isArray(exercise.breakdowns)
      ? exercise.breakdowns
      : Array.isArray(exercise.sets)
        ? exercise.sets
        : [];

    for (let i = 0; i < rawSets.length; i += 1) {
      const setItem = rawSets[i];
      if (!isRecord(setItem)) continue;

      const repsRaw = asNumber(setItem.reps);
      const reps = repsRaw !== null ? Math.round(repsRaw) : null;
      const weightKg = extractRawSetWeightKg(setItem, exerciseWeightUnit);

      const setDurationSec = (() => {
        const s =
          asNumber(setItem.duration_sec) ??
          asNumber(setItem.duration_seconds) ??
          asNumber(setItem.durationSec) ??
          asNumber(setItem.duration);
        return s !== null ? Math.round(s) : null;
      })();

      const distanceM = (() => {
        const dm = asNumber(setItem.distance_m) ?? asNumber(setItem.distanceM);
        if (dm !== null) return roundTo(dm, 2);
        const dkm = asNumber(setItem.distance_km);
        if (dkm !== null) return normalizeDistanceToMeters(dkm, 'km');
        const dmi = asNumber(setItem.distance_miles) ?? asNumber(setItem.distance_mi);
        if (dmi !== null) return normalizeDistanceToMeters(dmi, 'mi');
        const dg = asNumber(setItem.distance);
        const du = asString(setItem.distance_unit) ?? exerciseDistanceUnit;
        return normalizeDistanceToMeters(dg, du);
      })();

      if (weightKg !== null && weightKg > 0 && reps !== null && reps > 0) {
        const setVolume = weightKg * reps;
        if (Number.isFinite(setVolume) && Number.isFinite(computedVolumeKg + setVolume)) {
          computedVolumeKg += setVolume;
        }
      }

      const rawSetId = asString(setItem.id) ?? asString(setItem.set_id);
      const setOrder = asNumber(setItem.set_order ?? setItem.order) ?? globalSetOrder;
      const setId = rawSetId
        ? `fitbod:set:${summary.externalId}:${rawSetId}`
        : `fitbod:set:${summary.externalId}:${globalSetOrder}`;

      sets.push({
        id: setId,
        workoutId,
        exerciseName,
        setOrder: Math.round(setOrder),
        reps,
        weightKg,
        durationSec: setDurationSec,
        distanceM,
        rawJson: JSON.stringify(setItem),
      });
      globalSetOrder += 1;
    }
  }

  const rootExplicitKg = asNumber(root.total_volume_kg) ?? asNumber(root.volume_kg);
  const rootExplicitLb = asNumber(root.total_volume_lb) ?? asNumber(root.total_volume_lbs);
  const rootGenericVol = asNumber(root.total_volume) ?? asNumber(root.volume);
  const rootVolUnit = defaultVolumeUnit;

  const rootVolumeKg =
    rootExplicitKg !== null
      ? roundTo(rootExplicitKg, 4)
      : rootExplicitLb !== null
        ? normalizeWeightToKg(rootExplicitLb, 'lb')
        : normalizeWeightToKg(rootGenericVol, rootVolUnit);

  const totalVolumeKg =
    rootVolumeKg !== null && rootVolumeKg > 0
      ? rootVolumeKg
      : computedVolumeKg > 0
        ? roundTo(computedVolumeKg, 4)
        : summary.totalVolumeKg;

  const workout: WorkoutInsert = {
    id: workoutId,
    externalId: summary.externalId,
    startedAt,
    endedAt,
    durationSec,
    totalVolumeKg,
    muscleGroupsJson: JSON.stringify([...muscleSet]),
    rawJson: JSON.stringify(extracted),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  return { workout, sets };
}

export function parseFitbodPersonalRecords(
  payload: unknown,
  nowIso: string,
): PersonalRecordInsert[] {
  const root = extractMcpToolPayload(payload);
  let items: unknown[] = [];

  if (Array.isArray(root)) {
    items = root;
  } else if (isRecord(root)) {
    if (Array.isArray(root.personal_records)) {
      items = root.personal_records;
    } else if (Array.isArray(root.records)) {
      items = root.records;
    } else if (Array.isArray(root.prs)) {
      items = root.prs;
    } else if (Array.isArray(root.data)) {
      items = root.data;
    }
  }

  const rows: PersonalRecordInsert[] = [];
  for (const entry of items) {
    if (!isRecord(entry)) continue;
    const exerciseName =
      asString(entry.exercise_name) ??
      asString(entry.exerciseName) ??
      asString(entry.exercise) ??
      asString(entry.name);
    if (!exerciseName) continue;

    // Live Fitbod get_personal_records returns independent max_weight, max_reps, max_volume_set per exercise
    const hasLiveCompoundFields =
      entry.max_weight !== undefined ||
      entry.max_reps !== undefined ||
      entry.max_volume_set !== undefined;

    if (hasLiveCompoundFields) {
      const weightUnit = asString(entry.weight_unit ?? entry.unit);
      const exerciseKey = asString(entry.exercise_id) ?? exerciseName.toLowerCase();

      const maxWeight = asNumber(entry.max_weight);
      if (maxWeight !== null && maxWeight > 0) {
        const achievedAt = normalizeIsoTimestamp(
          entry.max_weight_at ?? entry.last_performed_at,
          nowIso,
        );
        rows.push({
          id: stableId('fitbod:pr', [exerciseKey, 'max_weight', achievedAt]),
          exerciseName,
          metricType: 'max_weight',
          value: normalizeWeightToKg(maxWeight, weightUnit) ?? maxWeight,
          unit: 'kg',
          achievedAt,
          workoutId: null,
          rawJson: JSON.stringify(entry),
          updatedAt: nowIso,
        });
      }

      const maxReps = asNumber(entry.max_reps);
      if (maxReps !== null && maxReps > 0) {
        const achievedAt = normalizeIsoTimestamp(
          entry.max_reps_at ?? entry.last_performed_at,
          nowIso,
        );
        rows.push({
          id: stableId('fitbod:pr', [exerciseKey, 'max_reps', achievedAt]),
          exerciseName,
          metricType: 'max_reps',
          value: Math.round(maxReps),
          unit: 'reps',
          achievedAt,
          workoutId: null,
          rawJson: JSON.stringify(entry),
          updatedAt: nowIso,
        });
      }

      const maxVolSet = asNumber(entry.max_volume_set);
      if (maxVolSet !== null && maxVolSet > 0) {
        const achievedAt = normalizeIsoTimestamp(
          entry.max_volume_set_at ?? entry.last_performed_at,
          nowIso,
        );
        rows.push({
          id: stableId('fitbod:pr', [exerciseKey, 'max_volume_set', achievedAt]),
          exerciseName,
          metricType: 'max_volume_set',
          value: normalizeWeightToKg(maxVolSet, weightUnit) ?? maxVolSet,
          unit: 'kg',
          achievedAt,
          workoutId: null,
          rawJson: JSON.stringify(entry),
          updatedAt: nowIso,
        });
      }
      continue;
    }

    const metricType =
      asString(entry.metric_type) ??
      asString(entry.metricType) ??
      asString(entry.record_type) ??
      asString(entry.type) ??
      'max_weight';

    const rawUnit = asString(entry.unit ?? entry.weight_unit);
    const weightKgExplicit = asNumber(entry.weight_kg) ?? asNumber(entry.value_kg);
    const weightLbExplicit = asNumber(entry.weight_lb) ?? asNumber(entry.weight_lbs);
    const rawValue =
      weightKgExplicit ??
      weightLbExplicit ??
      asNumber(entry.value) ??
      asNumber(entry.weight) ??
      asNumber(entry.estimated_1rm) ??
      asNumber(entry.score);
    if (rawValue === null) continue;

    const lowerMetric = metricType.toLowerCase();
    const lowerUnit = rawUnit?.toLowerCase();
    const isWeightMetric =
      weightKgExplicit !== null ||
      weightLbExplicit !== null ||
      lowerUnit === 'kg' ||
      lowerUnit === 'kgs' ||
      lowerUnit === 'lb' ||
      lowerUnit === 'lbs' ||
      lowerMetric.includes('weight') ||
      lowerMetric.includes('1rm') ||
      lowerMetric.includes('volume');

    const isDistanceMetric =
      lowerUnit === 'm' ||
      lowerUnit === 'km' ||
      lowerUnit === 'mi' ||
      lowerUnit === 'ft' ||
      lowerMetric.includes('distance');

    let value: number;
    let unit: string;
    if (isWeightMetric) {
      value =
        weightKgExplicit !== null
          ? roundTo(weightKgExplicit, 4)
          : weightLbExplicit !== null
            ? (normalizeWeightToKg(weightLbExplicit, 'lb') ?? rawValue)
            : (normalizeWeightToKg(rawValue, rawUnit) ?? rawValue);
      unit = 'kg';
    } else if (isDistanceMetric) {
      value = normalizeDistanceToMeters(rawValue, rawUnit) ?? rawValue;
      unit = 'm';
    } else {
      value = roundTo(rawValue, 4);
      unit = rawUnit ?? (lowerMetric.includes('rep') ? 'reps' : lowerMetric.includes('duration') ? 's' : 'count');
    }

    const achievedAt = normalizeIsoTimestamp(
      entry.achieved_at ?? entry.achievedAt ?? entry.date ?? entry.recorded_at,
      nowIso,
    );

    const externalWorkoutId = asString(entry.workout_id ?? entry.workoutId);
    const rawId = asString(entry.id);
    const id = rawId
      ? `fitbod:pr:${rawId}`
      : stableId('fitbod:pr', [exerciseName.toLowerCase(), metricType.toLowerCase(), achievedAt]);

    rows.push({
      id,
      exerciseName,
      metricType,
      value,
      unit,
      achievedAt,
      workoutId: externalWorkoutId ? `fitbod:${externalWorkoutId}` : null,
      rawJson: JSON.stringify(entry),
      updatedAt: nowIso,
    });
  }

  return rows;
}

export function parseFitbodMuscleBalance(
  payload: unknown,
  windowKey: string,
  capturedAt: string,
): MuscleBalanceSnapshotInsert[] {
  const root = extractMcpToolPayload(payload);
  const rootUnit = isRecord(root) ? asString(root.volume_unit ?? root.weight_unit ?? root.unit) : null;

  const entries: Array<{ muscleGroup: string; item: Record<string, unknown> }> = [];
  if (Array.isArray(root)) {
    for (const item of root) {
      if (!isRecord(item)) continue;
      const muscleGroup = asString(item.muscle_group ?? item.muscleGroup ?? item.muscle ?? item.name);
      if (muscleGroup) entries.push({ muscleGroup, item });
    }
  } else if (isRecord(root)) {
    const arr =
      (Array.isArray(root.groups) && root.groups) ||
      (Array.isArray(root.muscle_groups) && root.muscle_groups) ||
      (Array.isArray(root.muscleGroups) && root.muscleGroups) ||
      (Array.isArray(root.balance) && root.balance) ||
      (Array.isArray(root.muscles) && root.muscles) ||
      null;

    if (arr) {
      for (const item of arr) {
        if (!isRecord(item)) continue;
        const muscleGroup = asString(
          item.muscle_group_name ??
            item.muscle_group ??
            item.muscleGroup ??
            item.muscle ??
            item.name,
        );
        if (muscleGroup) entries.push({ muscleGroup, item });
      }
    } else if (isRecord(root.muscle_groups) || isRecord(root.muscles)) {
      const mapObj = (isRecord(root.muscle_groups) ? root.muscle_groups : root.muscles) as Record<
        string,
        unknown
      >;
      for (const [muscleGroup, val] of Object.entries(mapObj)) {
        if (isRecord(val)) {
          entries.push({ muscleGroup, item: val });
        } else {
          const num = asNumber(val);
          if (num !== null) {
            entries.push({ muscleGroup, item: { percentage: num } });
          }
        }
      }
    }
  }

  const parsed: MuscleBalanceSnapshotInsert[] = [];
  for (const { muscleGroup, item } of entries) {
    const volKgExplicit = asNumber(item.volume_kg) ?? asNumber(item.total_volume_kg);
    const volLbExplicit = asNumber(item.volume_lb) ?? asNumber(item.volume_lbs);
    const volGeneric = asNumber(item.value) ?? asNumber(item.volume) ?? asNumber(item.total_volume);
    const itemUnit = asString(item.volume_unit ?? item.weight_unit ?? item.unit) ?? rootUnit;

    const volumeKg =
      volKgExplicit !== null
        ? roundTo(volKgExplicit, 4)
        : volLbExplicit !== null
          ? (normalizeWeightToKg(volLbExplicit, 'lb') ?? 0)
          : (normalizeWeightToKg(volGeneric, itemUnit) ?? 0);

    const setsCount = Math.round(
      asNumber(item.set_count) ??
        asNumber(item.sets_count) ??
        asNumber(item.setsCount) ??
        asNumber(item.sets) ??
        0,
    );
    const percentage = roundTo(
      asNumber(item.normalized_value) ??
        asNumber(item.percentage) ??
        asNumber(item.pct) ??
        asNumber(item.share) ??
        0,
      2,
    );

    const id = `fitbod:balance:${windowKey}:${muscleGroup.toLowerCase().replace(/\s+/g, '_')}`;
    parsed.push({
      id,
      windowKey,
      muscleGroup,
      volumeKg,
      setsCount,
      percentage,
      rawJson: JSON.stringify(item),
      capturedAt,
    });
  }

  return parsed;
}

export function parseFitbodStrengthScore(
  payload: unknown,
  capturedAt: string,
): StrengthScoreSnapshotInsert | null {
  const root = extractMcpToolPayload(payload);
  if (!isRecord(root)) {
    return null;
  }

  const target = isRecord(root.summary) ? root.summary : root;
  const overallScore =
    asNumber(target.overall_strength) ??
    asNumber(target.overall_score) ??
    asNumber(target.overallScore) ??
    asNumber(target.strength_score) ??
    asNumber(target.strengthScore) ??
    asNumber(target.score);

  if (overallScore === null) {
    return null;
  }

  const muscleScores: Record<string, number> = {};
  const breakdown =
    target.muscle_group_data ??
    target.muscle_scores ??
    target.muscleScores ??
    target.muscles ??
    target.breakdown;

  if (isRecord(breakdown)) {
    for (const [muscle, val] of Object.entries(breakdown)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        muscleScores[muscle] = roundTo(val, 2);
      } else if (isRecord(val)) {
        const score = asNumber(val.score ?? val.strength_score ?? val.value);
        if (score !== null) {
          muscleScores[muscle] = roundTo(score, 2);
        }
      }
    }
  } else if (Array.isArray(breakdown)) {
    for (const entry of breakdown) {
      if (!isRecord(entry)) continue;
      const name = asString(
        entry.muscle_group_name ?? entry.muscle_group ?? entry.muscle ?? entry.name,
      );
      let score = asNumber(entry.score ?? entry.strength_score ?? entry.value);
      if (score === null && Array.isArray(entry.history) && entry.history.length > 0) {
        const latest = entry.history[0];
        if (isRecord(latest)) {
          score = asNumber(latest.strength_score ?? latest.score ?? latest.value);
        }
      }
      if (name && score !== null) {
        muscleScores[name] = roundTo(score, 2);
      }
    }
  }

  const effectiveCapturedAt = normalizeIsoTimestamp(
    target.calculated_at ??
      target.captured_at ??
      target.capturedAt ??
      target.updated_at ??
      target.date,
    capturedAt,
  );
  const dayKey = effectiveCapturedAt.slice(0, 10);

  return {
    id: `fitbod:strength:${dayKey}`,
    overallScore: roundTo(overallScore, 2),
    muscleScoresJson: JSON.stringify(muscleScores),
    rawJson: JSON.stringify(root),
    capturedAt: effectiveCapturedAt,
  };
}

function safeParseWorkoutRawJson(rawJson: string | null | undefined): Record<string, unknown> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function unwrapFitbodWorkoutRoot(extracted: unknown): {
  unitsMeta: Record<string, unknown> | null;
  root: Record<string, unknown>;
  exercisesRaw: unknown[];
  defaultWeightUnit: string | null;
} {
  const unitsMeta = isRecord(extracted) && isRecord(extracted.units) ? extracted.units : null;
  const root = isRecord(extracted)
    ? isRecord(extracted.data)
      ? extracted.data
      : isRecord(extracted.workout)
        ? extracted.workout
        : extracted
    : {};
  const exercisesRaw = Array.isArray(root.sets)
    ? root.sets
    : Array.isArray(root.exercises)
      ? root.exercises
      : Array.isArray(root.workout_exercises)
        ? root.workout_exercises
        : [];
  const defaultWeightUnit = asString(unitsMeta?.weight ?? root.weight_unit ?? root.unit);
  return { unitsMeta, root, exercisesRaw, defaultWeightUnit };
}

function extractFitbodWorkoutExercises(rawJson: string): {
  exercisesRaw: unknown[];
  defaultWeightUnit: string | null;
} {
  const extracted = safeParseWorkoutRawJson(rawJson);
  if (!extracted) {
    return { exercisesRaw: [], defaultWeightUnit: null };
  }
  const { exercisesRaw, defaultWeightUnit } = unwrapFitbodWorkoutRoot(extracted);
  return { exercisesRaw, defaultWeightUnit };
}

function extractRawSetWeightKg(
  setItem: Record<string, unknown>,
  fallbackUnit: string | null,
): number | null {
  const weightKgExplicit = asNumber(setItem.weight_kg) ?? asNumber(setItem.weightKg);
  if (weightKgExplicit !== null) return roundTo(weightKgExplicit, 4);
  const weightLbExplicit = asNumber(setItem.weight_lb) ?? asNumber(setItem.weight_lbs);
  if (weightLbExplicit !== null) return normalizeWeightToKg(weightLbExplicit, 'lb');
  const weightGeneric = asNumber(setItem.weight);
  const setWeightUnit = asString(setItem.weight_unit ?? setItem.unit) ?? fallbackUnit;
  return normalizeWeightToKg(weightGeneric, setWeightUnit);
}

export function extractMuscleLoadFromWorkoutRawJson(
  rawJson: string,
): Map<string, { volumeKg: number; setsCount: number }> {
  const map = new Map<string, { volumeKg: number; setsCount: number }>();
  const { exercisesRaw, defaultWeightUnit } = extractFitbodWorkoutExercises(rawJson);

  for (const rawEx of exercisesRaw) {
    if (!isRecord(rawEx)) continue;
    const muscleGroup = asString(
      rawEx.muscle_group_name ??
        rawEx.muscle_group ??
        rawEx.primary_muscle ??
        rawEx.muscleGroup,
    );
    if (!muscleGroup) continue;

    const exWeightUnit = asString(rawEx.weight_unit ?? rawEx.unit) ?? defaultWeightUnit;
    const breakdowns = Array.isArray(rawEx.breakdowns)
      ? rawEx.breakdowns
      : Array.isArray(rawEx.sets)
        ? rawEx.sets
        : [];

    let setsCount = 0;
    let volumeKg = 0;

    if (breakdowns.length > 0) {
      for (const rawSet of breakdowns) {
        if (!isRecord(rawSet)) continue;
        setsCount += 1;
        const repsRaw = asNumber(rawSet.reps);
        const reps = repsRaw !== null ? Math.round(repsRaw) : null;
        const weightKg = extractRawSetWeightKg(rawSet, exWeightUnit);
        if (reps !== null && reps > 0 && weightKg !== null && weightKg > 0) {
          volumeKg += weightKg * reps;
        }
      }
    } else {
      setsCount = 1;
    }

    const prev = map.get(muscleGroup) ?? { volumeKg: 0, setsCount: 0 };
    map.set(muscleGroup, {
      volumeKg: prev.volumeKg + volumeKg,
      setsCount: prev.setsCount + setsCount,
    });
  }

  return map;
}

export function extractExerciseMuscleGroupsFromWorkoutRawJson(
  rawJson: string,
): Map<string, string> {
  const map = new Map<string, string>();
  const { exercisesRaw } = extractFitbodWorkoutExercises(rawJson);

  for (const rawEx of exercisesRaw) {
    if (!isRecord(rawEx)) continue;
    const exerciseName = asString(rawEx.exercise_name ?? rawEx.name ?? rawEx.exerciseName);
    const muscleGroup = asString(
      rawEx.muscle_group_name ??
        rawEx.muscle_group ??
        rawEx.primary_muscle ??
        rawEx.muscleGroup,
    );
    if (!exerciseName || !muscleGroup) continue;
    const key = exerciseName.toLowerCase();
    if (!map.has(key)) {
      map.set(key, muscleGroup);
    }
  }

  return map;
}
