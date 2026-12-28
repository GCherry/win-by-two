import { computeSetVolumeKg } from '@wb2/core/domain';
import {
  asNumber,
  asString,
  extractDurationSec,
  extractFitbodWorkoutExercises,
  extractMcpToolPayload,
  extractMuscleGroups,
  extractRawSetWeightKg,
  isRecord,
  normalizeDistanceToMeters,
  normalizeIsoTimestamp,
  normalizeWeightToKg,
  roundTo,
  safeAddSecondsIso,
  unwrapFitbodWorkoutRoot,
  type WorkoutInsert,
  type WorkoutSetInsert,
} from './parser-utils.js';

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

      const setVolume = computeSetVolumeKg(weightKg, reps);
      if (setVolume !== null && Number.isFinite(computedVolumeKg + setVolume)) {
        computedVolumeKg += setVolume;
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
        const setVolume = computeSetVolumeKg(weightKg, reps);
        if (setVolume !== null && Number.isFinite(volumeKg + setVolume)) {
          volumeKg += setVolume;
        }
      }
    } else {
      setsCount = 1;
    }

    const prev = map.get(muscleGroup) ?? { volumeKg: 0, setsCount: 0 };
    const nextVolumeKg = prev.volumeKg + volumeKg;
    map.set(muscleGroup, {
      volumeKg: Number.isFinite(nextVolumeKg) ? nextVolumeKg : prev.volumeKg,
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
