import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { PelotonConnectionStatus, PelotonSyncRunResult } from '@wb2/core/types';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestQueryClient } from '../../../app/providers.js';
import { PelotonConnectionCard } from '../PelotonConnectionCard.js';

const FIXED_ISO = '2026-12-20T12:00:00.000Z';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function baseStatus(overrides?: Partial<PelotonConnectionStatus>): PelotonConnectionStatus {
  return {
    source: 'peloton',
    label: 'Peloton',
    state: 'disconnected',
    lastSyncedAt: null,
    lastAttemptAt: null,
    expiresAt: null,
    hasRefreshToken: false,
    expiringSoon: false,
    cachedWorkoutsCount: 0,
    errorCode: null,
    detail: 'Not connected yet',
    ...overrides,
  };
}

describe('PelotonConnectionCard', () => {
  it('clears the password field synchronously on submit while Auth0 request is pending', async () => {
    let resolveConnect!: (res: Response) => void;
    const connectBodies: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/peloton/status') {
        return new Response(JSON.stringify(baseStatus()), { status: 200 });
      }
      if (input === '/auth/peloton/connect' && init?.method === 'POST') {
        connectBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return await new Promise<Response>((resolve) => {
          resolveConnect = resolve;
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PelotonConnectionCard />
      </QueryClientProvider>,
    );

    const emailInput = await screen.findByPlaceholderText('you@example.com');
    const passwordInput = screen.getByPlaceholderText('Sent once, never saved') as HTMLInputElement;

    fireEvent.change(emailInput, { target: { value: 'rider@example.com' } });
    fireEvent.change(passwordInput, { target: { value: 'OneTimePassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Peloton' }));

    // Password input clears synchronously BEFORE the fetch resolves
    expect(passwordInput.value).toBe('');
    await waitFor(() => {
      expect(connectBodies).toHaveLength(1);
    });
    expect(connectBodies[0]).toEqual({
      mode: 'password',
      username: 'rider@example.com',
      password: 'OneTimePassword123!',
    });

    resolveConnect(
      new Response(
        JSON.stringify({
          status: baseStatus({
            state: 'connected',
            hasRefreshToken: true,
            lastSyncedAt: FIXED_ISO,
            cachedWorkoutsCount: 12,
          }),
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByText('Connected')).toBeTruthy();
      expect(screen.getByText('12 cached workout(s)')).toBeTruthy();
    });
  });

  it('offers one-click switch to Paste Token tab on mfa_required and supports token connect', async () => {
    const connectBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/peloton/status') {
        return new Response(JSON.stringify(baseStatus()), { status: 200 });
      }
      if (input === '/auth/peloton/connect' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        connectBodies.push(body);
        if (body.mode === 'password') {
          return new Response(
            JSON.stringify({
              error: 'Peloton requested MFA verification. Switch to the Paste Token tab.',
              code: 'mfa_required',
            }),
            { status: 403 },
          );
        }
        return new Response(
          JSON.stringify({
            status: baseStatus({ state: 'connected', hasRefreshToken: false, expiringSoon: true }),
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PelotonConnectionCard />
      </QueryClientProvider>,
    );

    fireEvent.change(await screen.findByPlaceholderText('you@example.com'), {
      target: { value: 'mfa@example.com' },
    });
    fireEvent.change(screen.getByPlaceholderText('Sent once, never saved'), {
      target: { value: 'pw' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Peloton' }));

    const switchBtn = await screen.findByRole('button', { name: 'Switch to Paste Token' });
    fireEvent.click(switchBtn);

    fireEvent.click(screen.getByLabelText('Bearer access token'));
    fireEvent.change(screen.getByPlaceholderText('Paste Bearer access_token (expires periodically)'), {
      target: { value: 'eyJ.fake.token' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Peloton' }));

    await waitFor(() => {
      expect(screen.getByText(/Bearer token only/)).toBeTruthy();
    });
    expect(connectBodies[1]).toEqual({
      mode: 'token',
      token: 'eyJ.fake.token',
      tokenKind: 'access_token',
    });
  });

  it('triggers Sync Now, Full Backfill, and Disconnect when connected', async () => {
    const called: string[] = [];
    let status = baseStatus({
      state: 'connected',
      hasRefreshToken: true,
      lastSyncedAt: FIXED_ISO,
      cachedWorkoutsCount: 4,
    });
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/peloton/status') {
        return new Response(JSON.stringify(status), { status: 200 });
      }
      if (input === '/api/sync/peloton' && init?.method === 'POST') {
        const body = init.body ? (JSON.parse(String(init.body)) as { mode?: string }) : {};
        called.push(`sync:${body.mode ?? 'default'}`);
        const res: PelotonSyncRunResult = {
          source: 'peloton',
          mode: body.mode === 'full' ? 'full' : 'incremental',
          status,
          counts: { workoutsFetched: 1, workoutsSkippedCached: 3, workoutsTotalCompleteSeen: 4 },
        };
        return new Response(JSON.stringify(res), { status: 200 });
      }
      if (input === '/auth/peloton/disconnect' && init?.method === 'POST') {
        called.push('disconnect');
        status = baseStatus({ cachedWorkoutsCount: 4 });
        return new Response(JSON.stringify(status), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createTestQueryClient();
    render(
      <QueryClientProvider client={client}>
        <PelotonConnectionCard />
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Sync Now' }));
    await waitFor(() => expect(called).toContain('sync:default'));

    fireEvent.click(screen.getByRole('button', { name: 'Full Backfill' }));
    await waitFor(() => expect(called).toContain('sync:full'));

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => {
      expect(called).toContain('disconnect');
      expect(screen.getByText('Disconnected')).toBeTruthy();
      expect(screen.getByText('4 cached workout(s)')).toBeTruthy();
    });
  });
});
