import type {
  PelotonAchievement,
  PelotonPerformanceSeries,
  PelotonSeriesMetricKey,
  PelotonWorkoutRecord,
} from '@wb2/core/types';

export const PELOTON_JUST_RIDE_SENTINEL_ID = '00000000000000000000000000000000';

const MI_TO_M = 1609.344;
const KM_TO_M = 1000;
const FT_TO_M = 0.3048;
const MPH_TO_MPS = 0.44704;
const KPH_TO_MPS = 1 / 3.6;

const PLACEHOLDER_INSTRUCTOR_RE = /^(just\s+(ride|run|row|walk|workout)|freestyle|none|n\/a)$/i;
const PLACEHOLDER_TITLE_RE = /^(just\s+(ride|run|row|walk|workout))$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function finitePositiveInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

export type PelotonUnitDimension =
  | 'distance'
  | 'elevation'
  | 'speed'
  | 'pace'
  | 'row_split'
  | 'work'
  | 'power'
  | 'cadence'
  | 'percent'
  | 'heart_rate'
  | 'calories';

/**
 * Positive-allowlist SI unit conversion for Peloton REST payloads.
 * Returns null for unknown units, NaN, infinities, or negative values.
 */
export function normalizePelotonUnitValue(
  rawValue: unknown,
  rawUnit: unknown,
  dimension: PelotonUnitDimension,
): number | null {
  const value = finiteNonNegative(rawValue);
  if (value === null) {
    return null;
  }
  const unit = typeof rawUnit === 'string' ? rawUnit.trim().toLowerCase() : '';
  if (!unit) {
    return null;
  }

  switch (dimension) {
    case 'distance':
      if (unit === 'mi' || unit === 'mile' || unit === 'miles') return value * MI_TO_M;
      if (unit === 'km' || unit === 'kilometer' || unit === 'kilometers') return value * KM_TO_M;
      if (unit === 'm' || unit === 'meter' || unit === 'meters') return value;
      return null;
    case 'elevation':
      if (unit === 'ft' || unit === 'foot' || unit === 'feet') return value * FT_TO_M;
      if (unit === 'm' || unit === 'meter' || unit === 'meters') return value;
      return null;
    case 'speed':
      if (unit === 'mph') return value * MPH_TO_MPS;
      if (unit === 'kph' || unit === 'km/h' || unit === 'kmh') return value * KPH_TO_MPS;
      if (unit === 'm/s' || unit === 'mps') return value;
      return null;
    case 'pace':
      if (value <= 0) return null;
      if (unit === 'min/mi') return MI_TO_M / (value * 60);
      if (unit === 'min/km') return KM_TO_M / (value * 60);
      return null;
    case 'row_split':
      if (value <= 0) return null;
      if (unit === 'min/500m') return 500 / (value * 60);
      if (unit === 's/500m' || unit === 'sec/500m') return 500 / value;
      return null;
    case 'work':
      if (unit === 'kj') return value;
      if (unit === 'j') return value / 1000;
      return null;
    case 'power':
      if (unit === 'w' || unit === 'watt' || unit === 'watts') return value;
      return null;
    case 'cadence':
      if (unit === 'rpm' || unit === 'spm') return value;
      return null;
    case 'percent':
      if (unit === '%' || unit === 'pct') return Math.min(100, value);
      return null;
    case 'heart_rate':
      if (unit === 'bpm') return value;
      return null;
    case 'calories':
      if (unit === 'kcal' || unit === 'cal' || unit === 'calories') return value;
      return null;
  }
}

export interface PelotonWorkoutSummaryItem {
  externalId: string;
  status: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  raw: Record<string, unknown>;
}

export function parsePelotonMe(raw: unknown): { userId: string } {
  if (!isRecord(raw) || typeof raw.id !== 'string' || !raw.id.trim()) {
    throw new Error('Peloton /api/me payload missing user id');
  }
  return { userId: raw.id.trim() };
}

function resolveWorkoutTimestamps(item: Record<string, unknown>, ride: Record<string, unknown> | null) {
  const startSec = finiteNonNegative(item.start_time) ?? finiteNonNegative(item.created_at);
  const startMs = startSec !== null ? startSec * 1000 : NaN;
  const startedAt = Number.isFinite(startMs) ? new Date(startMs).toISOString() : new Date(0).toISOString();

  const rideDurationSec = finiteNonNegative(ride?.duration) ?? finiteNonNegative(item.duration) ?? 0;
  const rawEndSec = finiteNonNegative(item.end_time);
  const effectiveEndSec =
    rawEndSec !== null && startSec !== null && rawEndSec > startSec
      ? rawEndSec
      : startSec !== null
        ? startSec + rideDurationSec
        : 0;
  const durationSec =
    startSec !== null && effectiveEndSec > startSec
      ? Math.round(effectiveEndSec - startSec)
      : Math.round(rideDurationSec);
  const endedAt = Number.isFinite(effectiveEndSec * 1000)
    ? new Date(effectiveEndSec * 1000).toISOString()
    : startedAt;

  return { startedAt, endedAt, durationSec: Math.max(0, durationSec) };
}

export function parsePelotonWorkoutList(raw: unknown): {
  items: PelotonWorkoutSummaryItem[];
  pageCount: number;
} {
  if (!isRecord(raw)) {
    return { items: [], pageCount: 0 };
  }
  const pageCount = finitePositiveInt(raw.page_count) ?? 0;
  const data = Array.isArray(raw.data) ? raw.data : [];
  const items: PelotonWorkoutSummaryItem[] = [];

  for (const entry of data) {
    if (!isRecord(entry)) continue;
    const externalId = nonEmptyString(entry.id);
    if (!externalId) continue;
    const status = (nonEmptyString(entry.status) ?? '').toUpperCase();
    const ride = isRecord(entry.ride) ? entry.ride : null;
    const { startedAt, endedAt, durationSec } = resolveWorkoutTimestamps(entry, ride);
    items.push({ externalId, status, startedAt, endedAt, durationSec, raw: entry });
  }

  return { items, pageCount };
}

export function parsePelotonHrZones(rawDetail: unknown): [number, number, number, number, number] | null {
  if (!isRecord(rawDetail) || !isRecord(rawDetail.effort_zones)) {
    return null;
  }
  const durations = rawDetail.effort_zones.heart_rate_zone_durations;
  if (!isRecord(durations)) {
    return null;
  }
  const zones: [number, number, number, number, number] = [
    finiteNonNegative(durations.heart_rate_z1_duration) ?? 0,
    finiteNonNegative(durations.heart_rate_z2_duration) ?? 0,
    finiteNonNegative(durations.heart_rate_z3_duration) ?? 0,
    finiteNonNegative(durations.heart_rate_z4_duration) ?? 0,
    finiteNonNegative(durations.heart_rate_z5_duration) ?? 0,
  ];
  return zones.some((v) => v > 0) ? zones : null;
}

export function parsePelotonAchievements(rawDetail: unknown): PelotonAchievement[] {
  if (!isRecord(rawDetail) || !Array.isArray(rawDetail.achievement_templates)) {
    return [];
  }
  const out: PelotonAchievement[] = [];
  for (const item of rawDetail.achievement_templates) {
    if (!isRecord(item)) continue;
    const id = nonEmptyString(item.id);
    const name = nonEmptyString(item.name);
    if (!id || !name) continue;
    out.push({ id, name, slug: nonEmptyString(item.slug) });
  }
  return out;
}

export interface ParsedPelotonGraph {
  totalOutputKj: number | null;
  distanceM: number | null;
  elevationGainM: number | null;
  caloriesKcal: number | null;
  activeCaloriesKcal: number | null;
  avgOutputWatts: number | null;
  maxOutputWatts: number | null;
  avgCadenceRpm: number | null;
  maxCadenceRpm: number | null;
  avgResistancePct: number | null;
  maxResistancePct: number | null;
  avgHeartRateBpm: number | null;
  maxHeartRateBpm: number | null;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  avgInclinePct: number | null;
  maxInclinePct: number | null;
  avgStrokeRateSpm: number | null;
  maxStrokeRateSpm: number | null;
  performanceSeries: PelotonPerformanceSeries | null;
}

function emptyParsedGraph(): ParsedPelotonGraph {
  return {
    totalOutputKj: null,
    distanceM: null,
    elevationGainM: null,
    caloriesKcal: null,
    activeCaloriesKcal: null,
    avgOutputWatts: null,
    maxOutputWatts: null,
    avgCadenceRpm: null,
    maxCadenceRpm: null,
    avgResistancePct: null,
    maxResistancePct: null,
    avgHeartRateBpm: null,
    maxHeartRateBpm: null,
    avgSpeedMps: null,
    maxSpeedMps: null,
    avgInclinePct: null,
    maxInclinePct: null,
    avgStrokeRateSpm: null,
    maxStrokeRateSpm: null,
    performanceSeries: null,
  };
}

function convertMetricArray(values: unknown, unit: unknown, dimension: PelotonUnitDimension): Array<number | null> {
  if (!Array.isArray(values)) {
    return [];
  }
  return values.map((v) => normalizePelotonUnitValue(v, unit, dimension));
}

export function parsePelotonPerformanceGraph(raw: unknown): ParsedPelotonGraph {
  const result = emptyParsedGraph();
  if (!isRecord(raw)) {
    return result;
  }

  const processSummary = (entry: unknown) => {
    if (!isRecord(entry)) return;
    const slug = (nonEmptyString(entry.slug) ?? '').toLowerCase();
    const unit = entry.display_unit;
    const val = entry.value;

    if (slug === 'total_output') {
      result.totalOutputKj = normalizePelotonUnitValue(val, unit, 'work') ?? result.totalOutputKj;
    } else if (slug === 'distance') {
      result.distanceM = normalizePelotonUnitValue(val, unit, 'distance') ?? result.distanceM;
    } else if (slug === 'elevation') {
      result.elevationGainM =
        normalizePelotonUnitValue(val, unit, 'elevation') ?? result.elevationGainM;
    } else if (slug === 'calories') {
      result.caloriesKcal = normalizePelotonUnitValue(val, unit, 'calories') ?? result.caloriesKcal;
    } else if (slug === 'active_calories') {
      result.activeCaloriesKcal =
        normalizePelotonUnitValue(val, unit, 'calories') ?? result.activeCaloriesKcal;
    } else if (slug === 'avg_output') {
      result.avgOutputWatts = normalizePelotonUnitValue(val, unit, 'power') ?? result.avgOutputWatts;
    } else if (slug === 'avg_cadence') {
      result.avgCadenceRpm = normalizePelotonUnitValue(val, unit, 'cadence') ?? result.avgCadenceRpm;
    } else if (slug === 'avg_resistance') {
      result.avgResistancePct =
        normalizePelotonUnitValue(val, unit, 'percent') ?? result.avgResistancePct;
    } else if (slug === 'avg_speed') {
      result.avgSpeedMps = normalizePelotonUnitValue(val, unit, 'speed') ?? result.avgSpeedMps;
    } else if (slug === 'avg_pace') {
      result.avgSpeedMps = normalizePelotonUnitValue(val, unit, 'pace') ?? result.avgSpeedMps;
    } else if (slug === 'avg_incline') {
      result.avgInclinePct =
        normalizePelotonUnitValue(val, unit, 'percent') ?? result.avgInclinePct;
    } else if (slug === 'avg_stroke_rate') {
      result.avgStrokeRateSpm =
        normalizePelotonUnitValue(val, unit, 'cadence') ?? result.avgStrokeRateSpm;
    } else if (slug === 'avg_split_pace') {
      result.avgSpeedMps = normalizePelotonUnitValue(val, unit, 'row_split') ?? result.avgSpeedMps;
    }
  };

  if (Array.isArray(raw.summaries)) raw.summaries.forEach(processSummary);
  if (Array.isArray(raw.average_summaries)) raw.average_summaries.forEach(processSummary);

  const offsetsRaw = Array.isArray(raw.seconds_since_pedaling_start)
    ? raw.seconds_since_pedaling_start
    : [];
  const offsetsSec = offsetsRaw
    .map((v) => finiteNonNegative(v))
    .filter((v): v is number => v !== null);
  const seriesMetrics: Partial<Record<PelotonSeriesMetricKey, Array<number | null>>> = {};

  const ingestMetric = (metric: Record<string, unknown>) => {
    const slug = (nonEmptyString(metric.slug) ?? '').toLowerCase();
    const unit = metric.display_unit;
    const avg = metric.average_value;
    const max = metric.max_value;

    if (slug === 'output') {
      result.avgOutputWatts = normalizePelotonUnitValue(avg, unit, 'power') ?? result.avgOutputWatts;
      result.maxOutputWatts = normalizePelotonUnitValue(max, unit, 'power') ?? result.maxOutputWatts;
      const arr = convertMetricArray(metric.values, unit, 'power');
      if (arr.length > 0) seriesMetrics.outputWatts = arr;
    } else if (slug === 'cadence') {
      result.avgCadenceRpm = normalizePelotonUnitValue(avg, unit, 'cadence') ?? result.avgCadenceRpm;
      result.maxCadenceRpm = normalizePelotonUnitValue(max, unit, 'cadence') ?? result.maxCadenceRpm;
      const arr = convertMetricArray(metric.values, unit, 'cadence');
      if (arr.length > 0) seriesMetrics.cadenceRpm = arr;
    } else if (slug === 'resistance') {
      result.avgResistancePct =
        normalizePelotonUnitValue(avg, unit, 'percent') ?? result.avgResistancePct;
      result.maxResistancePct =
        normalizePelotonUnitValue(max, unit, 'percent') ?? result.maxResistancePct;
      const arr = convertMetricArray(metric.values, unit, 'percent');
      if (arr.length > 0) seriesMetrics.resistancePct = arr;
    } else if (slug === 'heart_rate') {
      result.avgHeartRateBpm =
        normalizePelotonUnitValue(avg, unit, 'heart_rate') ?? result.avgHeartRateBpm;
      result.maxHeartRateBpm =
        normalizePelotonUnitValue(max, unit, 'heart_rate') ?? result.maxHeartRateBpm;
      const arr = convertMetricArray(metric.values, unit, 'heart_rate');
      if (arr.length > 0) seriesMetrics.heartRateBpm = arr;
    } else if (slug === 'speed') {
      result.avgSpeedMps = normalizePelotonUnitValue(avg, unit, 'speed') ?? result.avgSpeedMps;
      result.maxSpeedMps = normalizePelotonUnitValue(max, unit, 'speed') ?? result.maxSpeedMps;
      const arr = convertMetricArray(metric.values, unit, 'speed');
      if (arr.length > 0) seriesMetrics.speedMps = arr;
    } else if (slug === 'pace') {
      // Tread pace: smaller min/mi or min/km = faster speed; max_value holds the fastest pace.
      const paceAvgMps = normalizePelotonUnitValue(avg, unit, 'pace');
      const paceFastMps = normalizePelotonUnitValue(max, unit, 'pace');
      result.avgSpeedMps = result.avgSpeedMps ?? paceAvgMps;
      if (paceFastMps !== null) {
        result.maxSpeedMps =
          result.maxSpeedMps !== null ? Math.max(result.maxSpeedMps, paceFastMps) : paceFastMps;
      }
      if (!seriesMetrics.speedMps) {
        const arr = convertMetricArray(metric.values, unit, 'pace');
        if (arr.length > 0) seriesMetrics.speedMps = arr;
      }
      if (Array.isArray(metric.alternatives)) {
        for (const alt of metric.alternatives) {
          if (isRecord(alt)) ingestMetric(alt);
        }
      }
    } else if (slug === 'incline') {
      result.avgInclinePct =
        normalizePelotonUnitValue(avg, unit, 'percent') ?? result.avgInclinePct;
      result.maxInclinePct =
        normalizePelotonUnitValue(max, unit, 'percent') ?? result.maxInclinePct;
      const arr = convertMetricArray(metric.values, unit, 'percent');
      if (arr.length > 0) seriesMetrics.inclinePct = arr;
    } else if (slug === 'stroke_rate') {
      result.avgStrokeRateSpm =
        normalizePelotonUnitValue(avg, unit, 'cadence') ?? result.avgStrokeRateSpm;
      result.maxStrokeRateSpm =
        normalizePelotonUnitValue(max, unit, 'cadence') ?? result.maxStrokeRateSpm;
      const arr = convertMetricArray(metric.values, unit, 'cadence');
      if (arr.length > 0) seriesMetrics.strokeRateSpm = arr;
    } else if (slug === 'split_pace') {
      const splitAvgMps = normalizePelotonUnitValue(avg, unit, 'row_split');
      const splitFastMps = normalizePelotonUnitValue(max, unit, 'row_split');
      result.avgSpeedMps = result.avgSpeedMps ?? splitAvgMps;
      if (splitFastMps !== null) {
        result.maxSpeedMps =
          result.maxSpeedMps !== null ? Math.max(result.maxSpeedMps, splitFastMps) : splitFastMps;
      }
      if (!seriesMetrics.speedMps) {
        const arr = convertMetricArray(metric.values, unit, 'row_split');
        if (arr.length > 0) seriesMetrics.speedMps = arr;
      }
    }
  };

  if (Array.isArray(raw.metrics)) {
    for (const metric of raw.metrics) {
      if (isRecord(metric)) ingestMetric(metric);
    }
  }

  if (offsetsSec.length > 0) {
    result.performanceSeries = {
      everyNSeconds: 60,
      offsetsSec,
      metrics: seriesMetrics,
    };
  }

  return result;
}

export function parsePelotonWorkoutRecord(
  listItem: unknown,
  detail: unknown | null,
  graph: unknown | null,
): PelotonWorkoutRecord {
  const base = isRecord(listItem) ? listItem : {};
  const det = isRecord(detail) ? detail : null;
  const externalId = nonEmptyString(det?.id) ?? nonEmptyString(base.id);
  if (!externalId) {
    throw new Error('Peloton workout payload missing id');
  }

  const rawRide = isRecord(det?.ride) ? det.ride : isRecord(base.ride) ? base.ride : null;
  const rawRideId = nonEmptyString(rawRide?.id);
  const rideId =
    rawRideId && rawRideId !== PELOTON_JUST_RIDE_SENTINEL_ID ? rawRideId : null;

  const merged = det ? { ...base, ...det } : base;
  const { startedAt, endedAt, durationSec } = resolveWorkoutTimestamps(merged, rawRide);
  const discipline =
    (nonEmptyString(det?.fitness_discipline) ?? nonEmptyString(base.fitness_discipline) ?? 'other').toLowerCase();
  const deviceType = nonEmptyString(det?.device_type) ?? nonEmptyString(base.device_type);

  const rawTitle = nonEmptyString(rawRide?.title);
  const classTitle =
    rideId === null && rawTitle && PLACEHOLDER_TITLE_RE.test(rawTitle) ? null : rawTitle;

  const instructorObj = isRecord(rawRide?.instructor) ? rawRide.instructor : null;
  const rawInstructor = nonEmptyString(instructorObj?.name);
  const instructorName =
    rawInstructor && PLACEHOLDER_INSTRUCTOR_RE.test(rawInstructor) ? null : rawInstructor;

  const difficultyRating = finiteNonNegative(rawRide?.difficulty_rating_avg);
  const rawWorkJoules = finiteNonNegative(det?.total_work) ?? finiteNonNegative(base.total_work);
  const parsedGraph = parsePelotonPerformanceGraph(graph);
  const totalOutputKj =
    rawWorkJoules !== null ? Math.round((rawWorkJoules / 1000) * 10) / 10 : parsedGraph.totalOutputKj;

  const isTotalWorkPr = Boolean(det?.is_total_work_personal_record ?? base.is_total_work_personal_record);
  const effortZones = isRecord(det?.effort_zones) ? det.effort_zones : null;
  const striveScore = finiteNonNegative(effortZones?.total_effort_points);
  const hrZones = parsePelotonHrZones(det);
  const ftpInfo = isRecord(det?.ftp_info) ? det.ftp_info : null;
  const ftpWatts = finiteNonNegative(ftpInfo?.ftp);
  const leaderboardRank = finitePositiveInt(det?.leaderboard_rank);
  const totalLeaderboardUsers = finitePositiveInt(det?.total_leaderboard_users);
  const achievements = parsePelotonAchievements(det);

  return {
    id: `peloton:${externalId}`,
    externalId,
    rideId,
    discipline,
    deviceType,
    startedAt,
    endedAt,
    durationSec,
    classTitle,
    instructorName,
    difficultyRating,
    totalOutputKj,
    isTotalWorkPr,
    avgOutputWatts: parsedGraph.avgOutputWatts,
    maxOutputWatts: parsedGraph.maxOutputWatts,
    avgCadenceRpm: parsedGraph.avgCadenceRpm,
    maxCadenceRpm: parsedGraph.maxCadenceRpm,
    avgResistancePct: parsedGraph.avgResistancePct,
    maxResistancePct: parsedGraph.maxResistancePct,
    avgHeartRateBpm: parsedGraph.avgHeartRateBpm,
    maxHeartRateBpm: parsedGraph.maxHeartRateBpm,
    distanceM: parsedGraph.distanceM,
    elevationGainM: parsedGraph.elevationGainM,
    avgSpeedMps: parsedGraph.avgSpeedMps,
    maxSpeedMps: parsedGraph.maxSpeedMps,
    avgInclinePct: parsedGraph.avgInclinePct,
    maxInclinePct: parsedGraph.maxInclinePct,
    avgStrokeRateSpm: parsedGraph.avgStrokeRateSpm,
    maxStrokeRateSpm: parsedGraph.maxStrokeRateSpm,
    caloriesKcal: parsedGraph.caloriesKcal,
    activeCaloriesKcal: parsedGraph.activeCaloriesKcal,
    striveScore,
    hrZonesSecJson: hrZones ? JSON.stringify(hrZones) : null,
    ftpWatts,
    leaderboardRank,
    totalLeaderboardUsers,
    achievementsJson: achievements.length > 0 ? JSON.stringify(achievements) : null,
    performanceSeriesJson: parsedGraph.performanceSeries
      ? JSON.stringify(parsedGraph.performanceSeries)
      : null,
    rawJson: JSON.stringify({ listItem: base, detail: det, performanceGraph: graph }),
  };
}
