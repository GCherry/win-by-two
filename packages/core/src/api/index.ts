import type { HealthResponse } from '../types/index.js';

export interface Wb2AbortSignal {
  readonly aborted: boolean;
}

export interface Wb2FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export interface Wb2FetchInit {
  method?: string;
  headers?: Record<string, string>;
  signal?: Wb2AbortSignal;
}

export type Wb2Fetch = (input: string, init?: Wb2FetchInit) => Promise<Wb2FetchResponse>;

export class Wb2ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string, message?: string) {
    super(message ?? `WB2 API request failed (${status}) for ${path}`);
    this.name = 'Wb2ApiError';
    this.status = status;
    this.path = path;
  }
}

export interface Wb2ClientConfig {
  baseUrl: string;
  fetch?: Wb2Fetch;
}

export interface Wb2Client {
  getHealth(options?: { signal?: Wb2AbortSignal }): Promise<HealthResponse>;
}

export function createWb2Client(config: Wb2ClientConfig): Wb2Client {
  const defaultFetch = (globalThis as unknown as { fetch?: Wb2Fetch }).fetch;
  const candidateFetch = config.fetch ?? defaultFetch;
  if (!candidateFetch) {
    throw new Error('createWb2Client requires a fetch implementation');
  }
  const fetchFn: Wb2Fetch = candidateFetch;
  const baseUrl = config.baseUrl.replace(/\/+$/, '');

  async function requestJson<T>(
    path: string,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<T> {
    const response = await fetchFn(`${baseUrl}${path}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: options?.signal,
    });

    if (!response.ok) {
      throw new Wb2ApiError(response.status, path);
    }

    return (await response.json()) as T;
  }

  return {
    getHealth(options) {
      return requestJson<HealthResponse>('/api/health', options);
    },
  };
}
