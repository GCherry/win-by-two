import { eq } from 'drizzle-orm';
import type {
  DedupGroup,
  DedupGroupsResponse,
  DedupOverride,
  DedupOverrideAction,
  DedupRecordKind,
  UpsertDedupOverrideInput,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { activities, dedupOverrides, workouts } from '../db/schema.js';
import { resolveUtcDateWindow } from '../domain/window.js';
import {
  buildDedupGroupId,
  buildDedupOverrideId,
  computeDedupState,
  isCrossSourceOverlap,
  isInSourceCardioDuplicate,
  type ComputedDedupState,
  type DedupInputRecord,
} from './core.js';
import {
  DedupValidationError,
  listDedupOverrides,
  loadInternalRecords,
  matchPersonalRecordsForWorkout,
  rowToOverride,
  VALID_OVERRIDE_ACTIONS,
  type PersonalRecordRow,
} from './records.js';
import {
  buildFeedItemForRecord,
  queryUnifiedFeed,
  validateUnifiedFeedQueryParams,
  type UnifiedFeedQueryOptions,
  type ValidatedUnifiedFeedParams,
} from './feed.js';

export {
  buildDedupGroupId,
  buildDedupOverrideId,
  buildFeedItemForRecord,
  computeDedupState,
  DedupValidationError,
  isCrossSourceOverlap,
  isInSourceCardioDuplicate,
  listDedupOverrides,
  matchPersonalRecordsForWorkout,
  queryUnifiedFeed,
  resolveUtcDateWindow,
  validateUnifiedFeedQueryParams,
  type ComputedDedupState,
  type DedupInputRecord,
  type PersonalRecordRow,
  type UnifiedFeedQueryOptions,
  type ValidatedUnifiedFeedParams,
};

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
