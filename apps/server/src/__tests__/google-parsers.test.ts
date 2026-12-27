import { describe, expect, it } from 'vitest';
import {
  extractActivitySessionMetrics,
  extractGooglePersonalRange,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
} from '../google/parsers.js';

describe('Google Health parsers boundary validation (#73 & G3)', () => {
  it('validates civil calendar dates and rejects out-of-range or non-integer values', () => {
    expect(
      parseDailyRollUpPoint('steps', {
        startTime: { date: { year: 2026, month: 13, day: 1 } },
        steps: { countSum: 5000 },
      }),
    ).toBeNull();
    expect(
      parseDailyRollUpPoint('steps', {
        startTime: { date: { year: 2026, month: 2, day: 30 } },
        steps: { countSum: 5000 },
      }),
    ).toBeNull();
    expect(
      parseDailyRollUpPoint('steps', {
        startTime: { date: { year: 2026, month: 1.5, day: 10 } },
        steps: { countSum: 5000 },
      }),
    ).toBeNull();
    expect(
      parseDailyBiometricPoint('daily-resting-heart-rate', {
        date: { year: -1, month: 1, day: 1 },
        beatsPerMinute: 60,
      }),
    ).toBeNull();
    expect(
      parseDailyRollUpPoint('steps', {
        date: '2026-99-99',
        steps: { countSum: 5000 },
      }),
    ).toBeNull();

    expect(
      parseDailyRollUpPoint('steps', {
        startTime: { date: { year: 2024, month: 2, day: 29 } },
        steps: { countSum: 9000 },
      })?.date,
    ).toBe('2024-02-29');
    expect(
      parseDailyRollUpPoint('steps', {
        date: '2026-12-15',
        steps: { countSum: 10000 },
      })?.date,
    ).toBe('2026-12-15');
  });

  it('clamps computed and explicit sleep efficiency to [0, 100]', () => {
    const overlapping = parseSleepDataPoint({
      name: 'sleep-overlap',
      sleep: {
        interval: {
          startTime: '2026-12-24T23:00:00Z',
          endTime: '2026-12-25T07:00:00Z',
        },
        duration: '28800s',
        stagesSummary: {
          deepDuration: '14400s',
          lightDuration: '14400s',
          remDuration: '7200s',
        },
      },
    });
    expect(overlapping?.efficiency).toBe(100);

    const negativeStages = parseSleepDataPoint({
      name: 'sleep-negative-stage',
      sleep: {
        interval: {
          startTime: '2026-12-24T23:00:00Z',
          endTime: '2026-12-25T07:00:00Z',
        },
        duration: '28800s',
        stagesSummary: {
          deepSec: -500,
        },
      },
    });
    expect(negativeStages?.efficiency).toBe(0);

    const outOfRangeExplicit = parseSleepDataPoint({
      name: 'sleep-explicit-high',
      sleep: {
        interval: {
          startTime: '2026-12-24T23:00:00Z',
          endTime: '2026-12-25T07:00:00Z',
        },
        efficiency: 142,
      },
    });
    expect(outOfRangeExplicit?.efficiency).toBe(100);
  });

  it('rejects unparseable ISO timestamps instead of producing durationSec: NaN', () => {
    expect(
      parseSleepDataPoint({
        name: 'sleep-bad-ts',
        sleep: {
          interval: {
            startTime: 'not-a-timestamp',
            endTime: '2026-12-25T07:00:00Z',
          },
        },
      }),
    ).toBeNull();

    expect(
      parseExerciseDataPoint({
        name: 'ex-bad-ts',
        exercise: {
          interval: {
            startTime: '2026-12-25T08:00:00Z',
            endTime: 'invalid-end',
          },
        },
      }),
    ).toBeNull();
  });

  it('extracts Google personal baseline ranges and activity session metrics from google/parsers.ts (#79 F8)', () => {
    expect(
      extractGooglePersonalRange(
        JSON.stringify({
          'daily-heart-rate-variability': {
            dailyHeartRateVariability: {
              personalRange: { lowerBound: 48.24, upperBound: 68.76 },
            },
          },
        }),
        'daily-heart-rate-variability',
      ),
    ).toEqual({ min: 48.2, max: 68.8 });

    expect(
      extractGooglePersonalRange(
        JSON.stringify({ personalRange: { lowerBound: 70, upperBound: 50 } }),
        'daily-resting-heart-rate',
      ),
    ).toBeNull();

    expect(extractGooglePersonalRange('{not-json', 'daily-resting-heart-rate')).toBeNull();

    expect(
      extractActivitySessionMetrics(
        JSON.stringify({
          exercise: {
            exerciseType: 'RUNNING',
            metricsSummary: {
              averageHeartRateBeatsPerMinute: 152,
              maxHeartRateBeatsPerMinute: '178',
              activeZoneMinutes: 34,
              steps: 4200,
              elevationGainMillimeters: 123456,
            },
          },
        }),
      ),
    ).toEqual({
      exerciseType: 'RUNNING',
      avgHeartRateBpm: 152,
      maxHeartRateBpm: 178,
      activeZoneMinutes: 34,
      steps: 4200,
      elevationGainM: 123.46,
    });

    expect(extractActivitySessionMetrics('invalid')).toEqual({
      exerciseType: null,
      avgHeartRateBpm: null,
      maxHeartRateBpm: null,
      activeZoneMinutes: null,
      steps: null,
      elevationGainM: null,
    });
  });
});
