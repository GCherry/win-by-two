export interface PersonalRecordSearchTarget {
  exerciseName: string;
  muscleGroup: string | null;
}

export type PersonalRecordQueryMatchKind = 'both' | 'name' | 'muscle-group';

interface TokenMatchVariant {
  text: string;
  wordBounded: boolean;
}

function isAsciiAlphaNumeric(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122)
  );
}

function includesWordBounded(haystackLower: string, needleLower: string): boolean {
  if (!needleLower) return false;
  let startIndex = 0;
  while (startIndex <= haystackLower.length - needleLower.length) {
    const idx = haystackLower.indexOf(needleLower, startIndex);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || !isAsciiAlphaNumeric(haystackLower.charCodeAt(idx - 1));
    const afterPos = idx + needleLower.length;
    const afterOk =
      afterPos === haystackLower.length || !isAsciiAlphaNumeric(haystackLower.charCodeAt(afterPos));
    if (beforeOk && afterOk) {
      return true;
    }
    startIndex = idx + 1;
  }
  return false;
}

/**
 * Generates plural/singular variants for a single lowercased search token.
 * Exact substring matching already handles singular queries against plural targets
 * (e.g. "bicep" in "Biceps", "hamstring" in "Hamstrings"); variants handle irregular
 * singular-to-plural pairs ("calf" -> "calves", "fly" -> "flies") and plural queries
 * against singular targets ("biceps" -> "bicep", "presses" -> "press", "abs" -> "ab").
 * Short 2-char stripped stems like "abs" -> "ab" require word boundaries so "abs"
 * matches "Ab Wheel" without matching "Cable".
 */
function buildTokenVariants(tokenLower: string): TokenMatchVariant[] {
  const variants: TokenMatchVariant[] = [{ text: tokenLower, wordBounded: false }];
  const addVariant = (text: string, wordBounded = false) => {
    if (!text) return;
    if (!variants.some((v) => v.text === text && v.wordBounded === wordBounded)) {
      variants.push({ text, wordBounded });
    }
  };

  if (tokenLower.length >= 4 && tokenLower.endsWith('ves')) {
    const stem = `${tokenLower.slice(0, -3)}f`;
    addVariant(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('f')) {
    addVariant(`${tokenLower.slice(0, -1)}ves`);
  }
  if (tokenLower.length >= 4 && tokenLower.endsWith('ies')) {
    const stem = `${tokenLower.slice(0, -3)}y`;
    addVariant(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('y')) {
    addVariant(`${tokenLower.slice(0, -1)}ies`);
  }
  if (tokenLower.length >= 4 && /(?:sh|ch|x|z|ss)es$/.test(tokenLower)) {
    const stem = tokenLower.slice(0, -2);
    addVariant(stem, stem.length <= 2);
  }
  if (tokenLower.length >= 3 && tokenLower.endsWith('s') && !tokenLower.endsWith('ss')) {
    const stem = tokenLower.slice(0, -1);
    addVariant(stem, stem.length <= 2);
  }

  return variants;
}

function tokenMatchesLowerText(tokenLower: string, haystackLower: string): boolean {
  if (!haystackLower) return false;
  for (const variant of buildTokenVariants(tokenLower)) {
    if (variant.wordBounded) {
      if (includesWordBounded(haystackLower, variant.text)) {
        return true;
      }
    } else if (haystackLower.includes(variant.text)) {
      return true;
    }
  }
  return false;
}

export function tokenizePersonalRecordQuery(query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return [];
  }
  return trimmed.split(/\s+/);
}

/**
 * Case-insensitive LIKE substring + multi-token + plural-tolerant match against a single label
 * (e.g., matching a muscle group name in autocomplete).
 */
export function matchesPersonalRecordText(
  text: string | null | undefined,
  query: string,
): boolean {
  const tokens = tokenizePersonalRecordQuery(query);
  if (tokens.length === 0) {
    return true;
  }
  const haystackLower = text?.trim().toLowerCase() ?? '';
  if (!haystackLower) {
    return false;
  }
  return tokens.every((token) => tokenMatchesLowerText(token, haystackLower));
}

function classifyPersonalRecordTokens(
  target: PersonalRecordSearchTarget,
  tokens: readonly string[],
): PersonalRecordQueryMatchKind | null {
  if (tokens.length === 0) {
    return null;
  }
  const nameLower = target.exerciseName.trim().toLowerCase();
  const muscleLower = target.muscleGroup?.trim().toLowerCase() ?? '';

  let anyInName = false;
  let anyInMuscle = false;
  for (const token of tokens) {
    const inName = tokenMatchesLowerText(token, nameLower);
    const inMuscle = muscleLower.length > 0 && tokenMatchesLowerText(token, muscleLower);
    if (!inName && !inMuscle) {
      return null;
    }
    if (inName) anyInName = true;
    if (inMuscle) anyInMuscle = true;
  }

  if (anyInName && anyInMuscle) {
    return 'both';
  }
  return anyInName ? 'name' : 'muscle-group';
}

/**
 * Evaluates a LIKE / multi-token / plural-tolerant query across both `exerciseName` and `muscleGroup`.
 * Returns `'both' | 'name' | 'muscle-group'` when every token matches at least one field, or `null`
 * when the query is empty or any token fails to match.
 */
export function classifyPersonalRecordQueryMatch(
  target: PersonalRecordSearchTarget,
  query: string,
): PersonalRecordQueryMatchKind | null {
  return classifyPersonalRecordTokens(target, tokenizePersonalRecordQuery(query));
}

/**
 * Returns true when `query` is empty/whitespace or every whitespace-separated token matches
 * either `exerciseName` or `muscleGroup` via case-insensitive LIKE + plural-tolerant matching.
 */
export function matchesPersonalRecordQuery(
  target: PersonalRecordSearchTarget,
  query: string,
): boolean {
  const tokens = tokenizePersonalRecordQuery(query);
  if (tokens.length === 0) {
    return true;
  }
  return classifyPersonalRecordTokens(target, tokens) !== null;
}
