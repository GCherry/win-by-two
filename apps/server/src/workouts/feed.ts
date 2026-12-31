import { TIME_RANGES } from '@wb2/core/domain';
import type {
  DedupMatchReason,
  FeedSourceFilter,
  KeptBothLink,
  TimeRange,
  UnifiedFeedItem,
  UnifiedFeedResponse,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { personalRecords } from '../db/schema.js';
import {
  evaluateDedupSnapshot,
  toPublicRecord,
  type DedupInputRecord,
  type DedupSnapshot,
} from '../dedup/engine.js';
import {
  compareTimestampsAsc,
  parseTimestampMs,
  resolveUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import {
  loadPelotonMatchCandidates,
  matchPelotonWorkoutsToDedupSnapshot,
  type PelotonMatchResult,
} from '../peloton/matching.js';
import { compareUtf16 } from '../shared/sort.js';

export type PersonalRecordRow = typeof personalRecords.$inferSelect;

const VALID_FEED_SOURCES: readonly FeedSourceFilter[] = [
  'all',
  'fitbod',
  'google-health',
  'peloton',
];
const POSITIVE_INT_RE = /^\d+$/;
const PR_MATCH_WINDOW_PAD_MS = 3_600_000;
const EMPTY_STRING_SET: ReadonlySet<string> = new Set();

export class WorkoutsQueryError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 = 400,
  ) {
    super(message);
    this.name = 'WorkoutsQueryError';
  }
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

/**
 * Matches PR rows to a workout by explicit `workoutId`, or for live Fitbod compound PRs
 * (`workoutId === null`) by case-insensitive exercise name on the same UTC date or within ±1h.
 */
export function matchPersonalRecordsForWorkout(
  workout: { id: string; startedAt: string; endedAt: string },
  exerciseNamesLower: ReadonlySet<string>,
  allPrs: readonly PersonalRecordRow[],
): PersonalRecordRow[] {
  const workoutDate = toUtcDateFromTimestamp(workout.startedAt);
  const startMs = parseTimestampMs(workout.startedAt);
  const endMs = parseTimestampMs(workout.endedAt);
  const hasStartWindow = startMs !== null;
  const windowStartMs = hasStartWindow ? startMs - PR_MATCH_WINDOW_PAD_MS : NaN;
  const windowEndMs = hasStartWindow
    ? Math.max(startMs, endMs ?? startMs) + PR_MATCH_WINDOW_PAD_MS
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
    const prDate = toUtcDateFromTimestamp(pr.achievedAt);
    const sameUtcDate = workoutDate !== null && prDate !== null && prDate === workoutDate;
    const achievedMs = parseTimestampMs(pr.achievedAt);
    const withinTimeWindow =
      hasStartWindow &&
      achievedMs !== null &&
      achievedMs >= windowStartMs &&
      achievedMs <= windowEndMs;
    if (sameUtcDate || withinTimeWindow) {
      matched.set(pr.id, pr);
    }
  }

  return [...matched.values()].sort(
    (a, b) =>
      compareTimestampsAsc(b.achievedAt, a.achievedAt) ||
      compareUtf16(a.exerciseName, b.exerciseName) ||
      compareUtf16(a.metricType, b.metricType) ||
      compareUtf16(a.id, b.id),
  );
}

/**
 * Strictly transitive newest-first comparator placing finite timestamps ahead of non-finite
 * values and breaking ties by UTF-16 record ID ascending.
 */
export function compareRecordsNewestFirst(a: DedupInputRecord, b: DedupInputRecord): number {
  const aFinite = Number.isFinite(a.startedAtMs);
  const bFinite = Number.isFinite(b.startedAtMs);
  if (aFinite && bFinite) {
    return b.startedAtMs - a.startedAtMs || compareUtf16(a.id, b.id);
  }
  if (aFinite) return -1;
  if (bFinite) return 1;
  return compareUtf16(a.id, b.id);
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
      throw new WorkoutsQueryError(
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
      throw new WorkoutsQueryError(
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
    const parsed = parseTimestampMs(trimmed);
    if (parsed === null) {
      throw new WorkoutsQueryError(`Invalid from timestamp "${raw.from}"`, 400);
    }
    from = trimmed;
    fromMs = parsed;
  }

  let to: string | undefined;
  let toMs: number | null = null;
  if (raw.to !== undefined && raw.to.trim() !== '') {
    const trimmed = raw.to.trim();
    const parsed = parseTimestampMs(trimmed);
    if (parsed === null) {
      throw new WorkoutsQueryError(`Invalid to timestamp "${raw.to}"`, 400);
    }
    to = trimmed;
    toMs = parsed;
  }

  if (fromMs !== null && toMs !== null && fromMs > toMs) {
    throw new WorkoutsQueryError('from must be earlier than or equal to to', 400);
  }

  let limit: number | undefined;
  if (raw.limit !== undefined && raw.limit.trim() !== '') {
    const trimmed = raw.limit.trim();
    if (!POSITIVE_INT_RE.test(trimmed)) {
      throw new WorkoutsQueryError('limit must be a positive integer', 400);
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      throw new WorkoutsQueryError('limit must be a positive integer', 400);
    }
    limit = parsed;
  }

  return { range, source, includeDuplicates, from, to, limit };
}

export function buildUnifiedFeedItem(
  rec: DedupInputRecord,
  snapshot: DedupSnapshot,
  allPrs: readonly PersonalRecordRow[],
  precomputedPrCount?: number,
  pelotonMatch?: PelotonMatchResult,
): UnifiedFeedItem {
  const { computed, byId, groupById, exerciseNamesByWorkoutId } = snapshot;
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
      compareTimestampsAsc(b.linkedRecord.startedAt, a.linkedRecord.startedAt) ||
      compareUtf16(a.override.id, b.override.id),
  );

  const prCount =
    precomputedPrCount !== undefined
      ? precomputedPrCount
      : rec.kind === 'workout'
        ? matchPersonalRecordsForWorkout(
            rec,
            exerciseNamesByWorkoutId.get(rec.id) ?? EMPTY_STRING_SET,
            allPrs,
          ).length
        : 0;

  const pelotonSummary =
    pelotonMatch?.enrichmentByPrimaryId.get(rec.id) ??
    (state.dedupGroupId ? pelotonMatch?.enrichmentByGroupId.get(state.dedupGroupId) : undefined) ??
    null;
  const pelotonCandidate =
    pelotonMatch?.candidateByPrimaryId.get(rec.id) ??
    (group ? pelotonMatch?.candidateByPrimaryId.get(group.primary.id) : undefined) ??
    null;

  const isEmptyCardioWorkout =
    rec.kind === 'workout' && rec.totalVolumeKg === 0 && rec.setsCount === 0;
  const enrichedName =
    pelotonSummary && (rec.kind === 'activity' || isEmptyCardioWorkout)
      ? pelotonSummary.displayTitle
      : rec.name;
  const enrichedDistanceM =
    rec.distanceM !== null ? rec.distanceM : (pelotonCandidate?.distanceM ?? null);
  const enrichedCaloriesKcal =
    rec.caloriesKcal !== null
      ? rec.caloriesKcal
      : pelotonCandidate?.caloriesKcal !== null && pelotonCandidate?.caloriesKcal !== undefined
        ? Math.round(pelotonCandidate.caloriesKcal)
        : null;

  return {
    ...toPublicRecord({
      ...rec,
      name: enrichedName,
      distanceM: enrichedDistanceM,
      caloriesKcal: enrichedCaloriesKcal,
      dedupGroupId: state.dedupGroupId,
      isDuplicate: state.isDuplicate,
    }),
    duplicateCount: linkedDuplicates.length,
    linkedDuplicates,
    matchReason: group?.reason ?? null,
    activeOverride: group?.activeOverride ?? null,
    keptBothLinks,
    prCount,
    ...(pelotonSummary ? { peloton: pelotonSummary } : {}),
  };
}

export function buildUnifiedFeedItems(
  snapshot: DedupSnapshot,
  records: readonly DedupInputRecord[],
  db: Wb2Database,
  pelotonMatch?: PelotonMatchResult,
): UnifiedFeedItem[] {
  if (records.length === 0) {
    return [];
  }
  const resolvedMatch =
    pelotonMatch ?? matchPelotonWorkoutsToDedupSnapshot(snapshot, loadPelotonMatchCandidates(db));
  const standaloneById = new Map(resolvedMatch.standaloneRecords.map((s) => [s.record.id, s]));
  const hasWorkout = records.some((rec) => rec.kind === 'workout');
  const allPrs = hasWorkout ? db.select().from(personalRecords).all() : [];
  return records.map((rec) => {
    const standalone = standaloneById.get(rec.id);
    if (standalone) {
      return {
        ...toPublicRecord(standalone.record),
        duplicateCount: 0,
        linkedDuplicates: [],
        matchReason: null,
        activeOverride: null,
        keptBothLinks: [],
        prCount: 0,
        peloton: standalone.summary,
      };
    }
    return buildUnifiedFeedItem(rec, snapshot, allPrs, undefined, resolvedMatch);
  });
}

export function buildFeedItemForRecord(
  db: Wb2Database,
  recordId: string,
  options?: {
    precomputedPrCount?: number;
    snapshot?: DedupSnapshot;
    pelotonMatch?: PelotonMatchResult;
  },
): UnifiedFeedItem | null {
  const snapshot = options?.snapshot ?? evaluateDedupSnapshot(db);
  const target = snapshot.byId.get(recordId);
  if (!target) {
    return null;
  }

  const resolvedMatch =
    options?.pelotonMatch ??
    matchPelotonWorkoutsToDedupSnapshot(snapshot, loadPelotonMatchCandidates(db));
  const needsPrLoad = options?.precomputedPrCount === undefined && target.kind === 'workout';
  const allPrs = needsPrLoad ? db.select().from(personalRecords).all() : [];
  return buildUnifiedFeedItem(
    target,
    snapshot,
    allPrs,
    options?.precomputedPrCount,
    resolvedMatch,
  );
}

export function queryUnifiedFeed(
  db: Wb2Database,
  options?: UnifiedFeedQueryOptions,
): UnifiedFeedResponse {
  const includeDuplicates = options?.includeDuplicates ?? false;
  const sourceFilter: FeedSourceFilter = options?.source ?? 'all';
  const fromMs = options?.from ? parseTimestampMs(options.from) : null;
  const toMs = options?.to ? parseTimestampMs(options.to) : null;
  const limit = Math.min(Math.max(1, options?.limit ?? 200), 1000);

  const snapshot = evaluateDedupSnapshot(db);
  const { records, computed } = snapshot;
  const pelotonCandidates = loadPelotonMatchCandidates(db);
  const pelotonMatch = matchPelotonWorkoutsToDedupSnapshot(snapshot, pelotonCandidates);
  const allRecords: DedupInputRecord[] = [
    ...records,
    ...pelotonMatch.standaloneRecords.map((s) => s.record),
  ];

  const dateWindow = options?.range
    ? (() => {
        let earliestDate: string | undefined;
        for (const rec of allRecords) {
          const recDate = toUtcDateFromTimestamp(rec.startedAt);
          if (recDate && (!earliestDate || recDate < earliestDate)) {
            earliestDate = recDate;
          }
        }
        return resolveUtcDateWindow(options.range, options.now ?? new Date(), earliestDate);
      })()
    : null;

  const hasFromBound = fromMs !== null;
  const hasToBound = toMs !== null;
  const filtered = allRecords.filter((rec) => {
    if (dateWindow) {
      const recDate = toUtcDateFromTimestamp(rec.startedAt);
      if (!recDate || recDate < dateWindow.windowStartDate || recDate > dateWindow.windowEndDate) {
        return false;
      }
    }
    if ((hasFromBound || hasToBound) && !Number.isFinite(rec.startedAtMs)) {
      return false;
    }
    if (hasFromBound && rec.startedAtMs < fromMs) {
      return false;
    }
    if (hasToBound && rec.startedAtMs > toMs) {
      return false;
    }
    if (sourceFilter === 'peloton') {
      if (rec.source === 'peloton') {
        return true;
      }
      const state = computed.assignments.get(rec.id);
      return (
        pelotonMatch.enrichmentByPrimaryId.has(rec.id) ||
        Boolean(state?.dedupGroupId && pelotonMatch.enrichmentByGroupId.has(state.dedupGroupId))
      );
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
    .sort(compareRecordsNewestFirst)
    .slice(0, limit);

  const items = buildUnifiedFeedItems(snapshot, visible, db, pelotonMatch);
  const workoutsCount = items.filter((i) => i.kind === 'workout').length;
  const activitiesCount = items.filter((i) => i.kind === 'activity').length;

  return {
    includeDuplicates,
    items,
    hasPelotonData: pelotonCandidates.length > 0,
    counts: {
      totalRaw,
      totalDeduplicated,
      hiddenDuplicates,
      workouts: workoutsCount,
      activities: activitiesCount,
    },
  };
}
