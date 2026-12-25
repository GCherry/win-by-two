import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  DEDUP_CROSS_SOURCE_DURATION_TOLERANCE,
  DEDUP_CROSS_SOURCE_START_WINDOW_MS,
  DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS,
  TIME_RANGES,
} from '@wb2/core/domain';
import type {
  DataSourceId,
  DedupGroup,
  DedupGroupsResponse,
  DedupMatchReason,
  DedupOverride,
  DedupOverrideAction,
  DedupRecordKind,
  FeedSourceFilter,
  KeptBothLink,
  TimeRange,
  UnifiedActivityRecord,
  UnifiedFeedItem,
  UnifiedFeedResponse,
  UpsertDedupOverrideInput,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { activities, dedupOverrides, personalRecords, workouts, workoutSets } from '../db/schema.js';
import { parseDatePrefix, resolveUtcDateWindow } from '../domain/window.js';

export { resolveUtcDateWindow };
export type PersonalRecordRow = typeof personalRecords.$inferSelect;

const VALID_FEED_SOURCES: readonly FeedSourceFilter[] = ['all', 'fitbod', 'google-health'];
const POSITIVE_INT_RE = /^\d+$/;
const PR_MATCH_WINDOW_PAD_MS = 3_600_000;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

/**
 * Matches PR rows to a workout by explicit `workoutId`, or for live Fitbod compound PRs
 * (`workoutId === null`) by case-insensitive exercise name on the same UTC date or within ±1h.
 * Lives here (and is re-exported by workouts/query.ts) to keep module imports acyclic.
 */
export function matchPersonalRecordsForWorkout(
  workout: { id: string; startedAt: string; endedAt: string },
  exerciseNamesLower: ReadonlySet<string>,
  allPrs: readonly PersonalRecordRow[],
): PersonalRecordRow[] {
  const workoutDate = workout.startedAt.slice(0, 10);
  const startMs = Date.parse(workout.startedAt);
  const endMs = Date.parse(workout.endedAt);
  const hasStartWindow = Number.isFinite(startMs);
  const windowStartMs = hasStartWindow ? startMs - PR_MATCH_WINDOW_PAD_MS : NaN;
  const windowEndMs = hasStartWindow
    ? Math.max(startMs, Number.isFinite(endMs) ? endMs : startMs) + PR_MATCH_WINDOW_PAD_MS
    : NaN;

  const matched = new Map<string, PersonalRecordRow>();
  for (const pr of allPrs) {
    if (pr.workoutId === workout.id) {
      matched.set(pr.id, pr);
      continue;
    }
    if (pr.workoutId !== null) {
      continue;
    }
    const exerciseLower = pr.exerciseName.trim().toLowerCase();
    if (!exerciseNamesLower.has(exerciseLower)) {
      continue;
    }
    const sameUtcDate = pr.achievedAt.slice(0, 10) === workoutDate;
    const achievedMs = Date.parse(pr.achievedAt);
    const withinTimeWindow =
      hasStartWindow &&
      Number.isFinite(achievedMs) &&
      achievedMs >= windowStartMs &&
      achievedMs <= windowEndMs;
    if (sameUtcDate || withinTimeWindow) {
      matched.set(pr.id, pr);
    }
  }

  return [...matched.values()].sort(
    (a, b) =>
      b.achievedAt.localeCompare(a.achievedAt) ||
      a.exerciseName.localeCompare(b.exerciseName) ||
      a.metricType.localeCompare(b.metricType) ||
      a.id.localeCompare(b.id),
  );
}

const VALID_OVERRIDE_ACTIONS: readonly DedupOverrideAction[] = [
  'prefer-primary',
  'prefer-fitbod',
  'prefer-google-health',
  'keep-both',
];

export class DedupValidationError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'DedupValidationError';
  }
}

interface InternalRecord extends UnifiedActivityRecord {
  startedAtMs: number;
  rawJsonLength: number;
}

interface CandidateEdge {
  aId: string;
  bId: string;
  reason: DedupMatchReason;
  preferUpdatedAt: string | null;
  startDiffMs: number;
}

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sha256Short(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

export function buildDedupOverrideId(idA: string, idB: string): string {
  const sorted = [idA, idB].sort(compareUtf16);
  return `dedup-override:${sha256Short(sorted)}`;
}

export function buildDedupGroupId(memberIds: readonly string[]): string {
  const sorted = [...memberIds].sort(compareUtf16);
  return `dedup:${sha256Short(sorted)}`;
}

export function isCrossSourceOverlap(
  workout: { startedAtMs: number; durationSec: number },
  activity: { startedAtMs: number; durationSec: number },
): boolean {
  if (
    !Number.isFinite(workout.startedAtMs) ||
    !Number.isFinite(activity.startedAtMs) ||
    !Number.isFinite(workout.durationSec) ||
    !Number.isFinite(activity.durationSec) ||
    workout.durationSec < 0 ||
    activity.durationSec < 0
  ) {
    return false;
  }
  const startDiffMs = Math.abs(workout.startedAtMs - activity.startedAtMs);
  if (startDiffMs > DEDUP_CROSS_SOURCE_START_WINDOW_MS) {
    return false;
  }

  const maxDuration = Math.max(workout.durationSec, activity.durationSec);
  if (maxDuration === 0) {
    return workout.durationSec === 0 && activity.durationSec === 0;
  }
  const durationDiff = Math.abs(workout.durationSec - activity.durationSec);
  // Compare with tiny epsilon guard for floating-point boundaries like 0.2 * 3000
  return durationDiff <= maxDuration * DEDUP_CROSS_SOURCE_DURATION_TOLERANCE + 1e-9;
}

export function isInSourceCardioDuplicate(
  a: { startedAtMs: number; totalVolumeKg: number | null },
  b: { startedAtMs: number; totalVolumeKg: number | null },
): boolean {
  if (a.totalVolumeKg !== 0 || b.totalVolumeKg !== 0) {
    return false;
  }
  if (!Number.isFinite(a.startedAtMs) || !Number.isFinite(b.startedAtMs)) {
    return false;
  }
  return Math.abs(a.startedAtMs - b.startedAtMs) <= DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS;
}

function parseMuscleGroups(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

function deriveWorkoutDisplayName(muscleGroups: readonly string[], totalVolumeKg: number): string {
  if (totalVolumeKg === 0) {
    return muscleGroups.length > 0 ? `${muscleGroups[0]} (Cardio)` : 'Fitbod Cardio';
  }
  if (muscleGroups.length > 0) {
    return `Fitbod: ${muscleGroups.slice(0, 2).join(' & ')}`;
  }
  return 'Fitbod Workout';
}

function rowToOverride(row: typeof dedupOverrides.$inferSelect): DedupOverride {
  return {
    id: row.id,
    primaryRecordId: row.primaryRecordId,
    secondaryRecordId: row.secondaryRecordId,
    action: row.action as DedupOverrideAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function loadInternalRecordsWithExercises(db: Wb2Database): {
  records: InternalRecord[];
  exerciseNamesByWorkoutId: Map<string, Set<string>>;
} {
  const workoutRows = db.select().from(workouts).all();
  const activityRows = db.select().from(activities).all();
  const setRows = db
    .select({
      workoutId: workoutSets.workoutId,
      exerciseName: workoutSets.exerciseName,
    })
    .from(workoutSets)
    .all();

  const setCounts = new Map<string, number>();
  const exerciseNamesByWorkoutId = new Map<string, Set<string>>();
  for (const row of setRows) {
    setCounts.set(row.workoutId, (setCounts.get(row.workoutId) ?? 0) + 1);
    const normalized = row.exerciseName.trim().toLowerCase();
    if (!normalized) continue;
    let set = exerciseNamesByWorkoutId.get(row.workoutId);
    if (!set) {
      set = new Set<string>();
      exerciseNamesByWorkoutId.set(row.workoutId, set);
    }
    set.add(normalized);
  }

  const records: InternalRecord[] = [];

  for (const w of workoutRows) {
    const muscleGroups = parseMuscleGroups(w.muscleGroupsJson);
    records.push({
      id: w.id,
      kind: 'workout',
      source: 'fitbod',
      name: deriveWorkoutDisplayName(muscleGroups, w.totalVolumeKg),
      startedAt: w.startedAt,
      endedAt: w.endedAt,
      durationSec: w.durationSec,
      totalVolumeKg: w.totalVolumeKg,
      muscleGroups,
      distanceM: null,
      caloriesKcal: null,
      setsCount: setCounts.get(w.id) ?? 0,
      dedupGroupId: w.dedupGroupId,
      isDuplicate: w.isDuplicate,
      startedAtMs: Date.parse(w.startedAt),
      rawJsonLength: w.rawJson.length,
    });
  }

  for (const a of activityRows) {
    records.push({
      id: a.id,
      kind: 'activity',
      source: (a.source === 'fitbod' ? 'fitbod' : 'google-health') as DataSourceId,
      name: a.name,
      startedAt: a.startedAt,
      endedAt: a.endedAt,
      durationSec: a.durationSec,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: a.distanceM,
      caloriesKcal: a.caloriesKcal,
      setsCount: 0,
      dedupGroupId: a.dedupGroupId,
      isDuplicate: a.isDuplicate,
      startedAtMs: Date.parse(a.startedAt),
      rawJsonLength: a.rawJson.length,
    });
  }

  return { records, exerciseNamesByWorkoutId };
}

function loadInternalRecords(db: Wb2Database): InternalRecord[] {
  return loadInternalRecordsWithExercises(db).records;
}

function toPublicRecord(rec: InternalRecord): UnifiedActivityRecord {
  return {
    id: rec.id,
    kind: rec.kind,
    source: rec.source,
    name: rec.name,
    startedAt: rec.startedAt,
    endedAt: rec.endedAt,
    durationSec: rec.durationSec,
    totalVolumeKg: rec.totalVolumeKg,
    muscleGroups: rec.muscleGroups,
    distanceM: rec.distanceM,
    caloriesKcal: rec.caloriesKcal,
    setsCount: rec.setsCount,
    dedupGroupId: rec.dedupGroupId,
    isDuplicate: rec.isDuplicate,
  };
}

function compareDefaultPrimary(a: InternalRecord, b: InternalRecord): number {
  // 1. Prefer Fitbod Workout over Google Health Activity
  if (a.kind !== b.kind) {
    return a.kind === 'workout' ? -1 : 1;
  }
  // 2. Prefer longer duration (treat non-finite durations as lowest priority)
  const aDuration = Number.isFinite(a.durationSec) ? a.durationSec : Number.NEGATIVE_INFINITY;
  const bDuration = Number.isFinite(b.durationSec) ? b.durationSec : Number.NEGATIVE_INFINITY;
  if (aDuration !== bDuration) {
    return bDuration - aDuration;
  }
  // 3. Prefer more sets
  if (a.setsCount !== b.setsCount) {
    return b.setsCount - a.setsCount;
  }
  // 4. Prefer richer muscle group metadata / rawJson payload
  if (a.muscleGroups.length !== b.muscleGroups.length) {
    return b.muscleGroups.length - a.muscleGroups.length;
  }
  if (a.rawJsonLength !== b.rawJsonLength) {
    return b.rawJsonLength - a.rawJsonLength;
  }
  // 5. Deterministic locale-independent tie-breaker
  return compareUtf16(a.id, b.id);
}

function compareCandidateEdges(x: CandidateEdge, y: CandidateEdge): number {
  const xExplicit = x.preferUpdatedAt !== null;
  const yExplicit = y.preferUpdatedAt !== null;
  if (xExplicit !== yExplicit) {
    return xExplicit ? -1 : 1;
  }
  if (xExplicit && yExplicit) {
    const updatedCmp = compareUtf16(y.preferUpdatedAt!, x.preferUpdatedAt!);
    if (updatedCmp !== 0) {
      return updatedCmp;
    }
  }
  if (x.startDiffMs !== y.startDiffMs) {
    return x.startDiffMs - y.startDiffMs;
  }
  if (x.reason !== y.reason) {
    return x.reason === 'cross-source-overlap' ? -1 : 1;
  }
  return compareUtf16(x.aId, y.aId) || compareUtf16(x.bId, y.bId);
}

class UnionFind {
  private readonly parent = new Map<string, string>();

  add(id: string): void {
    if (!this.parent.has(id)) {
      this.parent.set(id, id);
    }
  }

  find(id: string): string {
    const p = this.parent.get(id);
    if (!p || p === id) return id;
    const root = this.find(p);
    this.parent.set(id, root);
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    if (rootA < rootB) {
      this.parent.set(rootB, rootA);
    } else {
      this.parent.set(rootA, rootB);
    }
  }
}

interface ComputedDedupState {
  assignments: Map<string, { dedupGroupId: string | null; isDuplicate: boolean }>;
  groups: DedupGroup[];
  suppressedPairs: DedupOverride[];
  matchReasonByGroupId: Map<string, DedupMatchReason>;
  activeOverrideByGroupId: Map<string, DedupOverride>;
}

function computeDedupState(
  records: readonly InternalRecord[],
  overrides: readonly DedupOverride[],
): ComputedDedupState {
  const byId = new Map<string, InternalRecord>(records.map((r) => [r.id, r]));
  const suppressedOverrideIds = new Set<string>();
  const suppressedPairs: DedupOverride[] = [];
  const forbiddenPartners = new Map<string, Set<string>>();
  const preferOverridesByPairId = new Map<string, DedupOverride>();
  const seenOverridePairIds = new Set<string>();

  const addForbiddenPair = (u: string, v: string) => {
    let setU = forbiddenPartners.get(u);
    if (!setU) {
      setU = new Set<string>();
      forbiddenPartners.set(u, setU);
    }
    setU.add(v);

    let setV = forbiddenPartners.get(v);
    if (!setV) {
      setV = new Set<string>();
      forbiddenPartners.set(v, setV);
    }
    setV.add(u);
  };

  const sortedOverrides = [...overrides].sort(
    (a, b) => compareUtf16(b.updatedAt, a.updatedAt) || compareUtf16(a.id, b.id),
  );
  for (const ov of sortedOverrides) {
    if (ov.primaryRecordId === ov.secondaryRecordId) {
      continue;
    }
    const pairId = buildDedupOverrideId(ov.primaryRecordId, ov.secondaryRecordId);
    if (seenOverridePairIds.has(pairId)) {
      continue;
    }
    seenOverridePairIds.add(pairId);

    if (ov.action === 'keep-both') {
      suppressedOverrideIds.add(pairId);
      suppressedPairs.push(ov);
      if (byId.has(ov.primaryRecordId) && byId.has(ov.secondaryRecordId)) {
        addForbiddenPair(ov.primaryRecordId, ov.secondaryRecordId);
      }
    } else {
      preferOverridesByPairId.set(pairId, ov);
    }
  }

  const fitbodWorkouts = records.filter((r) => r.kind === 'workout');
  const googleActivities = records.filter((r) => r.kind === 'activity');
  const zeroVolumeWorkouts = fitbodWorkouts.filter((r) => r.totalVolumeKg === 0);

  const edges: CandidateEdge[] = [];
  const seenEdgePairIds = new Set<string>();

  const pushEdge = (id1: string, id2: string, reason: DedupMatchReason) => {
    const pairId = buildDedupOverrideId(id1, id2);
    if (suppressedOverrideIds.has(pairId) || seenEdgePairIds.has(pairId)) {
      return;
    }
    const rec1 = byId.get(id1);
    const rec2 = byId.get(id2);
    if (!rec1 || !rec2) {
      return;
    }
    seenEdgePairIds.add(pairId);
    const [aId, bId] = compareUtf16(id1, id2) <= 0 ? [id1, id2] : [id2, id1];
    const startDiffMs =
      Number.isFinite(rec1.startedAtMs) && Number.isFinite(rec2.startedAtMs)
        ? Math.abs(rec1.startedAtMs - rec2.startedAtMs)
        : Number.POSITIVE_INFINITY;
    const preferOverride = preferOverridesByPairId.get(pairId) ?? null;
    edges.push({
      aId,
      bId,
      reason,
      preferUpdatedAt: preferOverride ? preferOverride.updatedAt : null,
      startDiffMs,
    });
  };

  // Cross-source Fitbod Workout <-> Google Health Activity
  for (const w of fitbodWorkouts) {
    for (const a of googleActivities) {
      if (isCrossSourceOverlap(w, a)) {
        pushEdge(w.id, a.id, 'cross-source-overlap');
      }
    }
  }

  // Within-Fitbod zero-volume cardio duplicates
  for (let i = 0; i < zeroVolumeWorkouts.length; i += 1) {
    for (let j = i + 1; j < zeroVolumeWorkouts.length; j += 1) {
      const a = zeroVolumeWorkouts[i]!;
      const b = zeroVolumeWorkouts[j]!;
      if (isInSourceCardioDuplicate(a, b)) {
        pushEdge(a.id, b.id, 'in-source-cardio');
      }
    }
  }

  // Ensure explicit prefer-* overrides keep their pair grouped if both records still exist
  for (const ov of preferOverridesByPairId.values()) {
    const a = byId.get(ov.primaryRecordId);
    const b = byId.get(ov.secondaryRecordId);
    if (!a || !b || a.id === b.id) continue;
    const reason: DedupMatchReason =
      a.kind !== b.kind ? 'cross-source-overlap' : 'in-source-cardio';
    pushEdge(a.id, b.id, reason);
  }

  // Sort candidate edges strictly so constrained Union-Find is invariant to input row order
  edges.sort(compareCandidateEdges);

  const uf = new UnionFind();
  const membersByRoot = new Map<string, Set<string>>();
  for (const rec of records) {
    uf.add(rec.id);
    membersByRoot.set(rec.id, new Set([rec.id]));
  }

  const canMergeComponents = (rootA: string, rootB: string): boolean => {
    if (forbiddenPartners.size === 0) {
      return true;
    }
    const membersA = membersByRoot.get(rootA);
    const membersB = membersByRoot.get(rootB);
    if (!membersA || !membersB) {
      return true;
    }
    const [smaller, larger] = membersA.size <= membersB.size ? [membersA, membersB] : [membersB, membersA];
    for (const memberId of smaller) {
      const forbidden = forbiddenPartners.get(memberId);
      if (!forbidden) {
        continue;
      }
      for (const blockedId of forbidden) {
        if (larger.has(blockedId)) {
          return false;
        }
      }
    }
    return true;
  };

  const acceptedEdges: CandidateEdge[] = [];
  for (const edge of edges) {
    const rootA = uf.find(edge.aId);
    const rootB = uf.find(edge.bId);
    if (rootA === rootB) {
      acceptedEdges.push(edge);
      continue;
    }
    // Reject transitive merges that would place any keep-both pair in the same component
    if (!canMergeComponents(rootA, rootB)) {
      continue;
    }
    uf.union(rootA, rootB);
    const nextRoot = uf.find(rootA);
    const absorbedRoot = nextRoot === rootA ? rootB : rootA;
    const nextMembers = membersByRoot.get(nextRoot);
    const absorbedMembers = membersByRoot.get(absorbedRoot);
    if (nextMembers && absorbedMembers) {
      for (const memberId of absorbedMembers) {
        nextMembers.add(memberId);
      }
      membersByRoot.delete(absorbedRoot);
    }
    acceptedEdges.push(edge);
  }

  const components = new Map<string, InternalRecord[]>();
  for (const rec of records) {
    const root = uf.find(rec.id);
    const bucket = components.get(root);
    if (bucket) {
      bucket.push(rec);
    } else {
      components.set(root, [rec]);
    }
  }

  const edgesByRoot = new Map<string, CandidateEdge[]>();
  for (const edge of acceptedEdges) {
    const root = uf.find(edge.aId);
    const bucket = edgesByRoot.get(root);
    if (bucket) {
      bucket.push(edge);
    } else {
      edgesByRoot.set(root, [edge]);
    }
  }

  const assignments = new Map<string, { dedupGroupId: string | null; isDuplicate: boolean }>();
  const groups: DedupGroup[] = [];
  const matchReasonByGroupId = new Map<string, DedupMatchReason>();
  const activeOverrideByGroupId = new Map<string, DedupOverride>();

  for (const [root, members] of components.entries()) {
    if (members.length < 2) {
      assignments.set(members[0]!.id, { dedupGroupId: null, isDuplicate: false });
      continue;
    }

    const memberIds = members.map((m) => m.id);
    const memberIdSet = new Set(memberIds);
    const groupId = buildDedupGroupId(memberIds);
    const componentEdges = edgesByRoot.get(root) ?? [];
    const reason: DedupMatchReason = componentEdges.some((e) => e.reason === 'cross-source-overlap')
      ? 'cross-source-overlap'
      : 'in-source-cardio';

    // Find any prefer-* overrides inside this component; pick most recently updated
    const applicableOverrides = [...preferOverridesByPairId.values()]
      .filter((ov) => memberIdSet.has(ov.primaryRecordId) && memberIdSet.has(ov.secondaryRecordId))
      .sort((a, b) => compareUtf16(b.updatedAt, a.updatedAt) || compareUtf16(a.id, b.id));

    const activeOverride = applicableOverrides[0] ?? null;

    let primary: InternalRecord;
    if (activeOverride) {
      const preferred = members.find((m) => m.id === activeOverride.primaryRecordId);
      primary = preferred ?? [...members].sort(compareDefaultPrimary)[0]!;
    } else {
      primary = [...members].sort(compareDefaultPrimary)[0]!;
    }

    const duplicates = members
      .filter((m) => m.id !== primary.id)
      .sort(compareDefaultPrimary)
      .map((m) => {
        assignments.set(m.id, { dedupGroupId: groupId, isDuplicate: true });
        return toPublicRecord({ ...m, dedupGroupId: groupId, isDuplicate: true });
      });

    assignments.set(primary.id, { dedupGroupId: groupId, isDuplicate: false });
    const publicPrimary = toPublicRecord({ ...primary, dedupGroupId: groupId, isDuplicate: false });

    matchReasonByGroupId.set(groupId, reason);
    if (activeOverride) {
      activeOverrideByGroupId.set(groupId, activeOverride);
    }

    groups.push({
      dedupGroupId: groupId,
      reason,
      primary: publicPrimary,
      duplicates,
      activeOverride,
    });
  }

  groups.sort(
    (a, b) =>
      compareUtf16(b.primary.startedAt, a.primary.startedAt) ||
      compareUtf16(a.dedupGroupId, b.dedupGroupId),
  );

  return {
    assignments,
    groups,
    suppressedPairs,
    matchReasonByGroupId,
    activeOverrideByGroupId,
  };
}

export function listDedupOverrides(db: Wb2Database): DedupOverride[] {
  return db.select().from(dedupOverrides).all().map(rowToOverride);
}

export interface RecomputeDedupSummary {
  groupCount: number;
  duplicateCount: number;
  updatedWorkouts: number;
  updatedActivities: number;
}

export function recomputeDeduplication(db: Wb2Database): RecomputeDedupSummary {
  const records = loadInternalRecords(db);
  const overrides = listDedupOverrides(db);
  const computed = computeDedupState(records, overrides);

  let updatedWorkouts = 0;
  let updatedActivities = 0;

  db.transaction((tx) => {
    for (const rec of records) {
      const next = computed.assignments.get(rec.id) ?? { dedupGroupId: null, isDuplicate: false };
      if (rec.dedupGroupId === next.dedupGroupId && rec.isDuplicate === next.isDuplicate) {
        continue;
      }
      if (rec.kind === 'workout') {
        tx.update(workouts)
          .set({
            dedupGroupId: next.dedupGroupId,
            isDuplicate: next.isDuplicate,
          })
          .where(eq(workouts.id, rec.id))
          .run();
        updatedWorkouts += 1;
      } else {
        tx.update(activities)
          .set({
            dedupGroupId: next.dedupGroupId,
            isDuplicate: next.isDuplicate,
          })
          .where(eq(activities.id, rec.id))
          .run();
        updatedActivities += 1;
      }
    }
  });

  const duplicateCount = computed.groups.reduce((sum, g) => sum + g.duplicates.length, 0);
  return {
    groupCount: computed.groups.length,
    duplicateCount,
    updatedWorkouts,
    updatedActivities,
  };
}

export function validateUpsertDedupOverrideInput(raw: unknown): UpsertDedupOverrideInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DedupValidationError('Dedup override payload must be a JSON object', 400);
  }
  const body = raw as Record<string, unknown>;
  const primaryRecordId =
    typeof body.primaryRecordId === 'string' ? body.primaryRecordId.trim() : '';
  const secondaryRecordId =
    typeof body.secondaryRecordId === 'string' ? body.secondaryRecordId.trim() : '';
  const action = body.action;

  if (!primaryRecordId || !secondaryRecordId) {
    throw new DedupValidationError(
      'primaryRecordId and secondaryRecordId must be non-empty strings',
      400,
    );
  }
  if (primaryRecordId === secondaryRecordId) {
    throw new DedupValidationError('primaryRecordId and secondaryRecordId must be different', 400);
  }
  if (!VALID_OVERRIDE_ACTIONS.includes(action as DedupOverrideAction)) {
    throw new DedupValidationError(
      'action must be "prefer-primary", "prefer-fitbod", "prefer-google-health", or "keep-both"',
      400,
    );
  }

  return {
    primaryRecordId,
    secondaryRecordId,
    action: action as DedupOverrideAction,
  };
}

function findRecordKind(db: Wb2Database, recordId: string): DedupRecordKind | null {
  const workout = db
    .select({ id: workouts.id })
    .from(workouts)
    .where(eq(workouts.id, recordId))
    .get();
  if (workout) return 'workout';

  const activity = db
    .select({ id: activities.id })
    .from(activities)
    .where(eq(activities.id, recordId))
    .get();
  if (activity) return 'activity';

  return null;
}

export function upsertDedupOverride(
  db: Wb2Database,
  input: UpsertDedupOverrideInput,
  now: Date = new Date(),
): { override: DedupOverride; group: DedupGroup | null } {
  const firstKind = findRecordKind(db, input.primaryRecordId);
  const secondKind = findRecordKind(db, input.secondaryRecordId);

  if (!firstKind || !secondKind) {
    const missing = !firstKind ? input.primaryRecordId : input.secondaryRecordId;
    throw new DedupValidationError(`Record not found: ${missing}`, 404);
  }

  let primaryRecordId = input.primaryRecordId;
  let secondaryRecordId = input.secondaryRecordId;

  if (input.action === 'prefer-fitbod' || input.action === 'prefer-google-health') {
    if (firstKind === secondKind) {
      throw new DedupValidationError(
        `action "${input.action}" requires one Fitbod workout and one Google Health activity`,
        400,
      );
    }
    const wantKind: DedupRecordKind = input.action === 'prefer-fitbod' ? 'workout' : 'activity';
    if (firstKind !== wantKind) {
      primaryRecordId = input.secondaryRecordId;
      secondaryRecordId = input.primaryRecordId;
    }
  }

  const id = buildDedupOverrideId(primaryRecordId, secondaryRecordId);
  const nowIso = now.toISOString();

  db.insert(dedupOverrides)
    .values({
      id,
      primaryRecordId,
      secondaryRecordId,
      action: input.action,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .onConflictDoUpdate({
      target: dedupOverrides.id,
      set: {
        primaryRecordId,
        secondaryRecordId,
        action: input.action,
        updatedAt: nowIso,
      },
    })
    .run();

  recomputeDeduplication(db);

  const saved = db.select().from(dedupOverrides).where(eq(dedupOverrides.id, id)).get();
  if (!saved) {
    throw new Error('Failed to load saved dedup override');
  }

  const groupsResponse = getDedupGroups(db);
  const group =
    groupsResponse.groups.find(
      (g) =>
        (g.primary.id === primaryRecordId || g.duplicates.some((d) => d.id === primaryRecordId)) &&
        (g.primary.id === secondaryRecordId ||
          g.duplicates.some((d) => d.id === secondaryRecordId)),
    ) ?? null;

  return {
    override: rowToOverride(saved),
    group,
  };
}

export function deleteDedupOverride(db: Wb2Database, overrideId: string): boolean {
  const existing = db
    .select({ id: dedupOverrides.id })
    .from(dedupOverrides)
    .where(eq(dedupOverrides.id, overrideId))
    .get();
  if (!existing) {
    return false;
  }

  db.delete(dedupOverrides).where(eq(dedupOverrides.id, overrideId)).run();
  recomputeDeduplication(db);
  return true;
}

export function getDedupGroups(db: Wb2Database): DedupGroupsResponse {
  const records = loadInternalRecords(db);
  const overrides = listDedupOverrides(db);
  const computed = computeDedupState(records, overrides);

  const duplicateRecordCount = computed.groups.reduce((sum, g) => sum + g.duplicates.length, 0);
  return {
    groups: computed.groups,
    suppressedPairs: computed.suppressedPairs,
    counts: {
      groupCount: computed.groups.length,
      duplicateRecordCount,
      overrideCount: overrides.length,
    },
  };
}

export interface UnifiedFeedQueryOptions {
  range?: TimeRange;
  source?: FeedSourceFilter;
  includeDuplicates?: boolean;
  from?: string;
  to?: string;
  limit?: number;
  now?: Date;
}

export interface ValidatedUnifiedFeedParams {
  range?: TimeRange;
  source: FeedSourceFilter;
  includeDuplicates: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

export function validateUnifiedFeedQueryParams(raw: {
  range?: string;
  source?: string;
  includeDuplicates?: string;
  from?: string;
  to?: string;
  limit?: string;
}): ValidatedUnifiedFeedParams {
  let range: TimeRange | undefined;
  if (raw.range !== undefined && raw.range.trim() !== '') {
    const trimmed = raw.range.trim() as TimeRange;
    if (!TIME_RANGES.includes(trimmed)) {
      throw new DedupValidationError(
        `Invalid range "${raw.range}". Expected one of: ${TIME_RANGES.join(', ')}`,
        400,
      );
    }
    range = trimmed;
  }

  let source: FeedSourceFilter = 'all';
  if (raw.source !== undefined && raw.source.trim() !== '') {
    const trimmed = raw.source.trim() as FeedSourceFilter;
    if (!VALID_FEED_SOURCES.includes(trimmed)) {
      throw new DedupValidationError(
        `Invalid source "${raw.source}". Expected one of: ${VALID_FEED_SOURCES.join(', ')}`,
        400,
      );
    }
    source = trimmed;
  }

  const includeDuplicates = raw.includeDuplicates === 'true' || raw.includeDuplicates === '1';

  let from: string | undefined;
  let fromMs: number | null = null;
  if (raw.from !== undefined && raw.from.trim() !== '') {
    const trimmed = raw.from.trim();
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new DedupValidationError(`Invalid from timestamp "${raw.from}"`, 400);
    }
    from = trimmed;
    fromMs = parsed;
  }

  let to: string | undefined;
  let toMs: number | null = null;
  if (raw.to !== undefined && raw.to.trim() !== '') {
    const trimmed = raw.to.trim();
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) {
      throw new DedupValidationError(`Invalid to timestamp "${raw.to}"`, 400);
    }
    to = trimmed;
    toMs = parsed;
  }

  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new DedupValidationError('from must be earlier than or equal to to', 400);
  }

  let limit: number | undefined;
  if (raw.limit !== undefined && raw.limit.trim() !== '') {
    const trimmed = raw.limit.trim();
    if (!POSITIVE_INT_RE.test(trimmed)) {
      throw new DedupValidationError('limit must be a positive integer', 400);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new DedupValidationError('limit must be a positive integer', 400);
    }
    limit = parsed;
  }

  return { range, source, includeDuplicates, from, to, limit };
}

function buildUnifiedFeedItem(
  rec: InternalRecord,
  computed: ComputedDedupState,
  byId: ReadonlyMap<string, InternalRecord>,
  groupById: ReadonlyMap<string, DedupGroup>,
  exerciseNamesByWorkoutId: ReadonlyMap<string, ReadonlySet<string>>,
  allPrs: readonly PersonalRecordRow[],
): UnifiedFeedItem {
  const state = computed.assignments.get(rec.id) ?? { dedupGroupId: null, isDuplicate: false };
  const group = state.dedupGroupId ? groupById.get(state.dedupGroupId) : undefined;
  const linkedDuplicates = group
    ? group.primary.id === rec.id
      ? group.duplicates
      : [group.primary, ...group.duplicates.filter((d) => d.id !== rec.id)]
    : [];

  const keptBothLinks: KeptBothLink[] = [];
  for (const ov of computed.suppressedPairs) {
    if (ov.primaryRecordId !== rec.id && ov.secondaryRecordId !== rec.id) {
      continue;
    }
    const partnerId = ov.primaryRecordId === rec.id ? ov.secondaryRecordId : ov.primaryRecordId;
    const partner = byId.get(partnerId);
    if (!partner) {
      continue;
    }
    const partnerState = computed.assignments.get(partner.id) ?? {
      dedupGroupId: null,
      isDuplicate: false,
    };
    const matchReason: DedupMatchReason =
      rec.kind !== partner.kind ? 'cross-source-overlap' : 'in-source-cardio';
    keptBothLinks.push({
      override: ov,
      linkedRecord: toPublicRecord({
        ...partner,
        dedupGroupId: partnerState.dedupGroupId,
        isDuplicate: partnerState.isDuplicate,
      }),
      matchReason,
    });
  }
  keptBothLinks.sort(
    (a, b) =>
      b.linkedRecord.startedAt.localeCompare(a.linkedRecord.startedAt) ||
      a.override.id.localeCompare(b.override.id),
  );

  const prCount =
    rec.kind === 'workout'
      ? matchPersonalRecordsForWorkout(
          rec,
          exerciseNamesByWorkoutId.get(rec.id) ?? EMPTY_STRING_SET,
          allPrs,
        ).length
      : 0;

  return {
    ...toPublicRecord({
      ...rec,
      dedupGroupId: state.dedupGroupId,
      isDuplicate: state.isDuplicate,
    }),
    duplicateCount: linkedDuplicates.length,
    linkedDuplicates,
    matchReason: group?.reason ?? null,
    activeOverride: group?.activeOverride ?? null,
    keptBothLinks,
    prCount,
  };
}

export function buildFeedItemForRecord(db: Wb2Database, recordId: string): UnifiedFeedItem | null {
  const { records, exerciseNamesByWorkoutId } = loadInternalRecordsWithExercises(db);
  const byId = new Map<string, InternalRecord>(records.map((r) => [r.id, r]));
  const target = byId.get(recordId);
  if (!target) {
    return null;
  }

  const overrides = listDedupOverrides(db);
  const computed = computeDedupState(records, overrides);
  const groupById = new Map<string, DedupGroup>(computed.groups.map((g) => [g.dedupGroupId, g]));
  const allPrs = target.kind === 'workout' ? db.select().from(personalRecords).all() : [];

  return buildUnifiedFeedItem(target, computed, byId, groupById, exerciseNamesByWorkoutId, allPrs);
}

export function queryUnifiedFeed(
  db: Wb2Database,
  options?: UnifiedFeedQueryOptions,
): UnifiedFeedResponse {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const sourceFilter: FeedSourceFilter = options?.source ?? 'all';
  const fromMs = options?.from ? Date.parse(options.from) : null;
  const toMs = options?.to ? Date.parse(options.to) : null;
  const limit = Math.min(Math.max(1, options?.limit ?? 200), 1000);

  const { records, exerciseNamesByWorkoutId } = loadInternalRecordsWithExercises(db);
  const overrides = listDedupOverrides(db);
  const allPrs = db.select().from(personalRecords).all();
  // Always compute dedup over the full cached record set BEFORE filtering by range/source
  const computed = computeDedupState(records, overrides);

  const byId = new Map<string, InternalRecord>(records.map((r) => [r.id, r]));
  const groupById = new Map<string, DedupGroup>(computed.groups.map((g) => [g.dedupGroupId, g]));

  const dateWindow = options?.range
    ? (() => {
        let earliestDate: string | undefined;
        for (const rec of records) {
          const datePrefix = parseDatePrefix(rec.startedAt);
          if (datePrefix && (!earliestDate || datePrefix < earliestDate)) {
            earliestDate = datePrefix;
          }
        }
        return resolveUtcDateWindow(options.range, options.now ?? new Date(), earliestDate);
      })()
    : null;

  const filtered = records.filter((rec) => {
    if (dateWindow) {
      const recDate = parseDatePrefix(rec.startedAt);
      if (!recDate || recDate < dateWindow.windowStartDate || recDate > dateWindow.windowEndDate) {
        return false;
      }
    }
    if (fromMs !== null && Number.isFinite(fromMs) && rec.startedAtMs < fromMs) {
      return false;
    }
    if (toMs !== null && Number.isFinite(toMs) && rec.startedAtMs > toMs) {
      return false;
    }
    if (sourceFilter !== 'all' && rec.source !== sourceFilter) {
      return false;
    }
    return true;
  });

  const totalRaw = filtered.length;
  const totalDeduplicated = filtered.filter((r) => {
    const state = computed.assignments.get(r.id);
    return !(state?.isDuplicate ?? false);
  }).length;
  const hiddenDuplicates = totalRaw - totalDeduplicated;

  const visible = filtered
    .filter((rec) => {
      if (includeDuplicates) return true;
      const state = computed.assignments.get(rec.id);
      return !(state?.isDuplicate ?? false);
    })
    .sort((a, b) => b.startedAtMs - a.startedAtMs || a.id.localeCompare(b.id))
    .slice(0, limit);

  const items: UnifiedFeedItem[] = visible.map((rec) =>
    buildUnifiedFeedItem(rec, computed, byId, groupById, exerciseNamesByWorkoutId, allPrs),
  );

  const workoutsCount = items.filter((i) => i.kind === 'workout').length;
  const activitiesCount = items.filter((i) => i.kind === 'activity').length;

  return {
    includeDuplicates,
    items,
    counts: {
      totalRaw,
      totalDeduplicated,
      hiddenDuplicates,
      workouts: workoutsCount,
      activities: activitiesCount,
    },
  };
}
