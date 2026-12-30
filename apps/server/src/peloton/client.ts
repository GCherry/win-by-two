import type { Wb2Database } from '../db/client.js';
import { createOAuthTimeoutSignal, type ServerFetch } from '../shared/oauth-common.js';
import { MAX_RETRY_AFTER_MS, parseRetryAfterMs } from '../shared/retry-after.js';
import { defaultSleep } from '../shared/sleep.js';
import type { PelotonConfig } from './config.js';
import { classifyPelotonError, classifyPelotonHttpError } from './errors.js';
import { getValidPelotonAccessToken } from './oauth.js';

export const PELOTON_REQUEST_TIMEOUT_MS = 25_000;
export const PELOTON_MAX_RETRIES = 2;
export const PELOTON_DETAIL_CONCURRENCY = 2;

export interface PelotonApiClient {
  getAccessToken(): string;
  getMe(): Promise<unknown>;
  listWorkoutsPage(userId: string, page: number, limit?: number): Promise<unknown>;
  getWorkoutDetail(workoutId: string): Promise<unknown>;
  getPerformanceGraph(workoutId: string, everyN?: number): Promise<unknown>;
}

export interface PelotonApiClientDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  requestTimeoutMs?: number;
  signal?: AbortSignal;
}

export async function createPelotonApiClient(
  db: Wb2Database,
  config: PelotonConfig,
  deps?: PelotonApiClientDeps,
): Promise<PelotonApiClient> {
  const fetchFn = deps?.fetchFn ?? fetch;
  const sleep = deps?.sleep ?? defaultSleep;
  const maxRetries = deps?.maxRetries ?? PELOTON_MAX_RETRIES;
  const timeoutMs = deps?.requestTimeoutMs ?? PELOTON_REQUEST_TIMEOUT_MS;
  const getNowMs = () => (deps?.now ? deps.now().getTime() : Date.now());

  let currentAccessToken = await getValidPelotonAccessToken(db, config, {
    fetchFn,
    now: deps?.now,
    sleep,
    signal: deps?.signal,
  });

  // Monotonic shared rate-limit deadline across concurrent workers so Retry-After is never clobbered.
  let rateLimitedUntilMs = 0;

  const getRemainingRetryAfterMs = (): number | undefined => {
    const remaining = rateLimitedUntilMs - getNowMs();
    return remaining > 0 ? Math.min(remaining, MAX_RETRY_AFTER_MS) : undefined;
  };

  async function requestJson(urlPath: string): Promise<unknown> {
    const url = `${config.apiBaseUrl}${urlPath}`;
    let attempt = 0;

    while (true) {
      const { signal, cleanup } = createOAuthTimeoutSignal(timeoutMs, deps?.signal);
      try {
        const doFetch = async (token: string): Promise<Response> =>
          fetchFn(url, {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
              'Peloton-Platform': 'web',
            },
            signal,
          });

        let response: Response;
        const usedToken = currentAccessToken;
        try {
          response = await doFetch(usedToken);
        } catch (err) {
          throw classifyPelotonError(err);
        }

        if (response.status === 401) {
          currentAccessToken = await getValidPelotonAccessToken(db, config, {
            fetchFn,
            now: deps?.now,
            sleep,
            forceRefresh: true,
            staleAccessToken: usedToken,
            signal,
          });
          try {
            response = await doFetch(currentAccessToken);
          } catch (err) {
            throw classifyPelotonError(err);
          }
        }

        if (!response.ok) {
          const bodyText = await response.text().catch(() => '');
          const nowMs = getNowMs();
          let parsedRetryAfter = parseRetryAfterMs(response.headers.get('retry-after'), nowMs);
          if (response.status === 429 || bodyText.toLowerCase().includes('error code: 1015')) {
            if (parsedRetryAfter !== undefined) {
              rateLimitedUntilMs = Math.max(rateLimitedUntilMs, nowMs + parsedRetryAfter);
            } else {
              parsedRetryAfter = getRemainingRetryAfterMs();
            }
          }
          throw classifyPelotonHttpError(response.status, bodyText, {
            phase: 'api',
            retryAfterMs: parsedRetryAfter,
          });
        }

        return await response.json();
      } catch (err) {
        const classified = classifyPelotonError(err);
        if (!classified.retryable || attempt >= maxRetries) {
          throw classified;
        }
        let delayMs: number;
        if (classified.code === 'rate_limited') {
          const floorDelay = 1000 * 3 ** attempt;
          const retryAfter = classified.retryAfterMs ?? getRemainingRetryAfterMs() ?? 0;
          delayMs = Math.min(Math.max(floorDelay, retryAfter), MAX_RETRY_AFTER_MS);
        } else {
          delayMs = 250 * 2 ** attempt;
        }
        attempt += 1;
        await sleep(delayMs);
      } finally {
        cleanup();
      }
    }
  }

  return {
    getAccessToken: () => currentAccessToken,
    getMe: () => requestJson('/api/me'),
    listWorkoutsPage: (userId, page, limit = 50) =>
      requestJson(
        `/api/user/${encodeURIComponent(userId)}/workouts?sort_by=-created&page=${page}&limit=${limit}&joins=ride,ride.instructor`,
      ),
    getWorkoutDetail: (workoutId) =>
      requestJson(`/api/workout/${encodeURIComponent(workoutId)}?joins=ride,ride.instructor`),
    getPerformanceGraph: (workoutId, everyN = 60) =>
      requestJson(`/api/workout/${encodeURIComponent(workoutId)}/performance_graph?every_n=${everyN}`),
  };
}
