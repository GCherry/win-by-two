import { TIME_RANGES } from '@wb2/core/domain';
import type {
  DedupGroup,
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
  compareTimestampsAsc,
  resolveUtcDateWindow,
  toUtcDateFromTimestamp,
} from '../domain/window.js';
import { compareUtf16 } from '../shared/sort.js';
import { computeDedupState, toPublicRecord, type ComputedDedupState, type DedupInputRecord } from './core.js';
import {
  DedupValidationError,
  EMPTY_STRING_SET,
  listDedupOverrides,
  loadInternalRecordsWithExercises,
  matchPersonalRecordsForWorkout,
  type PersonalRecordRow,
} from './records.js';

const VALID_FEED_SOURCES: readonly FeedSourceFilter[] = ['all', 'fitbod', 'google-health'];
const POSITIVE_INT_RE = /^\d+$/;

export interface UnifiedFeedQueryOptions {
  range?: TimeRange;
  source?: FeedSourceFilter;
  includeDuplicates?: boolean;
  from?: string;
  to?: string;
  limit?: number;
  /** Internal server-only option for uncapped aggregation (never parsed from HTTP). */
  uncapped?: boolean;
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
  rec: DedupInputRecord,
  computed: ComputedDedupState,
  byId: ReadonlyMap<string, DedupInputRecord>,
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
      compareTimestampsAsc(b.linkedRecord.startedAt, a.linkedRecord.startedAt) ||
      compareUtf16(a.override.id, b.override.id),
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
  const byId = new Map<string, DedupInputRecord>(records.map((r) => [r.id, r]));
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

  const byId = new Map<string, DedupInputRecord>(records.map((r) => [r.id, r]));
  const groupById = new Map<string, DedupGroup>(computed.groups.map((g) => [g.dedupGroupId, g]));

  const dateWindow = options?.range
    ? (() => {
        let earliestDate: string | undefined;
        for (const rec of records) {
          const recDate = toUtcDateFromTimestamp(rec.startedAt);
          if (recDate && (!earliestDate || recDate < earliestDate)) {
            earliestDate = recDate;
          }
        }
        return resolveUtcDateWindow(options.range, options.now ?? new Date(), earliestDate);
      })()
    : null;

  const hasFromBound = fromMs !== null && Number.isFinite(fromMs);
  const hasToBound = toMs !== null && Number.isFinite(toMs);
  const filtered = records.filter((rec) => {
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

  const sortedVisible = filtered
    .filter((rec) => {
      if (includeDuplicates) return true;
      const state = computed.assignments.get(rec.id);
      return !(state?.isDuplicate ?? false);
    })
    .sort((a, b) => b.startedAtMs - a.startedAtMs || compareUtf16(a.id, b.id));
  const visible = options?.uncapped ? sortedVisible : sortedVisible.slice(0, limit);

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
