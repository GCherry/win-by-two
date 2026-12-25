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

export const LB_TO_KG = 0.45359237;
export const MILE_TO_M = 1609.344;
export const FOOT_TO_M = 0.3048;
export const YARD_TO_M = 0.9144;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

export function asNumber(value: unknown): number | null {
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

export function roundTo(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const scaled = value * factor;
  return Number.isFinite(scaled) ? Math.round(scaled) / factor : value;
}

export function safeAddSecondsIso(baseIso: string, durationSec: number): string {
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

export function stableId(prefix: string, parts: readonly string[]): string {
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

export function normalizeIsoTimestamp(value: unknown, fallbackIso: string): string {
  const str = asString(value);
  if (!str) return fallbackIso;
  const parsed = Date.parse(str);
  if (!Number.isFinite(parsed)) return fallbackIso;
  return new Date(parsed).toISOString();
}

export function extractDurationSec(item: Record<string, unknown>, startedAt: string, endedAt: string): number {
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

export function extractMuscleGroups(item: Record<string, unknown>): string[] {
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

export function safeParseWorkoutRawJson(rawJson: string | null | undefined): Record<string, unknown> | null {
  if (!rawJson) return null;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function unwrapFitbodWorkoutRoot(extracted: unknown): {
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

export function extractFitbodWorkoutExercises(rawJson: string): {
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

export function extractRawSetWeightKg(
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
