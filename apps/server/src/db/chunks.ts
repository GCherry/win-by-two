export const DEFAULT_SQL_IN_CHUNK_SIZE = 500;
export const DUAL_SQL_IN_CHUNK_SIZE = 250;

function normalizeChunkSize(chunkSize: number, fallback: number): number {
  if (!Number.isFinite(chunkSize) || chunkSize < 1) {
    return fallback;
  }
  return Math.floor(chunkSize);
}

/**
 * Runs a SQLite `inArray` query callback in bounded, deduplicated chunks so
 * bind-variable counts stay safely below SQLite's parameter limit.
 */
export function queryInChunks<TItem, TResult>(
  items: readonly TItem[],
  runChunk: (chunk: TItem[]) => TResult[],
  chunkSize = DEFAULT_SQL_IN_CHUNK_SIZE,
): TResult[] {
  const unique = [...new Set(items)];
  if (unique.length === 0) {
    return [];
  }
  const size = normalizeChunkSize(chunkSize, DEFAULT_SQL_IN_CHUNK_SIZE);
  const results: TResult[] = [];
  for (let i = 0; i < unique.length; i += size) {
    const chunk = unique.slice(i, i + size);
    results.push(...runChunk(chunk));
  }
  return results;
}

/**
 * Runs a SQLite query containing two `inArray` predicates in paired chunks
 * (default 250 each => <= 500 bind variables per statement).
 */
export function queryInDualChunks<TA, TB, TResult>(
  itemsA: readonly TA[],
  itemsB: readonly TB[],
  runChunk: (chunkA: TA[], chunkB: TB[]) => TResult[],
  chunkSize = DUAL_SQL_IN_CHUNK_SIZE,
): TResult[] {
  const uniqueA = [...new Set(itemsA)];
  const uniqueB = [...new Set(itemsB)];
  if (uniqueA.length === 0 || uniqueB.length === 0) {
    return [];
  }
  const size = normalizeChunkSize(chunkSize, DUAL_SQL_IN_CHUNK_SIZE);
  const results: TResult[] = [];
  for (let i = 0; i < uniqueA.length; i += size) {
    const chunkA = uniqueA.slice(i, i + size);
    for (let j = 0; j < uniqueB.length; j += size) {
      const chunkB = uniqueB.slice(j, j + size);
      results.push(...runChunk(chunkA, chunkB));
    }
  }
  return results;
}
