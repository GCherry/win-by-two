import { and, eq, gte, lt, type SQL } from 'drizzle-orm';
import { formatPelotonDisciplineLabel } from '@wb2/core/format';
import type {
  PelotonAchievement,
  PelotonEnrichmentSummary,
  PelotonPerformanceSeries,
  PelotonSessionDetail,
  UnifiedActivityRecord,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { pelotonWorkouts } from '../db/schema.js';
import { isCrossSourceOverlap, type DedupInputRecord } from '../dedup/core.js';
import type { DedupSnapshot } from '../dedup/engine.js';
import { parseTimestampMs } from '../domain/window.js';
import { compareUtf16 } from '../shared/sort.js';

export type PelotonWorkoutDbRow = typeof pelotonWorkouts.$inferSelect;

/**
 * Lightweight projection excluding raw_json and performance_series_json for fast Option A2 matching.
 */
export interface PelotonMatchCandidate {
  id: string;
  externalId: string;
  discipline: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  classTitle: string | null;
  instructorName: string | null;
  totalOutputKj: number | null;
  isTotalWorkPr: boolean;
  avgOutputWatts: number | null;
  avgCadenceRpm: number | null;
  avgResistancePct: number | null;
  distanceM: number | null;
  caloriesKcal: number | null;
  striveScore: number | null;
  ftpWatts: number | null;
  leaderboardRank: number | null;
  totalLeaderboardUsers: number | null;
}

export interface PelotonStandaloneRecord {
  record: DedupInputRecord;
  candidate: PelotonMatchCandidate;
  summary: PelotonEnrichmentSummary;
}

export interface PelotonMatchResult {
  enrichmentByPrimaryId: Map<string, PelotonEnrichmentSummary>;
  candidateByPrimaryId: Map<string, PelotonMatchCandidate>;
  enrichmentByGroupId: Map<string, PelotonEnrichmentSummary>;
  standaloneRecords: PelotonStandaloneRecord[];
  hasPelotonData: boolean;
}

export function buildPelotonDisplayTitle(
  classTitle: string | null,
  instructorName: string | null,
  discipline: string,
): string {
  const title = classTitle?.trim() || formatPelotonDisciplineLabel(discipline);
  const instructor = instructorName?.trim();
  return instructor ? `${title} · ${instructor}` : title;
}

export function toPelotonEnrichmentSummary(
  candidate: PelotonMatchCandidate,
  standalone: boolean,
): PelotonEnrichmentSummary {
  return {
    pelotonWorkoutId: candidate.id,
    externalId: candidate.externalId,
    discipline: candidate.discipline,
    displayTitle: buildPelotonDisplayTitle(
      candidate.classTitle,
      candidate.instructorName,
      candidate.discipline,
    ),
    classTitle: candidate.classTitle,
    instructorName: candidate.instructorName,
    totalOutputKj: candidate.totalOutputKj,
    isTotalWorkPr: candidate.isTotalWorkPr,
    avgOutputWatts: candidate.avgOutputWatts,
    avgCadenceRpm: candidate.avgCadenceRpm,
    avgResistancePct: candidate.avgResistancePct,
    striveScore: candidate.striveScore,
    ftpWatts: candidate.ftpWatts,
    leaderboardRank: candidate.leaderboardRank,
    totalLeaderboardUsers: candidate.totalLeaderboardUsers,
    standalone,
  };
}

function parseJsonSafe<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function toPelotonSessionDetail(
  row: PelotonWorkoutDbRow,
  standalone: boolean,
): PelotonSessionDetail {
  const summary = toPelotonEnrichmentSummary(row, standalone);
  const rawZones = parseJsonSafe<unknown>(row.hrZonesSecJson);
  const hrZonesSec =
    Array.isArray(rawZones) && rawZones.length === 5 && rawZones.every((n) => typeof n === 'number')
      ? (rawZones as [number, number, number, number, number])
      : null;
  const rawAchievements = parseJsonSafe<unknown>(row.achievementsJson);
  const achievements = Array.isArray(rawAchievements)
    ? (rawAchievements.filter(
        (a): a is PelotonAchievement =>
          typeof a === 'object' &&
          a !== null &&
          typeof (a as PelotonAchievement).id === 'string' &&
          typeof (a as PelotonAchievement).name === 'string',
      ) as PelotonAchievement[])
    : [];
  const rawSeries = parseJsonSafe<PelotonPerformanceSeries>(row.performanceSeriesJson);
  const performanceSeries =
    rawSeries &&
    Array.isArray(rawSeries.offsetsSec) &&
    rawSeries.metrics &&
    typeof rawSeries.metrics === 'object'
      ? rawSeries
      : null;

  return {
    ...summary,
    rideId: row.rideId,
    deviceType: row.deviceType,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
    durationSec: row.durationSec,
    difficultyRating: row.difficultyRating,
    maxOutputWatts: row.maxOutputWatts,
    maxCadenceRpm: row.maxCadenceRpm,
    maxResistancePct: row.maxResistancePct,
    avgHeartRateBpm: row.avgHeartRateBpm,
    maxHeartRateBpm: row.maxHeartRateBpm,
    distanceM: row.distanceM,
    elevationGainM: row.elevationGainM,
    avgSpeedMps: row.avgSpeedMps,
    maxSpeedMps: row.maxSpeedMps,
    avgInclinePct: row.avgInclinePct,
    maxInclinePct: row.maxInclinePct,
    avgStrokeRateSpm: row.avgStrokeRateSpm,
    maxStrokeRateSpm: row.maxStrokeRateSpm,
    caloriesKcal: row.caloriesKcal,
    activeCaloriesKcal: row.activeCaloriesKcal,
    hrZonesSec,
    achievements,
    performanceSeries,
  };
}

export function loadPelotonMatchCandidates(
  db: Wb2Database,
  bounds?: { lowerBound?: string | null; upperBoundExclusive?: string | null },
): PelotonMatchCandidate[] {
  const conds: SQL[] = [];
  if (bounds?.lowerBound) {
    conds.push(gte(pelotonWorkouts.startedAt, bounds.lowerBound));
  }
  if (bounds?.upperBoundExclusive) {
    conds.push(lt(pelotonWorkouts.startedAt, bounds.upperBoundExclusive));
  }

  const query = db
    .select({
      id: pelotonWorkouts.id,
      externalId: pelotonWorkouts.externalId,
      discipline: pelotonWorkouts.discipline,
      startedAt: pelotonWorkouts.startedAt,
      endedAt: pelotonWorkouts.endedAt,
      durationSec: pelotonWorkouts.durationSec,
      classTitle: pelotonWorkouts.classTitle,
      instructorName: pelotonWorkouts.instructorName,
      totalOutputKj: pelotonWorkouts.totalOutputKj,
      isTotalWorkPr: pelotonWorkouts.isTotalWorkPr,
      avgOutputWatts: pelotonWorkouts.avgOutputWatts,
      avgCadenceRpm: pelotonWorkouts.avgCadenceRpm,
      avgResistancePct: pelotonWorkouts.avgResistancePct,
      distanceM: pelotonWorkouts.distanceM,
      caloriesKcal: pelotonWorkouts.caloriesKcal,
      striveScore: pelotonWorkouts.striveScore,
      ftpWatts: pelotonWorkouts.ftpWatts,
      leaderboardRank: pelotonWorkouts.leaderboardRank,
      totalLeaderboardUsers: pelotonWorkouts.totalLeaderboardUsers,
    })
    .from(pelotonWorkouts);

  return (conds.length > 0 ? query.where(and(...conds)) : query).all();
}

export function getPelotonSessionDetailById(
  db: Wb2Database,
  pelotonWorkoutId: string,
  standalone: boolean,
): PelotonSessionDetail | null {
  const row = db
    .select()
    .from(pelotonWorkouts)
    .where(eq(pelotonWorkouts.id, pelotonWorkoutId))
    .get();
  return row ? toPelotonSessionDetail(row, standalone) : null;
}

export function getPelotonRowById(
  db: Wb2Database,
  pelotonWorkoutId: string,
): PelotonWorkoutDbRow | null {
  return (
    db
      .select()
      .from(pelotonWorkouts)
      .where(eq(pelotonWorkouts.id, pelotonWorkoutId))
      .get() ?? null
  );
}

interface CandidateMatchEdge {
  slotKey: string;
  primaryId: string;
  dedupGroupId: string | null;
  memberId: string;
  pelotonId: string;
  startDiffMs: number;
  durationDiffSec: number;
}

/**
 * Deterministic 1-to-1 greedy Option A2 matching invariant to SQLite row ordering.
 */
export function matchPelotonWorkoutsToDedupSnapshot(
  snapshot: DedupSnapshot,
  pelotonRows: readonly PelotonMatchCandidate[],
): PelotonMatchResult {
  const enrichmentByPrimaryId = new Map<string, PelotonEnrichmentSummary>();
  const candidateByPrimaryId = new Map<string, PelotonMatchCandidate>();
  const enrichmentByGroupId = new Map<string, PelotonEnrichmentSummary>();
  const standaloneRecords: PelotonStandaloneRecord[] = [];

  if (pelotonRows.length === 0) {
    return {
      enrichmentByPrimaryId,
      candidateByPrimaryId,
      enrichmentByGroupId,
      standaloneRecords,
      hasPelotonData: false,
    };
  }

  // Build one slot per non-duplicate primary (grouping duplicate members so either member can match)
  const slots: Array<{
    slotKey: string;
    primaryId: string;
    dedupGroupId: string | null;
    members: DedupInputRecord[];
  }> = [];

  for (const rec of snapshot.records) {
    const state = snapshot.computed.assignments.get(rec.id);
    if (state?.isDuplicate) {
      continue;
    }
    const groupId = state?.dedupGroupId ?? null;
    const group = groupId ? snapshot.groupById.get(groupId) : undefined;
    const members: DedupInputRecord[] = [rec];
    if (group) {
      for (const dup of group.duplicates) {
        const dupInput = snapshot.byId.get(dup.id);
        if (dupInput) {
          members.push(dupInput);
        }
      }
    }
    slots.push({ slotKey: rec.id, primaryId: rec.id, dedupGroupId: groupId, members });
  }

  const candidateById = new Map(pelotonRows.map((p) => [p.id, p]));
  const edges: CandidateMatchEdge[] = [];

  for (const p of pelotonRows) {
    const pelotonStartMs = parseTimestampMs(p.startedAt);
    if (pelotonStartMs === null) {
      continue;
    }
    for (const slot of slots) {
      for (const member of slot.members) {
        if (
          isCrossSourceOverlap(
            { startedAtMs: pelotonStartMs, durationSec: p.durationSec },
            { startedAtMs: member.startedAtMs, durationSec: member.durationSec },
          )
        ) {
          edges.push({
            slotKey: slot.slotKey,
            primaryId: slot.primaryId,
            dedupGroupId: slot.dedupGroupId,
            memberId: member.id,
            pelotonId: p.id,
            startDiffMs: Math.abs(pelotonStartMs - member.startedAtMs),
            durationDiffSec: Math.abs(p.durationSec - member.durationSec),
          });
        }
      }
    }
  }

  edges.sort(
    (a, b) =>
      a.startDiffMs - b.startDiffMs ||
      a.durationDiffSec - b.durationDiffSec ||
      compareUtf16(a.memberId, b.memberId) ||
      compareUtf16(a.pelotonId, b.pelotonId),
  );

  const usedSlots = new Set<string>();
  const usedPeloton = new Set<string>();

  for (const edge of edges) {
    if (usedSlots.has(edge.slotKey) || usedPeloton.has(edge.pelotonId)) {
      continue;
    }
    usedSlots.add(edge.slotKey);
    usedPeloton.add(edge.pelotonId);

    const candidate = candidateById.get(edge.pelotonId)!;
    const summary = toPelotonEnrichmentSummary(candidate, false);
    enrichmentByPrimaryId.set(edge.primaryId, summary);
    candidateByPrimaryId.set(edge.primaryId, candidate);
    if (edge.dedupGroupId) {
      enrichmentByGroupId.set(edge.dedupGroupId, summary);
    }
  }

  for (const p of pelotonRows) {
    if (usedPeloton.has(p.id)) {
      continue;
    }
    const summary = toPelotonEnrichmentSummary(p, true);
    const publicBase: UnifiedActivityRecord = {
      id: p.id,
      kind: 'activity',
      source: 'peloton',
      name: summary.displayTitle,
      startedAt: p.startedAt,
      endedAt: p.endedAt,
      durationSec: p.durationSec,
      totalVolumeKg: null,
      muscleGroups: [],
      distanceM: p.distanceM,
      caloriesKcal: p.caloriesKcal !== null ? Math.round(p.caloriesKcal) : null,
      setsCount: 0,
      dedupGroupId: null,
      isDuplicate: false,
    };
    standaloneRecords.push({
      candidate: p,
      summary,
      record: {
        ...publicBase,
        startedAtMs: parseTimestampMs(p.startedAt) ?? Number.NaN,
        rawJsonLength: 0,
      },
    });
  }

  standaloneRecords.sort(
    (a, b) =>
      compareUtf16(b.record.startedAt, a.record.startedAt) ||
      compareUtf16(a.record.id, b.record.id),
  );

  return {
    enrichmentByPrimaryId,
    candidateByPrimaryId,
    enrichmentByGroupId,
    standaloneRecords,
    hasPelotonData: true,
  };
}
