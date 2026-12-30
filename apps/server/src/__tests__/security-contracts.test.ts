import { afterEach, describe, expect, it } from 'vitest';
import type { AppSettings } from '@wb2/core/types';
import { createApp } from '../app.js';
import { createDb, type Wb2DbHandle } from '../db/client.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_ORIGIN = 'http://127.0.0.1:5173';

const EXPECTED_MUTATING_ROUTES = [
  'PUT /api/settings',
  'POST /auth/google/disconnect',
  'POST /auth/fitbod/disconnect',
  'POST /api/sync',
  'POST /api/sync/fitbod',
  'POST /api/sync/google-health',
  'PUT /api/dedup/overrides',
  'DELETE /api/dedup/overrides/:id',
  'POST /api/conversations',
  'DELETE /api/conversations',
  'POST /api/conversations/:id/messages',
  'DELETE /api/conversations/:id',
  'PUT /api/llm/settings',
  'DELETE /api/llm/settings/api-key/:provider',
  'POST /api/llm/test',
  'POST /api/ask/stream',
  'POST /auth/google-drive/disconnect',
  'POST /api/export/xlsx',
  'POST /api/export/google-sheets',
  'PUT /api/backups/settings',
  'POST /api/backups/run',
  'DELETE /api/backups/snapshots/:filename',
  'POST /auth/peloton/connect',
  'POST /auth/peloton/disconnect',
  'POST /api/sync/peloton',
];

const handles: Wb2DbHandle[] = [];

function createTestApp() {
  const handle = createDb(':memory:');
  handles.push(handle);
  const app = createApp({ dbHandle: handle });
  return { app, handle };
}

function getUniqueMutatingRoutes(app: ReturnType<typeof createApp>) {
  const seen = new Set<string>();
  const routes: Array<{ method: string; path: string; samplePath: string }> = [];
  for (const route of app.routes) {
    const method = route.method.toUpperCase();
    if (!MUTATING_METHODS.has(method)) {
      continue;
    }
    const key = `${method} ${route.path}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    routes.push({
      method,
      path: route.path,
      samplePath: route.path.replace(/:[^/]+/g, 'test-id'),
    });
  }
  return routes;
}

afterEach(() => {
  while (handles.length > 0) {
    handles.pop()!.close();
  }
});

describe('HTTP mutating-route security contracts (CSRF 403 & strict JSON 415)', () => {
  it('registers all expected mutating routes in app.routes', () => {
    const { app } = createTestApp();
    const routes = getUniqueMutatingRoutes(app);
    const keys = routes.map((r) => `${r.method} ${r.path}`);
    expect(routes.length).toBeGreaterThanOrEqual(12);
    for (const expected of EXPECTED_MUTATING_ROUTES) {
      expect(keys).toContain(expected);
    }
  });

  it('blocks Sec-Fetch-Site: cross-site and cross-origin Origin headers with 403 on every mutating route', async () => {
    const { app } = createTestApp();
    const routes = getUniqueMutatingRoutes(app);
    const failures: string[] = [];

    for (const route of routes) {
      const crossSiteRes = await app.request(route.samplePath, {
        method: route.method,
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      });
      if (crossSiteRes.status !== 403) {
        failures.push(`cross-site ${route.method} ${route.path} -> ${crossSiteRes.status}`);
      }

      const crossOriginRes = await app.request(route.samplePath, {
        method: route.method,
        headers: { Origin: 'https://evil.example' },
      });
      if (crossOriginRes.status !== 403) {
        failures.push(`cross-origin ${route.method} ${route.path} -> ${crossOriginRes.status}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('rejects Content-Type: text/plain with 415 on every mutating route', async () => {
    const { app } = createTestApp();
    const routes = getUniqueMutatingRoutes(app);
    const failures: string[] = [];

    for (const route of routes) {
      const res = await app.request(route.samplePath, {
        method: route.method,
        headers: {
          Origin: ALLOWED_ORIGIN,
          'Content-Type': 'text/plain',
        },
        body: '{}',
      });
      if (res.status !== 415) {
        failures.push(`${route.method} ${route.path} -> ${res.status} (expected 415)`);
      }
    }

    expect(failures).toEqual([]);
  });

  it('enforces strict application/json media-type validation on PUT /api/settings and rejects missing Content-Type with a non-empty body', async () => {
    const { app } = createTestApp();

    const plainTextRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ unitSystem: 'metric' }),
    });
    expect(plainTextRes.status).toBe(415);

    const spoofedRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'text/plain; x=application/json',
      },
      body: JSON.stringify({ unitSystem: 'metric' }),
    });
    expect(spoofedRes.status).toBe(415);

    const missingCtBytes = new TextEncoder().encode(JSON.stringify({ unitSystem: 'metric' }));
    const missingCtReq = new Request(`http://127.0.0.1:8765/api/settings`, {
      method: 'PUT',
      headers: {
        Origin: ALLOWED_ORIGIN,
      },
      body: missingCtBytes,
    });
    expect(missingCtReq.headers.get('content-type')).toBeNull();
    const missingCtBodyRes = await app.request(missingCtReq);
    expect(missingCtBodyRes.status).toBe(415);

    // Ensure none of the rejected requests mutated persisted settings
    const afterReject = (await (await app.request('/api/settings')).json()) as AppSettings;
    expect(afterReject.unitSystem).toBe('imperial');

    // Valid media type with charset parameter succeeds
    const validRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ unitSystem: 'metric' }),
    });
    expect(validRes.status).toBe(200);
    const updated = (await validRes.json()) as AppSettings;
    expect(updated.unitSystem).toBe('metric');

    // Empty body with application/json returns 400 (required JSON object)
    const emptyJsonRes = await app.request('/api/settings', {
      method: 'PUT',
      headers: {
        Origin: ALLOWED_ORIGIN,
        'Content-Type': 'application/json',
      },
      body: '',
    });
    expect(emptyJsonRes.status).toBe(400);
  });

  it('allows legitimate bodyless mutating requests without a Content-Type header', async () => {
    const { app } = createTestApp();

    const fitbodDisconnect = await app.request('/auth/fitbod/disconnect', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(fitbodDisconnect.status).toBe(200);

    const googleDisconnect = await app.request('/auth/google/disconnect', {
      method: 'POST',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(googleDisconnect.status).toBe(200);

    const clearConversations = await app.request('/api/conversations', {
      method: 'DELETE',
      headers: { Origin: ALLOWED_ORIGIN },
    });
    expect(clearConversations.status).toBe(200);

    const emptyBytesReq = new Request('http://127.0.0.1:8765/api/conversations', {
      method: 'DELETE',
      headers: { Origin: ALLOWED_ORIGIN },
      body: new Uint8Array(0),
    });
    expect(emptyBytesReq.headers.get('content-type')).toBeNull();
    const emptyBytesRes = await app.request(emptyBytesReq);
    expect(emptyBytesRes.status).toBe(200);
  });
});
