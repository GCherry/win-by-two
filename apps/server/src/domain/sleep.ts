import { compareUtf16 } from '../shared/sort.js';
import { compareTimestampsAsc } from './window.js';

export interface SleepTieBreakRecord {
  id: string;
  endedAt: string;
  durationSec: number;
}

/**
 * Canonical sleep-session selection when multiple sessions end on the same UTC date.
 * Prefers longer finite duration, then later wake instant (`endedAt`), then smaller UTF-16 `id`.
 */
export function isPreferredSleepSession(
  candidate: SleepTieBreakRecord,
  current: SleepTieBreakRecord | undefined,
): boolean {
  if (!Number.isFinite(candidate.durationSec)) {
    return false;
  }
  if (!current || !Number.isFinite(current.durationSec)) {
    return true;
  }
  if (candidate.durationSec !== current.durationSec) {
    return candidate.durationSec > current.durationSec;
  }
  const endedCmp = compareTimestampsAsc(candidate.endedAt, current.endedAt);
  if (endedCmp !== 0) {
    return endedCmp > 0;
  }
  return compareUtf16(candidate.id, current.id) < 0;
}
