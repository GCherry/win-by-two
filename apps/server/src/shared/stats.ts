/**
 * Returns the arithmetic mean of all finite values, or `null` when none are finite.
 */
export function meanOf(values: readonly number[]): number | null {
  let sum = 0;
  let count = 0;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    sum += value;
    count += 1;
  }
  return count === 0 ? null : sum / count;
}

/**
 * Safely parses a JSON-encoded string array, optionally trimming entries and dropping blanks.
 */
export function parseStringArray(
  raw: string,
  options?: { trim?: boolean },
): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return [];
    }
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      if (options?.trim) {
        const trimmed = item.trim();
        if (trimmed) {
          result.push(trimmed);
        }
      } else {
        result.push(item);
      }
    }
    return result;
  } catch {
    // Ignore malformed JSON array in cached metadata.
    return [];
  }
}
