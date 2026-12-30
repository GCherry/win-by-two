import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  normalizePelotonUnitValue,
  parsePelotonPerformanceGraph,
  parsePelotonWorkoutRecord,
  PELOTON_JUST_RIDE_SENTINEL_ID,
} from '../peloton/parsers.js';

describe('Peloton parsers & SI unit allowlist invariants', () => {
  it('parses a cycling workout with detail, HR zones, FTP, leaderboard, achievements, and every_n=60 graph', () => {
    const startSec = 1767000000;
    const listItem = {
      id: 'pw-cycle-1',
      status: 'COMPLETE',
      start_time: startSec,
      end_time: startSec + 1800,
      fitness_discipline: 'cycling',
      device_type: 'home_bike_v1',
      total_work: 325_000, // 325 kJ
      is_total_work_personal_record: true,
      ride: {
        id: 'ride-123',
        title: '30 min HIIT & Hills Ride',
        duration: 1800,
        difficulty_rating_avg: 8.4,
        instructor: { name: 'Alex Toussaint' },
      },
    };
    const detail = {
      ...listItem,
      leaderboard_rank: 42,
      total_leaderboard_users: 1200,
      ftp_info: { ftp: 245 },
      effort_zones: {
        total_effort_points: 54.6,
        heart_rate_zone_durations: {
          heart_rate_z1_duration: 60,
          heart_rate_z2_duration: 300,
          heart_rate_z3_duration: 600,
          heart_rate_z4_duration: 660,
          heart_rate_z5_duration: 180,
        },
      },
      achievement_templates: [
        { id: 'ach-1', name: 'PR', slug: 'total_work_pr' },
      ],
    };
    const graph = {
      duration: 1800,
      seconds_since_pedaling_start: [0, 60, 120],
      summaries: [
        { slug: 'total_output', value: 325, display_unit: 'kj' },
        { slug: 'distance', value: 10, display_unit: 'mi' },
        { slug: 'calories', value: 420, display_unit: 'kcal' },
      ],
      average_summaries: [
        { slug: 'avg_output', value: 181, display_unit: 'watts' },
        { slug: 'avg_cadence', value: 86, display_unit: 'rpm' },
        { slug: 'avg_resistance', value: 47, display_unit: '%' },
        { slug: 'avg_speed', value: 20, display_unit: 'mph' },
      ],
      metrics: [
        { slug: 'output', average_value: 181, max_value: 390, display_unit: 'watts', values: [120, 210, 195] },
        { slug: 'cadence', average_value: 86, max_value: 112, display_unit: 'rpm', values: [80, 92, 85] },
        { slug: 'resistance', average_value: 47, max_value: 65, display_unit: '%', values: [40, 52, 48] },
        { slug: 'heart_rate', average_value: 156, max_value: 182, display_unit: 'bpm', values: [130, 162, 170] },
      ],
    };

    const record = parsePelotonWorkoutRecord(listItem, detail, graph);
    expect(record.id).toBe('peloton:pw-cycle-1');
    expect(record.externalId).toBe('pw-cycle-1');
    expect(record.rideId).toBe('ride-123');
    expect(record.discipline).toBe('cycling');
    expect(record.classTitle).toBe('30 min HIIT & Hills Ride');
    expect(record.instructorName).toBe('Alex Toussaint');
    expect(record.totalOutputKj).toBe(325);
    expect(record.isTotalWorkPr).toBe(true);
    expect(record.avgOutputWatts).toBe(181);
    expect(record.maxOutputWatts).toBe(390);
    expect(record.avgCadenceRpm).toBe(86);
    expect(record.maxCadenceRpm).toBe(112);
    expect(record.avgResistancePct).toBe(47);
    expect(record.maxResistancePct).toBe(65);
    expect(record.avgHeartRateBpm).toBe(156);
    expect(record.maxHeartRateBpm).toBe(182);
    expect(record.distanceM).toBeCloseTo(16093.44, 1);
    expect(record.avgSpeedMps).toBeCloseTo(8.9408, 3);
    expect(record.caloriesKcal).toBe(420);
    expect(record.striveScore).toBe(54.6);
    expect(record.ftpWatts).toBe(245);
    expect(record.leaderboardRank).toBe(42);
    expect(record.totalLeaderboardUsers).toBe(1200);
    expect(JSON.parse(record.hrZonesSecJson!)).toEqual([60, 300, 600, 660, 180]);
    expect(JSON.parse(record.achievementsJson!)).toHaveLength(1);
    const series = JSON.parse(record.performanceSeriesJson!);
    expect(series.offsetsSec).toEqual([0, 60, 120]);
    expect(series.metrics.outputWatts).toEqual([120, 210, 195]);
  });

  it('handles Just Ride sentinel, placeholder instructor, and end_time === start_time fallback', () => {
    const startSec = 1767000000;
    const record = parsePelotonWorkoutRecord(
      {
        id: 'pw-just-1',
        status: 'COMPLETE',
        start_time: startSec,
        end_time: startSec,
        fitness_discipline: 'cycling',
        total_work: 0,
        ride: {
          id: PELOTON_JUST_RIDE_SENTINEL_ID,
          title: 'Just Ride',
          duration: 1200,
          instructor: { name: 'JUST RIDE' },
        },
      },
      null,
      null,
    );

    expect(record.rideId).toBeNull();
    expect(record.classTitle).toBeNull();
    expect(record.instructorName).toBeNull();
    expect(record.durationSec).toBe(1200);
    expect(record.endedAt).toBe(new Date((startSec + 1200) * 1000).toISOString());
  });

  it('extracts Tread pace alternatives and treats max_value as fastest (smallest) pace', () => {
    const parsed = parsePelotonPerformanceGraph({
      seconds_since_pedaling_start: [0, 60],
      summaries: [
        { slug: 'distance', value: 5, display_unit: 'km' },
        { slug: 'elevation', value: 250, display_unit: 'ft' },
      ],
      metrics: [
        {
          slug: 'pace',
          average_value: 8.0, // 8:00 /mi
          max_value: 6.5, // fastest pace (6:30 /mi = higher m/s!)
          display_unit: 'min/mi',
          values: [8.0, 6.5],
          alternatives: [
            {
              slug: 'speed',
              average_value: 7.5,
              max_value: 9.23,
              display_unit: 'mph',
              values: [7.5, 9.23],
            },
          ],
        },
        {
          slug: 'incline',
          average_value: 2.0,
          max_value: 6.0,
          display_unit: '%',
          values: [1, 3],
        },
      ],
    });

    expect(parsed.distanceM).toBeCloseTo(5000, 1);
    expect(parsed.elevationGainM).toBeCloseTo(76.2, 1);
    expect(parsed.avgSpeedMps).not.toBeNull();
    expect(parsed.maxSpeedMps).not.toBeNull();
    expect(parsed.maxSpeedMps!).toBeGreaterThan(parsed.avgSpeedMps!);
    expect(parsed.avgInclinePct).toBe(2.0);
    expect(parsed.maxInclinePct).toBe(6.0);
  });

  it('rejects unknown units rather than guessing (positive allowlist)', () => {
    expect(normalizePelotonUnitValue(10, 'furlongs', 'distance')).toBeNull();
    expect(normalizePelotonUnitValue(10, 'knots', 'speed')).toBeNull();
    expect(normalizePelotonUnitValue(10, 'cubits', 'elevation')).toBeNull();
    expect(normalizePelotonUnitValue(Number.NaN, 'mi', 'distance')).toBeNull();
    expect(normalizePelotonUnitValue(-5, 'mi', 'distance')).toBeNull();
    expect(normalizePelotonUnitValue(1, 'km', 'distance')).toBe(1000);
    expect(normalizePelotonUnitValue(36, 'kph', 'speed')).toBeCloseTo(10, 5);
  });

  it('satisfies monotonic positive-allowlist invariants under fast-check', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.01, max: 1000, noNaN: true, noDefaultInfinity: true }),
        (val) => {
          const mi = normalizePelotonUnitValue(val, 'mi', 'distance');
          const km = normalizePelotonUnitValue(val, 'km', 'distance');
          expect(mi).not.toBeNull();
          expect(km).not.toBeNull();
          expect(mi!).toBeGreaterThan(km!);
          expect(normalizePelotonUnitValue(val, 'unknown_unit', 'distance')).toBeNull();
        },
      ),
    );
  });
});
