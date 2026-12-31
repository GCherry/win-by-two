import { createHash } from 'node:crypto';
import {
  DEDUP_CROSS_SOURCE_DURATION_TOLERANCE,
  DEDUP_CROSS_SOURCE_START_WINDOW_MS,
  DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS,
} from '@wb2/core/domain';
import type {
  DedupGroup,
  DedupMatchReason,
  DedupOverride,
  UnifiedActivityRecord,
} from '@wb2/core/types';

import { compareUtf16 } from '../shared/sort.js';

export { compareUtf16 };

export interface DedupInputRecord extends UnifiedActivityRecord {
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

export function toPublicRecord(rec: DedupInputRecord): UnifiedActivityRecord {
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

function getDefaultPrimaryTier(rec: DedupInputRecord): number {
  if (rec.kind === 'activity') {
    return 1;
  }
  return rec.totalVolumeKg === 0 && rec.setsCount === 0 ? 2 : 0;
}

export function compareDefaultPrimary(a: DedupInputRecord, b: DedupInputRecord): number {
  // 1. Strict 3-tier order: non-empty Fitbod Workout > Google Health Activity > empty Fitbod cardio echo
  const tierDiff = getDefaultPrimaryTier(a) - getDefaultPrimaryTier(b);
  if (tierDiff !== 0) {
    return tierDiff;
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

export class UnionFind {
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

export interface ComputedDedupState {
  assignments: Map<string, { dedupGroupId: string | null; isDuplicate: boolean }>;
  groups: DedupGroup[];
  suppressedPairs: DedupOverride[];
  matchReasonByGroupId: Map<string, DedupMatchReason>;
  activeOverrideByGroupId: Map<string, DedupOverride>;
}

export function computeDedupState(
  records: readonly DedupInputRecord[],
  overrides: readonly DedupOverride[],
): ComputedDedupState {
  const byId = new Map<string, DedupInputRecord>(records.map((r) => [r.id, r]));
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
    const [smaller, larger] =
      membersA.size <= membersB.size ? [membersA, membersB] : [membersB, membersA];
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

  const components = new Map<string, DedupInputRecord[]>();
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

    let primary: DedupInputRecord;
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
