import type { SyncConnectionState, SyncErrorCode } from './core.js';

export type PelotonErrorCode = SyncErrorCode | 'mfa_required' | 'invalid_credentials';

export interface PelotonConnectionStatus {
  source: 'peloton';
  label: 'Peloton';
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  lastAttemptAt: string | null;
  expiresAt: string | null;
  hasRefreshToken: boolean;
  expiringSoon: boolean;
  cachedWorkoutsCount: number;
  errorCode: PelotonErrorCode | null;
  detail: string | null;
}

export type PelotonConnectInput =
  | { mode: 'password'; username: string; password: string }
  | { mode: 'token'; token: string; tokenKind: 'refresh_token' | 'access_token' };

export interface PelotonConnectResponse {
  status: PelotonConnectionStatus;
}

export interface PelotonSyncRunCounts {
  workoutsFetched: number;
  workoutsSkippedCached: number;
  workoutsTotalCompleteSeen: number;
}

export interface PelotonSyncRunResult {
  source: 'peloton';
  mode: 'backfill' | 'incremental' | 'full';
  status: PelotonConnectionStatus;
  counts: PelotonSyncRunCounts;
}

export interface PelotonParallelSyncOutcome {
  source: 'peloton';
  outcome: 'synced' | 'skipped' | 'error';
  reason?: string;
  result?: PelotonSyncRunResult;
  errorCode?: PelotonErrorCode;
  errorMessage?: string;
  status: PelotonConnectionStatus;
}

export type PelotonSeriesMetricKey =
  | 'outputWatts'
  | 'cadenceRpm'
  | 'resistancePct'
  | 'heartRateBpm'
  | 'speedMps'
  | 'inclinePct'
  | 'strokeRateSpm';

export interface PelotonPerformanceSeries {
  everyNSeconds: number;
  offsetsSec: number[];
  metrics: Partial<Record<PelotonSeriesMetricKey, Array<number | null>>>;
}

export interface PelotonAchievement {
  id: string;
  name: string;
  slug: string | null;
}

export interface PelotonWorkoutRecord {
  id: string;
  externalId: string;
  rideId: string | null;
  discipline: string;
  deviceType: string | null;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  classTitle: string | null;
  instructorName: string | null;
  difficultyRating: number | null;
  totalOutputKj: number | null;
  isTotalWorkPr: boolean;
  avgOutputWatts: number | null;
  maxOutputWatts: number | null;
  avgCadenceRpm: number | null;
  maxCadenceRpm: number | null;
  avgResistancePct: number | null;
  maxResistancePct: number | null;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  distanceM: number | null;
  elevationGainM: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  avgInclinePct: number | null;
  maxInclinePct: number | null;
  avgStrokeRateSpm: number | null;
  maxStrokeRateSpm: number | null;
  caloriesKcal: number | null;
  activeCaloriesKcal: number | null;
  striveScore: number | null;
  hrZonesSecJson: string | null;
  ftpWatts: number | null;
  leaderboardRank: number | null;
  totalLeaderboardUsers: number | null;
  achievementsJson: string | null;
  performanceSeriesJson: string | null;
  rawJson: string;
}

export interface PelotonEnrichmentSummary {
  pelotonWorkoutId: string;
  externalId: string;
  discipline: string;
  displayTitle: string;
  classTitle: string | null;
  instructorName: string | null;
  totalOutputKj: number | null;
  isTotalWorkPr: boolean;
  avgOutputWatts: number | null;
  avgCadenceRpm: number | null;
  avgResistancePct: number | null;
  striveScore: number | null;
  ftpWatts: number | null;
  leaderboardRank: number | null;
  totalLeaderboardUsers: number | null;
  standalone: boolean;
}

export interface PelotonSessionDetail extends PelotonEnrichmentSummary {
  rideId: string | null;
  deviceType: string | null;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  difficultyRating: number | null;
  maxOutputWatts: number | null;
  maxCadenceRpm: number | null;
  maxResistancePct: number | null;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  distanceM: number | null;
  elevationGainM: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  avgInclinePct: number | null;
  maxInclinePct: number | null;
  avgStrokeRateSpm: number | null;
  maxStrokeRateSpm: number | null;
  caloriesKcal: number | null;
  activeCaloriesKcal: number | null;
  hrZonesSec: [number, number, number, number, number] | null;
  achievements: PelotonAchievement[];
  performanceSeries: PelotonPerformanceSeries | null;
}

export interface PelotonFreshness {
  source: 'peloton';
  label: 'Peloton';
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  freshnessLabel: string;
  isStale: boolean;
  hasData: boolean;
  cachedWorkoutsCount?: number;
  warning: string | null;
}
