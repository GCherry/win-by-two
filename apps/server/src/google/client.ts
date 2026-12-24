import { defaultSleep } from '../shared/sleep.js';
import { DEFAULT_GOOGLE_HEALTH_API_BASE } from './config.js';
import { classifyGoogleError, classifyGoogleHttpError, GoogleSyncError } from './errors.js';

export type DailyRollUpDataType = 'steps' | 'active-zone-minutes' | 'total-calories';

export type ReconcileDataType =
  | 'sleep'
  | 'exercise'
  | 'weight'
  | 'body-fat'
  | 'daily-resting-heart-rate'
  | 'daily-heart-rate-variability';

export interface CivilDate {
  year: number;
  month: number;
  day: number;
}

export interface GoogleHealthClientOptions {
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export interface DailyRollUpRequest {
  dataType: DailyRollUpDataType;
  startDate: CivilDate;
  endDate: CivilDate;
  maxPages?: number;
}

export interface ReconcileRequest {
  dataType: ReconcileDataType;
  syncToken?: string | null;
  filter?: string;
  pageSize?: number;
  maxPages?: number;
}

export interface ReconcileResponse {
  dataPoints: Record<string, unknown>[];
  nextSyncToken: string | null;
}

const ALL_SOURCES_FAMILY = 'users/me/dataSourceFamilies/all-sources';
const MAX_SESSION_PAGE_SIZE = 25;
const DEFAULT_DATA_PAGE_SIZE = 1000;

export function toCivilDate(date: Date): CivilDate {
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
}

export function formatCivilDate(date: CivilDate): string {
  const y = String(date.year).padStart(4, '0');
  const m = String(date.month).padStart(2, '0');
  const d = String(date.day).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export class GoogleHealthClient {
  private readonly apiBaseUrl: string;
  private readonly fetchFn: typeof fetch;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly maxRetries: number;

  constructor(options?: GoogleHealthClientOptions) {
    this.apiBaseUrl = (options?.apiBaseUrl ?? DEFAULT_GOOGLE_HEALTH_API_BASE).replace(/\/+$/, '');
    this.fetchFn = options?.fetchFn ?? fetch;
    this.sleepFn = options?.sleep ?? defaultSleep;
    this.maxRetries = options?.maxRetries ?? 2;
  }

  private async requestJson<T>(
    url: string,
    accessToken: string,
    init?: { method?: 'GET' | 'POST'; body?: unknown },
  ): Promise<T> {
    let attempt = 0;

    while (true) {
      let response: Response;
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${accessToken}`,
          Accept: 'application/json',
        };
        let serializedBody: string | undefined;
        if (init?.body !== undefined) {
          headers['Content-Type'] = 'application/json';
          serializedBody = JSON.stringify(init.body);
        }

        response = await this.fetchFn(url, {
          method: init?.method ?? 'GET',
          headers,
          body: serializedBody,
        });
      } catch (err) {
        const classified = classifyGoogleError(err);
        if (classified.retryable && attempt < this.maxRetries) {
          await this.sleepFn(250 * 2 ** attempt);
          attempt += 1;
          continue;
        }
        throw classified;
      }

      if (response.ok) {
        return (await response.json()) as T;
      }

      const bodyText = await response.text().catch(() => '');
      const classified = classifyGoogleHttpError(response.status, bodyText);
      if (classified.retryable && attempt < this.maxRetries) {
        await this.sleepFn(250 * 2 ** attempt);
        attempt += 1;
        continue;
      }
      throw classified;
    }
  }

  async fetchDailyRollUp(
    accessToken: string,
    request: DailyRollUpRequest,
  ): Promise<Record<string, unknown>[]> {
    const url = `${this.apiBaseUrl}/users/me/dataTypes/${request.dataType}/dataPoints:dailyRollUp`;
    const maxPages =
      request.maxPages !== undefined && Number.isFinite(request.maxPages)
        ? Math.max(1, Math.floor(request.maxPages))
        : undefined;
    const allPoints: Record<string, unknown>[] = [];
    let pageToken: string | undefined;
    let pagesFetched = 0;

    do {
      const payload = await this.requestJson<{
        rollupDataPoints?: Record<string, unknown>[];
        dataPoints?: Record<string, unknown>[];
        nextPageToken?: string;
      }>(url, accessToken, {
        method: 'POST',
        body: {
          range: {
            start: { date: request.startDate },
            end: { date: request.endDate },
          },
          windowSizeDays: 1,
          dataSourceFamily: ALL_SOURCES_FAMILY,
          ...(pageToken ? { pageToken } : {}),
        },
      });

      pagesFetched += 1;
      const pagePoints = payload.rollupDataPoints ?? payload.dataPoints ?? [];
      allPoints.push(...pagePoints);
      pageToken = payload.nextPageToken || undefined;
    } while (pageToken && (maxPages === undefined || pagesFetched < maxPages));

    return allPoints;
  }

  async fetchReconcile(
    accessToken: string,
    request: ReconcileRequest,
  ): Promise<ReconcileResponse> {
    const isSessionType = request.dataType === 'sleep' || request.dataType === 'exercise';
    const requestedPageSize = request.pageSize ?? (isSessionType ? MAX_SESSION_PAGE_SIZE : DEFAULT_DATA_PAGE_SIZE);
    const clampedPageSize = isSessionType
      ? Math.min(requestedPageSize, MAX_SESSION_PAGE_SIZE)
      : requestedPageSize;
    const maxPages =
      request.maxPages !== undefined && Number.isFinite(request.maxPages)
        ? Math.max(1, Math.floor(request.maxPages))
        : undefined;

    const allPoints: Record<string, unknown>[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;
    let pagesFetched = 0;

    do {
      const url = new URL(
        `${this.apiBaseUrl}/users/me/dataTypes/${request.dataType}/dataPoints:reconcile`,
      );
      url.searchParams.set('dataSourceFamily', ALL_SOURCES_FAMILY);
      url.searchParams.set('pageSize', String(clampedPageSize));
      if (request.syncToken) {
        url.searchParams.set('syncToken', request.syncToken);
      } else if (request.filter) {
        url.searchParams.set('filter', request.filter);
      }
      if (pageToken) {
        url.searchParams.set('pageToken', pageToken);
      }

      const payload = await this.requestJson<{
        dataPoints?: Record<string, unknown>[];
        nextPageToken?: string;
        nextSyncToken?: string;
        syncToken?: string;
      }>(url.toString(), accessToken, { method: 'GET' });

      pagesFetched += 1;
      if (Array.isArray(payload.dataPoints)) {
        allPoints.push(...payload.dataPoints);
      }
      if (payload.nextSyncToken || payload.syncToken) {
        nextSyncToken = payload.nextSyncToken ?? payload.syncToken ?? nextSyncToken;
      }
      pageToken = payload.nextPageToken || undefined;
    } while (pageToken && (maxPages === undefined || pagesFetched < maxPages));

    return { dataPoints: allPoints, nextSyncToken };
  }
}

export function isExpiredSyncTokenError(err: unknown): boolean {
  if (!(err instanceof GoogleSyncError)) {
    return false;
  }
  if (err.status === 410) {
    return true;
  }
  if (err.status === 400 && !err.requiresReconnect) {
    const msg = err.message.toLowerCase();
    return msg.includes('sync_token') || msg.includes('synctoken') || msg.includes('expired');
  }
  return false;
}
