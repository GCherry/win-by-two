import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Wb2Database } from '../db/client.js';
import type { ServerFetch } from '../google/oauth.js';
import { FITBOD_PROTOCOL_VERSION, type FitbodOAuthConfig } from './config.js';
import {
  classifyFitbodError,
  FitbodSyncError,
  MAX_RETRY_AFTER_MS,
  parseRetryAfterMs,
} from './errors.js';
import { getValidFitbodAccessToken } from './oauth.js';

export const FITBOD_DETAIL_CONCURRENCY = 2;
export const FITBOD_MAX_RETRIES = 2;

export interface FitbodMcpClient {
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export interface FitbodMcpClientDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= items.length) {
        return;
      }
      results[currentIndex] = await worker(items[currentIndex]!, currentIndex);
    }
  }

  const workerCount = Math.min(safeLimit, items.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(runWorker());
  }
  await Promise.all(workers);
  return results;
}

export async function withFitbodRetries<T>(
  fn: () => Promise<T>,
  options?: {
    maxRetries?: number;
    sleep?: (ms: number) => Promise<void>;
    baseDelayMs?: number;
    rateLimitBaseDelayMs?: number;
    consumeRetryAfterMs?: () => number | undefined;
  },
): Promise<T> {
  const maxRetries = options?.maxRetries ?? FITBOD_MAX_RETRIES;
  const sleep = options?.sleep ?? defaultSleep;
  const baseDelayMs = options?.baseDelayMs ?? 250;
  const rateLimitBaseDelayMs = options?.rateLimitBaseDelayMs ?? 1000;

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      const classified = classifyFitbodError(err);
      const headerRetryAfterMs = options?.consumeRetryAfterMs?.();
      if (!classified.retryable || attempt >= maxRetries) {
        throw classified;
      }
      let delayMs: number;
      if (classified.code === 'rate_limited') {
        const floorDelay =
          attempt === 0 ? rateLimitBaseDelayMs : rateLimitBaseDelayMs * 3 ** attempt;
        const retryAfterMs = classified.retryAfterMs ?? headerRetryAfterMs ?? 0;
        delayMs = Math.min(Math.max(floorDelay, retryAfterMs), MAX_RETRY_AFTER_MS);
      } else {
        delayMs = baseDelayMs * 2 ** attempt;
      }
      attempt += 1;
      await sleep(delayMs);
    }
  }
}

export async function createFitbodMcpClient(
  db: Wb2Database,
  config: FitbodOAuthConfig,
  deps?: FitbodMcpClientDeps,
): Promise<FitbodMcpClient> {
  const baseFetch = deps?.fetchFn ?? fetch;
  const sleep = deps?.sleep ?? defaultSleep;
  const maxRetries = deps?.maxRetries ?? FITBOD_MAX_RETRIES;

  let currentAccessToken = await getValidFitbodAccessToken(db, config, {
    fetchFn: baseFetch,
    now: deps?.now,
  });
  let lastRetryAfterMs: number | undefined;
  const consumeRetryAfterMs = (): number | undefined => {
    const val = lastRetryAfterMs;
    lastRetryAfterMs = undefined;
    return val;
  };

  const authedFetch: typeof fetch = async (input, init) => {
    const buildHeaders = (token: string): Headers => {
      const headers = new Headers(init?.headers);
      headers.set('Authorization', `Bearer ${token}`);
      headers.set('MCP-Protocol-Version', FITBOD_PROTOCOL_VERSION);
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json, text/event-stream');
      }
      headers.delete('Origin');
      return headers;
    };

    const doFetch = async (token: string): Promise<Response> =>
      baseFetch(input, {
        ...init,
        headers: buildHeaders(token),
      });

    const usedToken = currentAccessToken;
    let response = await doFetch(usedToken);
    if (response.status === 401) {
      currentAccessToken = await getValidFitbodAccessToken(db, config, {
        fetchFn: baseFetch,
        now: deps?.now,
        forceRefresh: true,
        staleAccessToken: usedToken,
      });
      response = await doFetch(currentAccessToken);
    }
    if (response.status === 429) {
      const nowMs = deps?.now ? deps.now().getTime() : Date.now();
      lastRetryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), nowMs);
    }
    return response;
  };

  const transport = new StreamableHTTPClientTransport(new URL(config.mcpUrl), {
    fetch: authedFetch,
  });

  const client = new Client(
    {
      name: 'win-by-two',
      version: '0.1.0',
    },
    {
      capabilities: {},
    },
  );

  try {
    await withFitbodRetries(
      async () => {
        await client.connect(transport);
      },
      { maxRetries, sleep, consumeRetryAfterMs },
    );
  } catch (err) {
    await transport.close().catch(() => undefined);
    throw classifyFitbodError(err);
  }

  return {
    async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
      return withFitbodRetries(
        async () => {
          currentAccessToken = await getValidFitbodAccessToken(db, config, {
            fetchFn: baseFetch,
            now: deps?.now,
          });
          const result = await client.callTool({
            name,
            arguments: args,
          });
          if (result && typeof result === 'object' && 'isError' in result && result.isError) {
            const text = JSON.stringify(result);
            throw new FitbodSyncError({
              code: 'upstream_error',
              userMessage: `Fitbod MCP tool "${name}" returned an error`,
              message: `Fitbod MCP tool "${name}" error: ${text}`,
              retryable: false,
              requiresReconnect: false,
            });
          }
          return result;
        },
        { maxRetries, sleep, consumeRetryAfterMs },
      );
    },
    async close(): Promise<void> {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    },
  };
}
