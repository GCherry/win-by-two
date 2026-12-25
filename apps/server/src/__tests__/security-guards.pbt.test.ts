import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isAllowedLoopbackOrigin } from '../app.js';
import { SettingsValidationError, validateUpdateAppSettingsInput } from '../db/settings.js';
import { parseRetryAfterMs } from '../fitbod/errors.js';
import { assertSafeOAuthEndpoint, sanitizeReturnPath } from '../shared/oauth-common.js';

const DEFAULT_TEST_NOW_MS = 1_798_200_000_000;

function getServerPbtParams(defaultRuns: number): { seed: number; numRuns: number } {
  const seedEnv = process.env.FC_SEED;
  const runsEnv = process.env.FC_NUM_RUNS;
  const seed = seedEnv && Number.isInteger(Number(seedEnv)) ? Number(seedEnv) : 20261225;
  const numRuns =
    runsEnv && Number.isInteger(Number(runsEnv)) && Number(runsEnv) > 0
      ? Number(runsEnv)
      : defaultRuns;
  return { seed, numRuns };
}

describe('Security guards & validators properties (Cluster 5)', () => {
  it('sanitizeReturnPath always returns a same-origin relative path without // prefix or backslashes', () => {
    const candidateArb = fc.oneof(
      fc.string({ maxLength: 100 }),
      fc.constantFrom(
        null,
        undefined,
        '',
        '   ',
        '//evil.com/path',
        ' ///evil.com',
        '/\\evil.com',
        'https://evil.com',
        'javascript:alert(1)',
        '/dashboard?tab=1',
      ),
    );

    fc.assert(
      fc.property(candidateArb, (candidate) => {
        const result = sanitizeReturnPath(candidate);
        expect(result.startsWith('/')).toBe(true);
        expect(result.startsWith('//')).toBe(false);
        expect(result.includes('\\')).toBe(false);
      }),
      getServerPbtParams(100),
    );
  });

  it('assertSafeOAuthEndpoint enforces HTTPS, rejects credentials/bad schemes/remote HTTP, and gates IPv4/localhost loopback (G1: excludes [::1])', () => {
    const pathArb = fc
      .string({ maxLength: 24 })
      .map((s) => '/' + s.replace(/[^a-zA-Z0-9/_-]/g, ''));
    const portArb = fc.integer({ min: 1024, max: 65535 });
    const remoteHostArb = fc.constantFrom('example.com', 'auth.fitbod.me', 'evil.local', '169.254.169.254');

    // Valid HTTPS URLs without credentials pass
    fc.assert(
      fc.property(remoteHostArb, pathArb, (host, pathname) => {
        const url = `https://${host}${pathname}`;
        expect(() => assertSafeOAuthEndpoint(url, 'token', false)).not.toThrow();
        expect(() => assertSafeOAuthEndpoint(url, 'token', true)).not.toThrow();
      }),
      getServerPbtParams(100),
    );

    // IPv4 / localhost HTTP URLs pass strictly when allowInsecureLocalEndpoints=true
    fc.assert(
      fc.property(
        fc.constantFrom('127.0.0.1', 'localhost'),
        portArb,
        pathArb,
        (host, port, pathname) => {
          const url = `http://${host}:${port}${pathname}`;
          expect(() => assertSafeOAuthEndpoint(url, 'token', false)).toThrow(Error);
          expect(() => assertSafeOAuthEndpoint(url, 'token')).toThrow(Error);
          expect(() => assertSafeOAuthEndpoint(url, 'token', true)).not.toThrow();
        },
      ),
      getServerPbtParams(100),
    );

    // Remote HTTP URLs, embedded credentials, and non-HTTP(S) schemes always throw
    fc.assert(
      fc.property(
        fc.oneof(
          fc.tuple(remoteHostArb, pathArb).map(([h, p]) => `http://${h}${p}`),
          fc.tuple(remoteHostArb, pathArb).map(([h, p]) => `https://user:pass@${h}${p}`),
          fc.tuple(fc.constantFrom('javascript:', 'file:', 'ftp:', 'data:'), pathArb).map(
            ([scheme, p]) => `${scheme}//example.com${p}`,
          ),
          fc.string({ maxLength: 40 }).filter((s) => !s.startsWith('https://')),
        ),
        (badUrl) => {
          if (
            badUrl.startsWith('http://127.0.0.1') ||
            badUrl.startsWith('http://localhost') ||
            badUrl.includes('[::1]')
          ) {
            return;
          }
          expect(() => assertSafeOAuthEndpoint(badUrl, 'token', false)).toThrow(Error);
          if (!/^http:\/\/(?:127\.0\.0\.1|localhost)(?::|\/|$)/i.test(badUrl)) {
            expect(() => assertSafeOAuthEndpoint(badUrl, 'token', true)).toThrow(Error);
          }
        },
      ),
      getServerPbtParams(100),
    );
  });

  it('isAllowedLoopbackOrigin strictly allows configured origins or loopback HTTP on ports 5173/8765', () => {
    const allowedSet = new Set(['http://127.0.0.1:9123']);

    expect(isAllowedLoopbackOrigin('http://127.0.0.1:5173', allowedSet)).toBe(true);
    expect(isAllowedLoopbackOrigin('http://127.0.0.1:8765', allowedSet)).toBe(true);
    expect(isAllowedLoopbackOrigin('http://localhost:5173', allowedSet)).toBe(true);
    expect(isAllowedLoopbackOrigin('http://localhost:8765', allowedSet)).toBe(true);
    expect(isAllowedLoopbackOrigin('http://127.0.0.1:9123', allowedSet)).toBe(true);

    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 60 }),
          fc.constantFrom(
            'https://localhost:5173',
            'https://127.0.0.1:8765',
            'http://localhost:3000',
            'http://localhost.evil.com:5173',
            'http://127.0.0.1.evil.com:8765',
            'http://evil.com:5173',
          ),
        ),
        (origin) => {
          const allowed = isAllowedLoopbackOrigin(origin, allowedSet);
          if (allowed && !allowedSet.has(origin)) {
            const parsed = new URL(origin);
            expect(parsed.protocol).toBe('http:');
            expect(parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost').toBe(true);
            expect(parsed.port === '5173' || parsed.port === '8765').toBe(true);
          }
        },
      ),
      getServerPbtParams(100),
    );
  });

  it('parseRetryAfterMs never throws and always returns undefined or finite ms in [0, maxMs]', () => {
    const headerArb = fc.oneof(
      fc.string({ maxLength: 40 }),
      fc.double({ min: -10, max: 100_000, noNaN: true, noDefaultInfinity: true }).map(String),
      fc.constantFrom(
        null,
        undefined,
        '',
        '0',
        '12.5',
        '999999',
        'Fri, 25 Dec 2026 12:00:30 GMT',
        'Fri, 25 Dec 2026 11:00:00 GMT',
        'not-a-date',
      ),
    );

    fc.assert(
      fc.property(headerArb, fc.integer({ min: 1, max: 120_000 }), (header, maxMs) => {
        const result = parseRetryAfterMs(header, DEFAULT_TEST_NOW_MS, maxMs);
        if (result !== undefined) {
          expect(Number.isFinite(result)).toBe(true);
          expect(result).toBeGreaterThanOrEqual(0);
          expect(result).toBeLessThanOrEqual(maxMs);
        }
      }),
      getServerPbtParams(100),
    );
  });

  it('validateUpdateAppSettingsInput accepts valid shapes or throws SettingsValidationError only', () => {
    const validUnits = new Set(['imperial', 'metric']);
    const validRanges = new Set(['7D', '30D', '90D', 'YTD', 'All']);

    fc.assert(
      fc.property(fc.oneof(fc.anything(), fc.jsonValue()), (raw) => {
        try {
          const parsed = validateUpdateAppSettingsInput(raw);
          if (parsed.unitSystem !== undefined) {
            expect(validUnits.has(parsed.unitSystem)).toBe(true);
          }
          if (parsed.timeRange !== undefined) {
            expect(validRanges.has(parsed.timeRange)).toBe(true);
          }
          if (parsed.targets?.weightKg !== undefined && parsed.targets.weightKg !== null) {
            expect(parsed.targets.weightKg).toBeGreaterThanOrEqual(20);
            expect(parsed.targets.weightKg).toBeLessThanOrEqual(350);
          }
        } catch (err) {
          expect(err).toBeInstanceOf(SettingsValidationError);
        }
      }),
      getServerPbtParams(100),
    );
  });
});
