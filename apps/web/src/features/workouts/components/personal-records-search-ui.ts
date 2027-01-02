import {
  classifyPersonalRecordQueryMatch,
  matchesPersonalRecordText,
  tokenizePersonalRecordQuery,
  type PersonalRecordQueryMatchKind,
} from '@wb2/core/domain';
import type {
  PersonalRecordExerciseDirectoryItem,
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

export interface HighlightSegment {
  text: string;
  matched: boolean;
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

function isAsciiAlphaNumeric(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

interface HighlightVariant {
  text: string;
  wordBounded: boolean;
}

function buildHighlightVariants(tokenLower: string): HighlightVariant[] {
  const variants: HighlightVariant[] = [{ text: tokenLower, wordBounded: false }];
  const add = (text: string, wordBounded = false) => {
    if (!text) return;
    if (!variants.some((v) => v.text === text && v.wordBounded === wordBounded)) {
      variants.push({ text, wordBounded });
    }
  };
  if (tokenLower.length >= 4 && tokenLower.endsWith('ves')) {
    const stem = `${tokenLower.slice(0, -3)}f`;
    add(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('f')) {
    add(`${tokenLower.slice(0, -1)}ves`);
  }
  if (tokenLower.length >= 4 && tokenLower.endsWith('ies')) {
    const stem = `${tokenLower.slice(0, -3)}y`;
    add(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('y')) {
    add(`${tokenLower.slice(0, -1)}ies`);
  }
  if (tokenLower.length >= 4 && /(?:sh|ch|x|z|ss)es$/.test(tokenLower)) {
    const stem = tokenLower.slice(0, -2);
    add(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('s') && !tokenLower.endsWith('ss')) {
    const stem = tokenLower.slice(0, -1);
    add(stem, stem.length <= 2);
  }
  return variants;
}

export function getHighlightSegments(text: string, query: string): HighlightSegment[] {
  const tokens = tokenizePersonalRecordQuery(query);
  if (tokens.length === 0 || text.length === 0) {
    return [{ text, matched: false }];
  }

  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];

  for (const token of tokens) {
    for (const variant of buildHighlightVariants(token)) {
      let startIndex = 0;
      let matchedVariant = false;
      while (startIndex <= lower.length - variant.text.length) {
        const idx = lower.indexOf(variant.text, startIndex);
        if (idx === -1) break;
        const end = idx + variant.text.length;
        if (variant.wordBounded) {
          const beforeOk = idx === 0 || !isAsciiAlphaNumeric(lower.charCodeAt(idx - 1));
          const afterOk = end === lower.length || !isAsciiAlphaNumeric(lower.charCodeAt(end));
          if (!beforeOk || !afterOk) {
            startIndex = idx + 1;
            continue;
          }
        }
        ranges.push([idx, end]);
        matchedVariant = true;
        startIndex = end;
      }
      if (matchedVariant) {
        break;
      }
    }
  }

  if (ranges.length === 0) {
    return [{ text, matched: false }];
  }

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const prev = merged[merged.length - 1];
    if (!prev || range[0] > prev[1]) {
      merged.push([range[0], range[1]]);
    } else if (range[1] > prev[1]) {
      prev[1] = range[1];
    }
  }

  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      segments.push({ text: text.slice(cursor, start), matched: false });
    }
    segments.push({ text: text.slice(start, end), matched: true });
    cursor = end;
  }
  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), matched: false });
  }
  return segments;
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
