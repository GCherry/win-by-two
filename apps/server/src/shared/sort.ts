/**
 * Deterministic locale-independent UTF-16 code-unit string comparison.
 */
export function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
