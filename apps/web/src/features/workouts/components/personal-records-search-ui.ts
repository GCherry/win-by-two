import {
  classifyPersonalRecordQueryMatch,
  matchesPersonalRecordText,
  type PersonalRecordQueryMatchKind,
} from '@wb2/core/domain';
import type {
  PersonalRecordExerciseDirectoryItem,
  PersonalRecordItem,
  PersonalRecordMuscleGroupSummary,
} from '@wb2/core/types';

export interface RankedExerciseAutocompleteItem {
  kind: 'exercise';
  exerciseName: string;
  muscleGroup: string | null;
  prCount: number;
  matchKind: PersonalRecordQueryMatchKind | null;
}

export interface MuscleGroupAutocompleteItem {
  kind: 'muscle-group';
  muscleGroup: string;
  prCount: number;
  exerciseCount: number;
}

export type PersonalRecordAutocompleteOption =
  | MuscleGroupAutocompleteItem
  | RankedExerciseAutocompleteItem;

export interface PersonalRecordAutocompleteGroups {
  muscleGroupOptions: MuscleGroupAutocompleteItem[];
  exerciseOptions: RankedExerciseAutocompleteItem[];
  flatOptions: PersonalRecordAutocompleteOption[];
}

function compareUtf16Insensitive(a: string, b: string): number {
  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  if (aLower < bLower) return -1;
  if (aLower > bLower) return 1;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

const MATCH_KIND_RANK: Record<PersonalRecordQueryMatchKind, number> = {
  both: 0,
  name: 1,
  'muscle-group': 2,
};

export function formatMatchKindLabel(kind: PersonalRecordQueryMatchKind): string {
  switch (kind) {
    case 'both':
      return 'Name + Body Part';
    case 'name':
      return 'Name';
    case 'muscle-group':
      return 'Body Part';
  }
}

export function buildPersonalRecordAutocomplete(params: {
  muscleGroups: readonly PersonalRecordMuscleGroupSummary[];
  exerciseDirectory: readonly PersonalRecordExerciseDirectoryItem[];
  fallbackExercises: readonly string[];
  query: string;
  selectedMuscleGroup: string | null;
}): PersonalRecordAutocompleteGroups {
  const trimmedQuery = params.query.trim();
  const directory: readonly PersonalRecordExerciseDirectoryItem[] =
    params.exerciseDirectory.length > 0
      ? params.exerciseDirectory
      : params.fallbackExercises.map((exerciseName) => ({
          exerciseName,
          muscleGroup: null,
          prCount: 0,
        }));

  const muscleGroupOptions: MuscleGroupAutocompleteItem[] = params.muscleGroups
    .filter((item) => !trimmedQuery || matchesPersonalRecordText(item.muscleGroup, trimmedQuery))
    .slice()
    .sort((a, b) => {
      if (b.prCount !== a.prCount) return b.prCount - a.prCount;
      return compareUtf16Insensitive(a.muscleGroup, b.muscleGroup);
    })
    .map((item) => ({
      kind: 'muscle-group',
      muscleGroup: item.muscleGroup,
      prCount: item.prCount,
      exerciseCount: item.exerciseCount,
    }));

  let exerciseOptions: RankedExerciseAutocompleteItem[];
  if (trimmedQuery) {
    exerciseOptions = [];
    for (const item of directory) {
      const matchKind = classifyPersonalRecordQueryMatch(item, trimmedQuery);
      if (matchKind !== null) {
        exerciseOptions.push({
          kind: 'exercise',
          exerciseName: item.exerciseName,
          muscleGroup: item.muscleGroup,
          prCount: item.prCount,
          matchKind,
        });
      }
    }
    exerciseOptions.sort((a, b) => {
      const rankDiff = MATCH_KIND_RANK[a.matchKind!] - MATCH_KIND_RANK[b.matchKind!];
      if (rankDiff !== 0) return rankDiff;
      if (b.prCount !== a.prCount) return b.prCount - a.prCount;
      return compareUtf16Insensitive(a.exerciseName, b.exerciseName);
    });
  } else {
    const selectedLower = params.selectedMuscleGroup?.trim().toLowerCase() ?? '';
    const scoped = selectedLower
      ? directory.filter((item) => item.muscleGroup?.trim().toLowerCase() === selectedLower)
      : directory;
    const source = scoped.length > 0 ? scoped : directory;
    exerciseOptions = source
      .slice()
      .sort((a, b) => {
        if (b.prCount !== a.prCount) return b.prCount - a.prCount;
        return compareUtf16Insensitive(a.exerciseName, b.exerciseName);
      })
      .map((item) => ({
        kind: 'exercise',
        exerciseName: item.exerciseName,
        muscleGroup: item.muscleGroup,
        prCount: item.prCount,
        matchKind: null,
      }));
  }

  return {
    muscleGroupOptions,
    exerciseOptions,
    flatOptions: [...muscleGroupOptions, ...exerciseOptions],
  };
}

export function formatPrEmptyStateMessage(params: {
  timeRangeLabel: string;
  selectedExercise: string | null;
  selectedMuscleGroup: string | null;
  searchQuery: string;
}): string {
  const trimmedSearch = params.searchQuery.trim();
  const parts: string[] = [];
  if (params.selectedExercise) {
    parts.push(`for ${params.selectedExercise}`);
  } else if (params.selectedMuscleGroup) {
    parts.push(`for ${params.selectedMuscleGroup}`);
  }
  if (trimmedSearch && !params.selectedExercise) {
    parts.push(`matching "${trimmedSearch}"`);
  }
  if (parts.length === 0) {
    return `No personal records logged in ${params.timeRangeLabel}.`;
  }
  return `No personal records ${parts.join(' ')} in ${params.timeRangeLabel}.`;
}

export interface GroupedExercisePersonalRecords {
  key: string;
  exerciseName: string;
  muscleGroup: string | null;
  latestAchievedAt: string;
  records: PersonalRecordItem[];
}

function parseAchievedAtMs(achievedAt: string): number {
  const ms = Date.parse(achievedAt);
  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareAchievedAtDesc(a: string, b: string): number {
  const aMs = parseAchievedAtMs(a);
  const bMs = parseAchievedAtMs(b);
  if (aMs !== bMs) return bMs - aMs;
  if (a > b) return -1;
  if (a < b) return 1;
  return 0;
}

export function groupPersonalRecordsByExercise(
  records: readonly PersonalRecordItem[],
): GroupedExercisePersonalRecords[] {
  const byExercise = new Map<string, GroupedExercisePersonalRecords>();

  for (const record of records) {
    const key = record.exerciseName.trim().toLowerCase();
    const existing = byExercise.get(key);
    if (!existing) {
      byExercise.set(key, {
        key,
        exerciseName: record.exerciseName,
        muscleGroup: record.muscleGroup,
        latestAchievedAt: record.achievedAt,
        records: [record],
      });
      continue;
    }

    existing.records.push(record);
    if (!existing.muscleGroup && record.muscleGroup) {
      existing.muscleGroup = record.muscleGroup;
    }
    if (compareAchievedAtDesc(record.achievedAt, existing.latestAchievedAt) < 0) {
      existing.latestAchievedAt = record.achievedAt;
    }
  }

  const groups = Array.from(byExercise.values());
  for (const group of groups) {
    group.records.sort((a, b) => compareAchievedAtDesc(a.achievedAt, b.achievedAt));
  }

  groups.sort((a, b) => {
    const dateDiff = compareAchievedAtDesc(a.latestAchievedAt, b.latestAchievedAt);
    if (dateDiff !== 0) return dateDiff;
    return compareUtf16Insensitive(a.exerciseName, b.exerciseName);
  });

  return groups;
}

