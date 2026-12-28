import type { ActivitySessionMetrics } from '@wb2/core/types';
import {
  asNumber,
  asRecord,
  asString,
  extractIsoTimestamp,
  parseDurationSec,
  roundFinite,
  safeParseJson,
  type ParsedActivity,
  type ParsedSleepSession,
} from './parser-utils.js';

export function parseSleepDataPoint(raw: Record<string, unknown>): ParsedSleepSession | null {
  const inner = asRecord(raw.sleep) ?? raw;
  const interval = asRecord(inner.interval) ?? asRecord(raw.interval);
  const startedAt =
    extractIsoTimestamp(interval?.startTime) ?? extractIsoTimestamp(inner.startTime);
  const endedAt = extractIsoTimestamp(interval?.endTime) ?? extractIsoTimestamp(inner.endTime);

  if (!startedAt || !endedAt) {
    return null;
  }

  const rawComputedDuration = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  const computedDuration = Number.isFinite(rawComputedDuration) ? Math.max(0, rawComputedDuration) : 0;
  const durationSec = parseDurationSec(inner.duration) ?? computedDuration;

  const summary = asRecord(inner.stagesSummary) ?? asRecord(inner.summary);
  let deepSec = parseDurationSec(summary?.deepDuration) ?? asNumber(summary?.deepSec);
  let lightSec = parseDurationSec(summary?.lightDuration) ?? asNumber(summary?.lightSec);
  let remSec = parseDurationSec(summary?.remDuration) ?? asNumber(summary?.remSec);
  let awakeSec = parseDurationSec(summary?.awakeDuration) ?? asNumber(summary?.awakeSec);

  if (
    deepSec === null &&
    lightSec === null &&
    remSec === null &&
    awakeSec === null &&
    Array.isArray(inner.stages)
  ) {
    let deep = 0;
    let light = 0;
    let rem = 0;
    let awake = 0;
    let sawStage = false;

    for (const rawStage of inner.stages) {
      const stage = asRecord(rawStage);
      if (!stage) continue;
      const stageType = asString(stage.type ?? stage.stage)?.toUpperCase();
      const stageInterval = asRecord(stage.interval);
      const sStart = extractIsoTimestamp(stageInterval?.startTime ?? stage.startTime);
      const sEnd = extractIsoTimestamp(stageInterval?.endTime ?? stage.endTime);
      const stageDelta =
        sStart && sEnd ? Math.round((Date.parse(sEnd) - Date.parse(sStart)) / 1000) : 0;
      const sec =
        parseDurationSec(stage.duration) ?? (Number.isFinite(stageDelta) ? Math.max(0, stageDelta) : 0);

      if (!stageType) continue;
      sawStage = true;
      if (stageType.includes('DEEP')) deep += sec;
      else if (stageType.includes('LIGHT')) light += sec;
      else if (stageType.includes('REM')) rem += sec;
      else if (stageType.includes('AWAKE')) awake += sec;
    }

    if (sawStage) {
      deepSec = deep;
      lightSec = light;
      remSec = rem;
      awakeSec = awake;
    }
  }

  const metadata = asRecord(inner.metadata);
  let efficiency =
    asNumber(inner.efficiency) ??
    asNumber(metadata?.efficiency) ??
    asNumber(summary?.efficiency);

  if (
    efficiency === null &&
    durationSec > 0 &&
    (deepSec !== null || lightSec !== null || remSec !== null)
  ) {
    const asleep = (deepSec ?? 0) + (lightSec ?? 0) + (remSec ?? 0);
    const ratioPct = (asleep / durationSec) * 100;
    efficiency = Number.isFinite(ratioPct) ? roundFinite(ratioPct, 1) : null;
  }

  if (efficiency !== null) {
    efficiency = Math.min(100, Math.max(0, efficiency));
  }

  const externalId = asString(raw.name) ?? asString(raw.id) ?? `${startedAt}_${endedAt}`;
  return {
    id: `google-health:sleep:${externalId}`,
    startedAt,
    endedAt,
    durationSec,
    deepSec: deepSec !== null ? Math.round(deepSec) : null,
    lightSec: lightSec !== null ? Math.round(lightSec) : null,
    remSec: remSec !== null ? Math.round(remSec) : null,
    awakeSec: awakeSec !== null ? Math.round(awakeSec) : null,
    efficiency,
    rawJson: JSON.stringify(raw),
  };
}

export function parseExerciseDataPoint(raw: Record<string, unknown>): ParsedActivity | null {
  const inner = asRecord(raw.exercise) ?? raw;
  const interval = asRecord(inner.interval) ?? asRecord(raw.interval);
  const startedAt =
    extractIsoTimestamp(interval?.startTime) ?? extractIsoTimestamp(inner.startTime);
  const endedAt = extractIsoTimestamp(interval?.endTime) ?? extractIsoTimestamp(inner.endTime);

  if (!startedAt || !endedAt) {
    return null;
  }

  const rawComputedDuration = Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000);
  const computedDuration = Number.isFinite(rawComputedDuration) ? Math.max(0, rawComputedDuration) : 0;
  const durationSec =
    parseDurationSec(inner.activeDuration) ??
    parseDurationSec(inner.duration) ??
    computedDuration;

  const metrics = asRecord(inner.metricsSummary) ?? asRecord(inner.metrics);
  const distanceMm = asNumber(metrics?.distanceMillimeters);
  const distanceM =
    distanceMm !== null
      ? roundFinite(distanceMm / 1000, 2)
      : (asNumber(metrics?.distanceMeters) ?? asNumber(inner.distanceM));

  const calories =
    asNumber(metrics?.caloriesKcal) ??
    asNumber(metrics?.calories) ??
    asNumber(inner.caloriesKcal);

  const name =
    asString(inner.displayName) ??
    asString(inner.exerciseType) ??
    asString(inner.activityName) ??
    'Activity';

  const externalId = asString(raw.name) ?? asString(raw.id) ?? `${startedAt}_${name}`;
  return {
    id: `google-health:exercise:${externalId}`,
    source: 'google-health',
    externalId,
    name,
    startedAt,
    endedAt,
    durationSec,
    distanceM,
    caloriesKcal: calories !== null ? Math.round(calories) : null,
    rawJson: JSON.stringify(raw),
  };
}

export function extractActivitySessionMetrics(rawJson: string): ActivitySessionMetrics {
  const root = safeParseJson(rawJson);
  if (!root) {
    return {
      exerciseType: null,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
      activeZoneMinutes: null,
      steps: null,
      elevationGainM: null,
    };
  }
  const inner = asRecord(root.exercise) ?? root;
  const metricsSummary = asRecord(inner.metricsSummary) ?? asRecord(inner.metrics);
  const elevDirect = asNumber(
    metricsSummary?.elevationGainMeters ?? inner.elevationGainM ?? inner.elevationGainMeters,
  );
  const elevMm = asNumber(
    metricsSummary?.elevationGainMillimeters ?? inner.elevationGainMillimeters,
  );
  const elevationGainM =
    elevDirect !== null ? elevDirect : elevMm !== null ? roundFinite(elevMm / 1000, 2) : null;
  return {
    exerciseType: asString(inner.exerciseType ?? inner.activityType ?? root.exerciseType),
    avgHeartRateBpm: asNumber(
      metricsSummary?.averageHeartRateBeatsPerMinute ??
        metricsSummary?.avgHeartRateBpm ??
        inner.averageHeartRate ??
        inner.avgHeartRateBpm,
    ),
    maxHeartRateBpm: asNumber(
      metricsSummary?.maxHeartRateBeatsPerMinute ??
        metricsSummary?.maxHeartRateBpm ??
        inner.maxHeartRate ??
        inner.maxHeartRateBpm,
    ),
    activeZoneMinutes: asNumber(metricsSummary?.activeZoneMinutes ?? inner.activeZoneMinutes),
    steps: asNumber(metricsSummary?.steps ?? inner.steps),
    elevationGainM,
  };
}
