import { createHash } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import {
  DEDUP_CROSS_SOURCE_DURATION_TOLERANCE,
  DEDUP_CROSS_SOURCE_START_WINDOW_MS,
  DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS,
} from '@wb2/core/domain';
import type {
  DataSourceId,
  DedupGroup,
  DedupGroupsResponse,
  DedupMatchReason,
  DedupOverride,
  DedupOverrideAction,
  DedupRecordKind,
  UnifiedActivityRecord,
  UnifiedFeedItem,
  UnifiedFeedResponse,
  UpsertDedupOverrideInput,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { activities, dedupOverrides, workouts, workoutSets } from '../db/schema.js';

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

interface MatchEdge {
  aId: string;
  bId: string;
  reason: DedupMatchReason;
}

function sha256Short(parts: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
}

export function buildDedupOverrideId(idA: string, idB: string): string {
  const sorted = [idA, idB].sort();
  return `dedup-override:${sha256Short(sorted)}`;
}

export function buildDedupGroupId(memberIds: readonly string[]): string {
  const sorted = [...memberIds].sort();
  return `dedup:${sha256Short(sorted)}`;
}

export function isCrossSourceOverlap(
  workout: { startedAtMs: number; durationSec: number },
  activity: { startedAtMs: number; durationSec: number },
): boolean {
  if (!Number.isFinite(workout.startedAtMs) || !Number.isFinite(activity.startedAtMs)) {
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

function loadInternalRecords(db: Wb2Database): InternalRecord[] {
  const workoutRows = db.select().from(workouts).all();
  const activityRows = db.select().from(activities).all();
  const setCountRows = db
    .select({
      workoutId: workoutSets.workoutId,
      count: sql<number>`count(*)`,
    })
    .from(workoutSets)
    .groupBy(workoutSets.workoutId)
    .all();
  const setCounts = new Map<string, number>(setCountRows.map((r) => [r.workoutId, Number(r.count)]));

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

  return records;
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
  // 2. Prefer longer duration
  if (a.durationSec !== b.durationSec) {
    return b.durationSec - a.durationSec;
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
  // 5. Deterministic tie-breaker
  return a.id.localeCompare(b.id);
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
  const preferOverridesByPairId = new Map<string, DedupOverride>();

  for (const ov of overrides) {
    const pairId = buildDedupOverrideId(ov.primaryRecordId, ov.secondaryRecordId);
    if (ov.action === 'keep-both') {
      suppressedOverrideIds.add(pairId);
      suppressedPairs.push(ov);
    } else {
      preferOverridesByPairId.set(pairId, ov);
    }
  }

  const fitbodWorkouts = records.filter((r) => r.kind === 'workout');
  const googleActivities = records.filter((r) => r.kind === 'activity');
  const zeroVolumeWorkouts = fitbodWorkouts.filter((r) => r.totalVolumeKg === 0);

  const edges: MatchEdge[] = [];
  const seenEdgePairIds = new Set<string>();

  const pushEdge = (aId: string, bId: string, reason: DedupMatchReason) => {
    const pairId = buildDedupOverrideId(aId, bId);
    if (suppressedOverrideIds.has(pairId) || seenEdgePairIds.has(pairId)) {
      return;
    }
    seenEdgePairIds.add(pairId);
    edges.push({ aId, bId, reason });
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

  const uf = new UnionFind();
  for (const rec of records) {
    uf.add(rec.id);
  }
  for (const edge of edges) {
    uf.union(edge.aId, edge.bId);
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

  const edgesByRoot = new Map<string, MatchEdge[]>();
  for (const edge of edges) {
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
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));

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
      b.primary.startedAt.localeCompare(a.primary.startedAt) ||
      a.dedupGroupId.localeCompare(b.dedupGroupId),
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
  includeDuplicates?: boolean;
  from?: string;
  to?: string;
  limit?: number;
}

export function queryUnifiedFeed(
  db: Wb2Database,
  options?: UnifiedFeedQueryOptions,
): UnifiedFeedResponse {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const fromMs = options?.from ? Date.parse(options.from) : null;
  const toMs = options?.to ? Date.parse(options.to) : null;
  const limit = Math.min(Math.max(1, options?.limit ?? 200), 1000);

  const records = loadInternalRecords(db);
  const overrides = listDedupOverrides(db);
  const computed = computeDedupState(records, overrides);

  const groupById = new Map<string, DedupGroup>(computed.groups.map((g) => [g.dedupGroupId, g]));

  const filtered = records.filter((rec) => {
    if (fromMs !== null && Number.isFinite(fromMs) && rec.startedAtMs < fromMs) {
      return false;
    }
    if (toMs !== null && Number.isFinite(toMs) && rec.startedAtMs > toMs) {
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

  const items: UnifiedFeedItem[] = visible.map((rec) => {
    const state = computed.assignments.get(rec.id) ?? { dedupGroupId: null, isDuplicate: false };
    const group = state.dedupGroupId ? groupById.get(state.dedupGroupId) : undefined;
    const linkedDuplicates = group
      ? group.primary.id === rec.id
        ? group.duplicates
        : [group.primary, ...group.duplicates.filter((d) => d.id !== rec.id)]
      : [];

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
    };
  });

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
