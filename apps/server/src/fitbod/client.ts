import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Wb2Database } from '../db/client.js';
import type { ServerFetch } from '../shared/oauth-common.js';
import { defaultSleep } from '../shared/sleep.js';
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
export const FITBOD_MAX_LIST_TOOLS_PAGES = 10;

export interface FitbodMcpToolDescriptor {
  name: string;
  description?: string;
}

export interface FitbodMcpClient {
  listTools(): Promise<readonly FitbodMcpToolDescriptor[]>;
  callTool(name: string, args?: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

export interface FitbodMcpClientDeps {
  fetchFn?: ServerFetch;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const safeLimit = Math.max(1, Math.floor(limit));
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let hasError = false;
  let firstError: unknown;

  async function runWorker(): Promise<void> {
    while (!hasError) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      if (currentIndex >= items.length) {
        return;
      }
      try {
        results[currentIndex] = await worker(items[currentIndex]!, currentIndex);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
        }
        return;
      }
    }
  }

  const workerCount = Math.min(safeLimit, items.length);
  const workers: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i += 1) {
    workers.push(runWorker());
  }
  await Promise.allSettled(workers);
  if (hasError) {
    throw firstError;
  }
  return results;
}

export async function withFitbodRetries<T>(
  fn: () => Promise<T>,
  options?: {
    maxRetries?: number;
    sleep?: (ms: number) => Promise<void>;
    baseDelayMs?: number;
    rateLimitBaseDelayMs?: number;
    getRetryAfterMs?: () => number | undefined;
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
      if (!classified.retryable || attempt >= maxRetries) {
        throw classified;
      }
      let delayMs: number;
      if (classified.code === 'rate_limited') {
        const floorDelay = rateLimitBaseDelayMs * 3 ** attempt;
        const headerRetryAfterMs = options?.getRetryAfterMs?.();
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
    sleep,
  });
  // Monotonic shared rate-limit deadline so concurrent workers never clobber each other's Retry-After
  let rateLimitedUntilMs = 0;
  const getRetryAfterMs = (): number | undefined => {
    const nowMs = deps?.now ? deps.now().getTime() : Date.now();
    const remaining = rateLimitedUntilMs - nowMs;
    return remaining > 0 ? Math.min(remaining, MAX_RETRY_AFTER_MS) : undefined;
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
        sleep,
        forceRefresh: true,
        staleAccessToken: usedToken,
      });
      response = await doFetch(currentAccessToken);
    }
    if (response.status === 429) {
      const nowMs = deps?.now ? deps.now().getTime() : Date.now();
      const parsedMs = parseRetryAfterMs(response.headers.get('retry-after'), nowMs);
      if (parsedMs !== undefined) {
        rateLimitedUntilMs = Math.max(rateLimitedUntilMs, nowMs + parsedMs);
      }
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
      { maxRetries, sleep, getRetryAfterMs },
    );
  } catch (err) {
    await transport.close().catch(() => undefined);
    throw classifyFitbodError(err);
  }

  return {
    async listTools(): Promise<readonly FitbodMcpToolDescriptor[]> {
      const tools: FitbodMcpToolDescriptor[] = [];
      let cursor: string | undefined;

      for (let page = 0; page < FITBOD_MAX_LIST_TOOLS_PAGES; page += 1) {
        const result = await withFitbodRetries(
          async () => {
            currentAccessToken = await getValidFitbodAccessToken(db, config, {
              fetchFn: baseFetch,
              now: deps?.now,
              sleep,
            });
            return client.listTools(cursor ? { cursor } : undefined);
          },
          { maxRetries, sleep, getRetryAfterMs },
        );

        const pageTools = result.tools ?? [];
        for (const tool of pageTools) {
          tools.push({
            name: tool.name,
            ...(tool.description !== undefined ? { description: tool.description } : {}),
          });
        }

        if (!result.nextCursor || result.nextCursor === cursor || pageTools.length === 0) {
          break;
        }
        cursor = result.nextCursor;
      }

      return tools;
    },
    async callTool(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
      return withFitbodRetries(
        async () => {
          currentAccessToken = await getValidFitbodAccessToken(db, config, {
            fetchFn: baseFetch,
            now: deps?.now,
            sleep,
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
        { maxRetries, sleep, getRetryAfterMs },
      );
    },
    async close(): Promise<void> {
      await client.close().catch(() => undefined);
      await transport.close().catch(() => undefined);
    },
  };
}
