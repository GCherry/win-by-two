import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell } from '../app/AppShell.js';
import { AppProviders, createTestQueryClient } from '../app/providers.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderShell() {
  let settingsState = {
    unitSystem: 'imperial',
    themePalette: 'mint-gold-black',
    themeMode: 'dark',
    timeRange: '7D',
    targets: {
      workoutsPerWeek: 4,
      dailySteps: 10000,
      weeklyAzm: 150,
      sleepSec: 28800,
      weightKg: null,
      bodyFatPct: null,
      dailyCaloriesKcal: null,
    },
    updatedAt: '2026-12-15T11:25:00.000Z',
  };

  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input === '/api/settings') {
        if (init?.method === 'PUT' && init.body) {
          const patch = JSON.parse(String(init.body)) as Partial<typeof settingsState>;
          settingsState = {
            ...settingsState,
            ...patch,
            targets: { ...settingsState.targets, ...(patch.targets ?? {}) },
            updatedAt: new Date().toISOString(),
          };
        }
        return new Response(JSON.stringify(settingsState), { status: 200 });
      }

      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'wb2-server',
          version: '0.1.0',
          timestamp: '2026-12-15T11:25:00.000Z',
          sources: [
            {
              source: 'fitbod',
              label: 'Fitbod MCP',
              state: 'disconnected',
              lastSyncedAt: null,
              detail: 'Not connected yet',
            },
            {
              source: 'google-health',
              label: 'Google Health',
              state: 'disconnected',
              lastSyncedAt: null,
              detail: 'Not connected yet',
            },
          ],
        }),
        { status: 200 },
      );
    }),
  );

  const queryClient = createTestQueryClient();
  return render(
    <AppProviders queryClient={queryClient}>
      <AppShell />
    </AppProviders>,
  );
}

describe('AppShell', () => {
  it('defaults to Mint Gold Black (Dark), 7D time range, and US Imperial units', () => {
    renderShell();

    expect(document.documentElement.getAttribute('data-palette')).toBe('mint-gold-black');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: '7D' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'US Imperial' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByText('220.5 lb')).toBeInTheDocument();
  });

  it('switches palettes, Dark/Light mode, time-range pills, and units live without reload', async () => {
    renderShell();

    fireEvent.click(screen.getByRole('button', { name: 'Gold · Black · White' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-palette')).toBe('gold-black-white');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Light mode' }));
    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    });

    fireEvent.click(screen.getByRole('button', { name: '30D' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '30D' })).toHaveAttribute('aria-pressed', 'true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Metric' }));
    await waitFor(() => {
      expect(screen.getByText('100.0 kg')).toBeInTheDocument();
    });
  });

  it('navigates across all 5 Icon Rail destinations', () => {
    renderShell();

    fireEvent.click(screen.getByRole('button', { name: 'Workouts & Biometrics' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Workouts & Biometrics' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Ask WB2' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Ask WB2' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument();
  });
});
