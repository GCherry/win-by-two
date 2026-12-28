import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  extractActivitySessionMetrics,
  extractGooglePersonalRange,
  parseDailyBiometricPoint,
  parseDailyRollUpPoint,
  parseExerciseDataPoint,
  parseSleepDataPoint,
} from '../google/parsers.js';

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walkProdTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...walkProdTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results;
}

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

describe('parser ownership & seam isolation (#100)', () => {
  const GOOGLE_FIELD_RE =
    /\b(?:personalRange|baselineRange|metricsSummary|elevationGainMillimeters|distanceMillimeters|weightGrams|dailyHeartRateVariability|dailyRestingHeartRate|averageHeartRateBeatsPerMinute|maxHeartRateBeatsPerMinute)\b/;
  const RAW_JSON_PARSE_RE = /JSON\.parse\([^)]*raw[_]?[Jj]son/i;
  const GOOGLE_EXPORTS = [
    'parseDailyRollUpPoint',
    'parseDailyBiometricPoint',
    'parseBodyMeasurementDataPoint',
    'extractGooglePersonalRange',
    'parseSleepDataPoint',
    'parseExerciseDataPoint',
    'extractActivitySessionMetrics',
  ];

  it('keeps Google upstream payload fields and declarations exclusively inside google/', () => {
    const fieldLeaks: string[] = [];
    const declLeaks: string[] = [];
    const rawJsonParseLeaks: string[] = [];

    for (const file of walkProdTsFiles(SRC_ROOT)) {
      const rel = path.relative(SRC_ROOT, file).replaceAll('\\', '/');
      const content = fs.readFileSync(file, 'utf8');
      const inGoogle = rel.startsWith('google/');
      const inFitbod = rel.startsWith('fitbod/');

      if (!inGoogle && GOOGLE_FIELD_RE.test(content)) {
        fieldLeaks.push(rel);
      }
      if (
        !inGoogle &&
        (/function extractGooglePersonalRange\b/.test(content) ||
          /function extractActivitySessionMetrics\b/.test(content))
      ) {
        declLeaks.push(rel);
      }
      if (!inGoogle && !inFitbod && RAW_JSON_PARSE_RE.test(content)) {
        rawJsonParseLeaks.push(rel);
      }
    }

    expect(fieldLeaks).toEqual([]);
    expect(declLeaks).toEqual([]);
    expect(rawJsonParseLeaks).toEqual([]);
  });

  it('keeps domain/biometric-baseline.ts provider-agnostic and removes unused detail re-export', () => {
    const baselineSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'domain/biometric-baseline.ts'),
      'utf8',
    );
    expect(baselineSrc).not.toMatch(/from\s+['"]\.\.\/google\//);
    expect(baselineSrc).not.toMatch(
      /\b(?:rawJson|rawKey|extractGooglePersonalRange|JSON\.parse)\b|daily-heart-rate-variability|daily-resting-heart-rate/,
    );

    const detailSrc = fs.readFileSync(path.join(SRC_ROOT, 'workouts/detail.ts'), 'utf8');
    expect(detailSrc).toMatch(
      /import\s*\{[^}]*\bextractActivitySessionMetrics\b[^}]*\}\s*from\s*'\.\.\/google\/parsers\.js'/,
    );
    expect(detailSrc).not.toMatch(/export\s*\{[^}]*\bextractActivitySessionMetrics\b/);
  });

  it('reuses @wb2/core/domain computeSetVolumeKg in fitbod/ with zero fitbod/ -> domain/ cycle', () => {
    const workoutParsersSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'fitbod/workout-parsers.ts'),
      'utf8',
    );
    expect(workoutParsersSrc).toMatch(
      /import\s*\{[^}]*\bcomputeSetVolumeKg\b[^}]*\}\s*from\s*'@wb2\/core\/domain'/,
    );
    expect(workoutParsersSrc).toContain('computeSetVolumeKg(');
    expect(workoutParsersSrc).not.toMatch(/\bweightKg\s*\*\s*reps\b/);

    const cycleHits: string[] = [];
    for (const file of walkProdTsFiles(path.join(SRC_ROOT, 'fitbod'))) {
      const content = fs.readFileSync(file, 'utf8');
      if (/from\s+['"]\.\.\/domain\//.test(content)) {
        cycleHits.push(path.relative(SRC_ROOT, file).replaceAll('\\', '/'));
      }
    }
    expect(cycleHits).toEqual([]);
  });

  it('splits Google parsers into cohesive modules behind a thin parsers.ts barrel', () => {
    expect(fs.existsSync(path.join(SRC_ROOT, 'google/parser-utils.ts'))).toBe(true);
    expect(fs.existsSync(path.join(SRC_ROOT, 'google/metrics-parsers.ts'))).toBe(true);
    expect(fs.existsSync(path.join(SRC_ROOT, 'google/session-parsers.ts'))).toBe(true);

    const barrelSrc = fs.readFileSync(path.join(SRC_ROOT, 'google/parsers.ts'), 'utf8');
    const nonBlankLines = barrelSrc
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.trim().startsWith('//'));
    expect(nonBlankLines.length).toBeLessThan(60);

    for (const fnName of GOOGLE_EXPORTS) {
      expect(barrelSrc).toContain(fnName);
    }
  });
});
