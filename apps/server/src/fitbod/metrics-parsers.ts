import {
  asNumber,
  asString,
  extractMcpToolPayload,
  isRecord,
  normalizeDistanceToMeters,
  normalizeIsoTimestamp,
  normalizeWeightToKg,
  roundTo,
  stableId,
  type MuscleBalanceSnapshotInsert,
  type PersonalRecordInsert,
  type StrengthScoreSnapshotInsert,
} from './parser-utils.js';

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

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function pickMuscleGroupField(record: Record<string, unknown>): string | null {
  return (
    asNonEmptyString(record.muscle_group_name) ??
    asNonEmptyString(record.muscle_group) ??
    asNonEmptyString(record.primary_muscle) ??
    asNonEmptyString(record.muscleGroup) ??
    asNonEmptyString(record.body_part) ??
    asNonEmptyString(record.bodyPart)
  );
}

/**
 * Extracts a body-part (`muscleGroup`) label from a cached `personal_records.raw_json` payload.
 * Returns `null` on malformed JSON or when no string muscle-group field is present.
 */
export function extractMuscleGroupFromPersonalRecordRawJson(rawJson: string): string | null {
  if (!rawJson) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    // Intentionally ignore malformed rawJson on read so unparseable cached rows degrade to null.
    return null;
  }
  if (!isRecord(parsed)) return null;
  const direct = pickMuscleGroupField(parsed);
  if (direct) return direct;
  if (isRecord(parsed.exercise)) {
    return pickMuscleGroupField(parsed.exercise);
  }
  return null;
}
