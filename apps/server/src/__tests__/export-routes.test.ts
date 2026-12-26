import ExcelJS from 'exceljs';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GoogleDriveExportStatus, GoogleSheetsExportResponse, HealthResponse } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';
import { getOAuthToken, upsertOAuthToken } from '../db/oauth.js';
import { syncState } from '../db/schema.js';
import { GOOGLE_DRIVE_SCOPES } from '../google/config.js';

const NOW_ISO = '2026-12-25T18:00:00.000Z';
const NOW = new Date(NOW_ISO);
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';
const GOOGLE_CONFIG = {
  clientId: 'test-client-id',
  clientSecret: 'test-client-secret',
  redirectUri: 'http://127.0.0.1:8765/auth/google/callback',
  webAppUrl: 'http://127.0.0.1:5173',
  authUri: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenUri: 'https://oauth2.googleapis.com/token',
  revokeUri: 'https://oauth2.googleapis.com/revoke',
  driveUploadUri: 'https://www.googleapis.com/upload/drive/v3/files',
};

const handles: Wb2DbHandle[] = [];

function createTestServer(fetchFn?: typeof fetch) {
  const handle = createDb(':memory:');
  handles.push(handle);
  const onAutoSyncScheduled = vi.fn();
  const app = createApp({
    dbHandle: handle,
    googleOAuthConfig: GOOGLE_CONFIG,
    fetchFn,
    now: () => NOW,
    onAutoSyncScheduled,
  });
  return { app, handle, onAutoSyncScheduled };
}

function seedConnectedDriveToken(handle: Wb2DbHandle, accessToken = 'drive-access-1'): void {
  upsertOAuthToken(handle.db, {
    source: 'google-drive',
    accessToken,
    refreshToken: 'drive-refresh-1',
    scope: GOOGLE_DRIVE_SCOPES.join(' '),
    expiresAt: '2026-12-25T19:00:00.000Z',
    refreshTokenExpiresAt: '2027-01-01T18:00:00.000Z',
  });
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('isolated google-drive OAuth and export HTTP routes', () => {
  it('runs /auth/google-drive/start -> /auth/google/callback without touching sync_state or /api/health', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === GOOGLE_CONFIG.tokenUri) {
        return new Response(
          JSON.stringify({
            access_token: 'drive-access-token',
            refresh_token: 'drive-refresh-token',
            expires_in: 3600,
            refresh_token_expires_in: 604800,
            scope: GOOGLE_DRIVE_SCOPES.join(' '),
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('unexpected', { status: 500 });
    });

    const { app, handle, onAutoSyncScheduled } = createTestServer(fetchMock as typeof fetch);

    // Seed a google-health token to prove google-drive never touches it
    upsertOAuthToken(handle.db, {
      source: 'google-health',
      accessToken: 'health-access-keep',
      refreshToken: 'health-refresh-keep',
      expiresAt: '2026-12-25T19:00:00.000Z',
      refreshTokenExpiresAt: '2027-01-01T18:00:00.000Z',
    });

    const startRes = await app.request(
      '/auth/google-drive/start?returnTo=%2F%3Fnav%3Dsettings%26export%3Dopen',
    );
    expect(startRes.status).toBe(302);
    const authUrl = new URL(startRes.headers.get('location')!);
    expect(authUrl.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(authUrl.searchParams.get('include_granted_scopes')).toBeNull();
    expect(authUrl.searchParams.get('redirect_uri')).toBe(GOOGLE_CONFIG.redirectUri);
    const state = authUrl.searchParams.get('state')!;

    // Callback arrives on shared /auth/google/callback and dispatches strictly on pending.tokenSource
    const callbackRes = await app.request(`/auth/google/callback?code=auth-code-1&state=${encodeURIComponent(state)}`);
    expect(callbackRes.status).toBe(302);
    const redirectLocation = callbackRes.headers.get('location')!;
    expect(redirectLocation).toContain('oauth=google-drive');
    expect(redirectLocation).toContain('status=connected');
    expect(redirectLocation).toContain('nav=settings');
    expect(redirectLocation).toContain('export=open');

    // syncGoogleHealth must NOT be scheduled and sync_state must NOT contain google-drive
    expect(onAutoSyncScheduled).not.toHaveBeenCalled();
    expect(
      handle.db.select().from(syncState).where(eq(syncState.source, 'google-drive')).get(),
    ).toBeUndefined();
    expect(getOAuthToken(handle.db, 'google-drive')?.accessToken).toBe('drive-access-token');
    expect(getOAuthToken(handle.db, 'google-health')?.accessToken).toBe('health-access-keep');

    // /api/health strictly excludes google-drive
    const healthRes = await app.request('/api/health');
    const health = (await healthRes.json()) as HealthResponse;
    expect(health.sources.map((s) => s.source)).toEqual(['fitbod', 'google-health']);

    // Disconnect revokes/deletes only google-drive
    const disconnectRes = await app.request('/auth/google-drive/disconnect', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(disconnectRes.status).toBe(200);
    const statusAfter = (await disconnectRes.json()) as GoogleDriveExportStatus;
    expect(statusAfter.state).toBe('disconnected');
    expect(getOAuthToken(handle.db, 'google-drive')).toBeNull();
    expect(getOAuthToken(handle.db, 'google-health')?.accessToken).toBe('health-access-keep');
  });

  it('exports valid XLSX offline with security headers and rejects malformed bodies with 400', async () => {
    const { app } = createTestServer();

    const badRes = await app.request('/api/export/xlsx', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ tabs: [] }),
    });
    expect(badRes.status).toBe(400);

    const okRes = await app.request('/api/export/xlsx', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'shareable', range: '7D' }),
    });
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get('content-type')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(okRes.headers.get('content-disposition')).toMatch(/^attachment; filename="wb2-shareable-report-7d-2026-12-25\.xlsx"$/);
    expect(okRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(okRes.headers.get('cache-control')).toBe('no-store');

    const bytes = Buffer.from(await okRes.arrayBuffer());
    const loaded = new ExcelJS.Workbook();
    await loaded.xlsx.load(bytes as unknown as ExcelJS.Buffer);
    expect(loaded.worksheets.map((ws) => ws.name)).toEqual([
      'Summary Report',
      'Daily Rollup',
      'PRs',
    ]);
  });

  it('uploads multipart XLSX to Google Drive, validates webViewLink, and classifies 401/403/429 without leaking tokens', async () => {
    let capturedAuth = '';
    let capturedContentType = '';
    let capturedBodyText = '';
    let nextUploadResponse = new Response(
      JSON.stringify({
        id: 'sheet-123',
        name: 'WB2 Full Workbook (7D) — 2026-12-25',
        webViewLink: 'javascript:alert(1)',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      capturedAuth = headers.get('authorization') ?? '';
      capturedContentType = headers.get('content-type') ?? '';
      capturedBodyText = Buffer.isBuffer(init?.body) ? init.body.toString('utf8') : String(init?.body ?? '');
      return nextUploadResponse.clone();
    });

    const { app, handle } = createTestServer(fetchMock as typeof fetch);
    seedConnectedDriveToken(handle, 'secret-bearer-token');

    const okRes = await app.request('/api/export/google-sheets', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'full', range: '7D' }),
    });
    expect(okRes.status).toBe(200);
    expect(capturedAuth).toBe('Bearer secret-bearer-token');
    expect(capturedContentType).toContain('multipart/related; boundary=');
    expect(capturedBodyText).toContain('application/vnd.google-apps.spreadsheet');
    const body = (await okRes.json()) as GoogleSheetsExportResponse;
    expect(body.fileId).toBe('sheet-123');
    // Malicious javascript: link falls back to canonical https Google Sheets URL
    expect(body.webViewLink).toBe('https://docs.google.com/spreadsheets/d/sheet-123/edit');

    // 403 accessNotConfigured -> drive_api_disabled (requiresReconnect: false)
    nextUploadResponse = new Response(
      JSON.stringify({ error: { message: 'Google Drive API has not been used (accessNotConfigured)' } }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    );
    const disabledRes = await app.request('/api/export/google-sheets', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'full', range: '7D' }),
    });
    expect(disabledRes.status).toBe(403);
    const disabledJson = (await disabledRes.json()) as { code: string; requiresReconnect: boolean; error: string };
    expect(disabledJson.code).toBe('drive_api_disabled');
    expect(disabledJson.requiresReconnect).toBe(false);
    expect(disabledJson.error).not.toContain('secret-bearer-token');

    // 403 insufficientPermissions -> auth_revoked (requiresReconnect: true)
    nextUploadResponse = new Response(
      JSON.stringify({ error: { message: 'insufficientPermissions' } }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    );
    const revokedRes = await app.request('/api/export/google-sheets', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'full', range: '7D' }),
    });
    expect(revokedRes.status).toBe(403);
    const revokedJson = (await revokedRes.json()) as { code: string; requiresReconnect: boolean };
    expect(revokedJson.code).toBe('auth_revoked');
    expect(revokedJson.requiresReconnect).toBe(true);

    // 401 -> token_expired (requiresReconnect: true)
    nextUploadResponse = new Response('unauthorized', { status: 401 });
    const expRes = await app.request('/api/export/google-sheets', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'full', range: '7D' }),
    });
    expect(expRes.status).toBe(401);
    const expJson = (await expRes.json()) as { code: string; requiresReconnect: boolean };
    expect(expJson.code).toBe('token_expired');
    expect(expJson.requiresReconnect).toBe(true);

    // 429 -> rate_limited (no automatic retries on non-idempotent POST!)
    const callsBefore429 = fetchMock.mock.calls.length;
    nextUploadResponse = new Response('rate limit', { status: 429 });
    const rateRes = await app.request('/api/export/google-sheets', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ preset: 'full', range: '7D' }),
    });
    expect(rateRes.status).toBe(429);
    expect(fetchMock.mock.calls.length).toBe(callsBefore429 + 1);
  });
});
