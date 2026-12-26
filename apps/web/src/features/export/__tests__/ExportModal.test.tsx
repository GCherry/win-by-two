import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleDriveExportStatus, HealthResponse } from '@wb2/core/types';
import { AppShell } from '../../../app/AppShell.js';
import { AppProviders, createTestQueryClient } from '../../../app/providers.js';

const DEFAULT_SETTINGS = {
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
  updatedAt: '2026-12-20T12:00:00.000Z',
};

const HEALTH_RESPONSE: HealthResponse = {
  status: 'ok',
  service: 'wb2-server',
  version: '0.1.0',
  timestamp: '2026-12-20T12:30:00.000Z',
  sources: [
    {
      source: 'fitbod',
      label: 'Fitbod MCP',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
      oauthConfigured: true,
    },
    {
      source: 'google-health',
      label: 'Google Health',
      state: 'disconnected',
      lastSyncedAt: null,
      detail: 'Not connected yet',
      oauthConfigured: true,
    },
  ],
};

function makeDriveStatus(state: GoogleDriveExportStatus['state']): GoogleDriveExportStatus {
  return {
    source: 'google-drive',
    label: 'Google Drive',
    state,
    oauthConfigured: true,
    refreshTokenExpiresAt: null,
    expiringSoon: false,
    detail: state === 'connected' ? 'Connected (drive.file scope)' : 'Not connected yet',
  };
}

function renderShell() {
  const queryClient = createTestQueryClient();
  return render(
    <AppProviders queryClient={queryClient}>
      <AppShell />
    </AppProviders>,
  );
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  URL.createObjectURL = vi.fn(() => 'blob:mock-xlsx');
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ExportModal, GoogleDriveConnectionCard, and OAuth return reopen', () => {
  it('opens Export modal from Top Bar, supports presets/custom date validation, and downloads .xlsx offline', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/settings') {
        return new Response(JSON.stringify(DEFAULT_SETTINGS), { status: 200 });
      }
      if (url === '/api/health') {
        return new Response(JSON.stringify(HEALTH_RESPONSE), { status: 200 });
      }
      if (url === '/api/export/google-drive/status') {
        return new Response(JSON.stringify(makeDriveStatus('disconnected')), { status: 200 });
      }
      if (url === '/api/export/xlsx') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { preset: string; tabs: string[] };
        expect(body.preset).toBe('shareable');
        expect(body.tabs).toEqual(['summary', 'daily-rollup', 'prs']);
        return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
          status: 200,
          headers: {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition': 'attachment; filename="wb2-shareable-report-7d-2026-12-20.xlsx"',
          },
        });
      }
      return new Response(JSON.stringify({ error: 'Not mocked in test' }), { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderShell();

    fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
    const dialog = screen.getByTestId('export-modal');
    expect(dialog).toHaveAttribute('open');

    // Google Sheets button stays disabled while Google Drive is disconnected; Download .xlsx stays enabled
    expect(screen.getByRole('button', { name: 'Export to Google Sheets' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Shareable Report (3 tabs)' }));

    // Custom date validation blocks inverted range
    fireEvent.click(screen.getByRole('button', { name: 'Custom Dates' }));
    fireEvent.change(screen.getByLabelText('Start Date'), { target: { value: '2026-12-25' } });
    fireEvent.change(screen.getByLabelText('End Date'), { target: { value: '2026-12-20' } });
    expect(screen.getByText('Start Date must be on or before End Date.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download .xlsx' })).toBeDisabled();

    // Switch back to Active Range and download offline .xlsx
    fireEvent.click(screen.getByRole('button', { name: 'Active Range' }));
    fireEvent.click(screen.getByRole('button', { name: 'Download .xlsx' }));

    await waitFor(() => {
      expect(screen.getByText('Downloaded wb2-shareable-report-7d-2026-12-20.xlsx')).toBeInTheDocument();
    });
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('auto-reopens Export modal on ?export=open&oauth=google-drive&status=connected and handles Sheets export & errors', async () => {
    window.history.replaceState({}, '', '/?nav=settings&export=open&oauth=google-drive&status=connected');

    let healthCalls = 0;
    let exportMode: 'ok' | 'disabled' | 'reconnect' = 'ok';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/settings') {
        return new Response(JSON.stringify(DEFAULT_SETTINGS), { status: 200 });
      }
      if (url === '/api/health') {
        healthCalls += 1;
        return new Response(JSON.stringify(HEALTH_RESPONSE), { status: 200 });
      }
      if (url === '/api/export/google-drive/status') {
        return new Response(JSON.stringify(makeDriveStatus('connected')), { status: 200 });
      }
      if (url === '/auth/google-drive/disconnect' && init?.method === 'POST') {
        return new Response(JSON.stringify(makeDriveStatus('disconnected')), { status: 200 });
      }
      if (url === '/api/export/google-sheets') {
        if (exportMode === 'ok') {
          return new Response(
            JSON.stringify({
              fileId: 'sheet-99',
              fileName: 'WB2 Full Workbook (7D) — 2026-12-20',
              webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-99/edit',
              exportedAt: '2026-12-20T12:30:00.000Z',
              tabs: ['summary', 'daily-rollup', 'workouts', 'workout-sets', 'activities', 'prs'],
              rangeLabel: '7D',
            }),
            { status: 200 },
          );
        }
        if (exportMode === 'disabled') {
          return new Response(
            JSON.stringify({
              error: 'Google Drive API is not enabled in your Google Cloud project.',
              code: 'drive_api_disabled',
              requiresReconnect: false,
            }),
            { status: 403 },
          );
        }
        return new Response(
          JSON.stringify({
            error: 'Google Drive connection expired.',
            code: 'token_expired',
            requiresReconnect: true,
          }),
          { status: 401 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not mocked in test' }), { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderShell();

    // URL params stripped, modal reopened over Settings, feedback banner rendered, no /api/health poll loop
    expect(window.location.search).toBe('');
    expect(screen.getByTestId('export-modal')).toHaveAttribute('open');
    expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent('Google Drive:');
    expect(screen.getByTestId('oauth-feedback-banner')).toHaveTextContent(
      'Connected — ready to export to Google Sheets.',
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Export to Google Sheets' })).toBeEnabled();
    });

    // Successful Sheets export renders external link
    fireEvent.click(screen.getByRole('button', { name: 'Export to Google Sheets' }));
    await waitFor(() => {
      const link = screen.getByRole('link', { name: 'Open in Google Sheets' });
      expect(link).toHaveAttribute('href', 'https://docs.google.com/spreadsheets/d/sheet-99/edit');
    });

    // drive_api_disabled does NOT show reconnect link
    exportMode = 'disabled';
    fireEvent.click(screen.getByRole('button', { name: 'Export to Google Sheets' }));
    await waitFor(() => {
      const errBox = screen.getByTestId('google-sheets-error');
      expect(errBox).toHaveTextContent('Google Drive API is not enabled');
      expect(errBox.querySelector('a')).toBeNull();
    });

    // token_expired DOES show Reconnect Google Drive link
    exportMode = 'reconnect';
    fireEvent.click(screen.getByRole('button', { name: 'Export to Google Sheets' }));
    await waitFor(() => {
      const errBox = screen.getByTestId('google-sheets-error');
      expect(errBox).toHaveTextContent('Reconnect Google Drive');
      expect(errBox.querySelector('a')?.getAttribute('href')).toContain(
        '/auth/google-drive/start?returnTo=',
      );
    });

    // Close modal and verify Settings Export Integrations card renders & disconnects cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Close export modal' }));
    expect(screen.getByTestId('export-card-google-drive')).toBeInTheDocument();
    expect(healthCalls).toBeLessThanOrEqual(2);
  });
});
