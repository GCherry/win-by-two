import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

function makeDriveStatus(
  state: GoogleDriveExportStatus['state'],
  overrides?: Partial<GoogleDriveExportStatus>,
): GoogleDriveExportStatus {
  return {
    source: 'google-drive',
    label: 'Google Drive',
    state,
    oauthConfigured: true,
    refreshTokenExpiresAt: null,
    expiringSoon: false,
    detail: state === 'connected' ? 'Connected (drive.file scope)' : 'Not connected yet',
    ...overrides,
  };
}

function renderShell() {
  const queryClient = createTestQueryClient();
  return {
    queryClient,
    ...render(
      <AppProviders queryClient={queryClient}>
        <AppShell />
      </AppProviders>,
    ),
  };
}

beforeEach(() => {
  window.history.replaceState({}, '', '/');
  URL.createObjectURL = vi.fn(() => 'blob:mock-xlsx');
  URL.revokeObjectURL = vi.fn();
  HTMLAnchorElement.prototype.click = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ExportModal, GoogleDriveConnectionCard, and OAuth return reopen', () => {
  it('opens Export modal from Top Bar, supports presets/custom date validation, downloads .xlsx offline, and re-focuses primary control on reopen', async () => {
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
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Full Workbook (6 tabs)' }));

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

    // Close and reopen: primary preset control regains focus
    fireEvent.click(screen.getByRole('button', { name: 'Close export modal' }));
    expect(dialog).not.toHaveAttribute('open');
    fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
    expect(dialog).toHaveAttribute('open');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Full Workbook (6 tabs)' }));
  });

  it('auto-reopens Export modal on ?export=open&oauth=google-drive&status=connected, shows single top-layer banner, handles Sheets errors, and disconnects cleanly', async () => {
    window.history.replaceState({}, '', '/?nav=settings&export=open&oauth=google-drive&status=connected');

    let healthCalls = 0;
    let disconnectCalls = 0;
    let driveState: GoogleDriveExportStatus['state'] = 'connected';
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
        return new Response(JSON.stringify(makeDriveStatus(driveState)), { status: 200 });
      }
      if (url === '/auth/google-drive/disconnect' && init?.method === 'POST') {
        disconnectCalls += 1;
        driveState = 'disconnected';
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

    // URL params stripped, single feedback banner inside Export modal top layer, no /api/health poll loop
    expect(window.location.search).toBe('');
    const modal = screen.getByTestId('export-modal');
    expect(modal).toHaveAttribute('open');
    expect(screen.getAllByTestId('oauth-feedback-banner')).toHaveLength(1);
    const banner = within(modal).getByTestId('oauth-feedback-banner');
    expect(banner).toHaveTextContent('Google Drive:');
    expect(banner).toHaveTextContent('Connected — ready to export to Google Sheets.');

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

    // token_expired DOES show Reconnect Google Drive link when OAuth is configured
    exportMode = 'reconnect';
    fireEvent.click(screen.getByRole('button', { name: 'Export to Google Sheets' }));
    await waitFor(() => {
      const errBox = screen.getByTestId('google-sheets-error');
      expect(errBox).toHaveTextContent('Reconnect Google Drive');
      expect(errBox.querySelector('a')?.getAttribute('href')).toContain(
        '/auth/google-drive/start?returnTo=',
      );
    });

    // Close modal and verify Settings Export Integrations card disconnects cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Close export modal' }));
    const settingsCard = screen.getByTestId('export-card-google-drive');
    expect(settingsCard).toHaveTextContent('Connected');
    fireEvent.click(within(settingsCard).getByRole('button', { name: 'Disconnect Google Drive' }));
    await waitFor(() => {
      expect(disconnectCalls).toBe(1);
      expect(settingsCard).toHaveTextContent('Disconnected');
    });
    expect(healthCalls).toBeLessThanOrEqual(2);
  });

  it('guards Reconnect on !oauthConfigured, renders needs-reconnect & expiringSoon states, and surfaces oauth error banners inside ExportModal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));

    // 1. needs-reconnect + expiringSoon + !oauthConfigured
    window.history.replaceState({}, '', '/?nav=settings&export=open&oauth=google-drive&status=error&reason=access_denied');
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/settings') {
        return new Response(JSON.stringify(DEFAULT_SETTINGS), { status: 200 });
      }
      if (url === '/api/health') {
        return new Response(JSON.stringify(HEALTH_RESPONSE), { status: 200 });
      }
      if (url === '/api/export/google-drive/status') {
        return new Response(
          JSON.stringify(
            makeDriveStatus('needs-reconnect', {
              oauthConfigured: false,
              expiringSoon: true,
              refreshTokenExpiresAt: '2026-12-20T20:00:00.000Z',
              detail: 'Google Drive token expired — reconnect required',
            }),
          ),
          { status: 200 },
        );
      }
      if (url === '/api/export/google-sheets') {
        return new Response(
          JSON.stringify({
            error: 'Google Drive connection expired.',
            code: 'token_expired',
            requiresReconnect: true,
          }),
          { status: 401 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderShell();
    const modal = screen.getByTestId('export-modal');
    expect(modal).toHaveAttribute('open');
    const errBanner = within(modal).getByTestId('oauth-feedback-banner');
    expect(errBanner).toHaveTextContent('Google Drive:');
    expect(errBanner).toHaveTextContent(/cancelled/i);
    expect(screen.getAllByTestId('oauth-feedback-banner')).toHaveLength(1);

    await waitFor(() => {
      expect(screen.getByTestId('export-card-google-drive')).toHaveTextContent('Reconnect Needed');
    });
    const settingsCard = screen.getByTestId('export-card-google-drive');
    expect(settingsCard).toHaveTextContent(/Expires in ≤ 24h/);
    const reconnectEl = within(settingsCard).getByText('Reconnect').closest('a')!;
    expect(reconnectEl).toHaveAttribute('aria-disabled', 'true');
    expect(reconnectEl).not.toHaveAttribute('href');
    expect(reconnectEl).toHaveAttribute('tabindex', '-1');

    // Dismiss top-layer banner
    fireEvent.click(within(modal).getByRole('button', { name: 'Dismiss connection notice' }));
    expect(screen.queryByTestId('oauth-feedback-banner')).not.toBeInTheDocument();

    // 2. Neutral oauth=google error banner renders inside reopened ExportModal without polling/invalidation
    cleanup();
    window.history.replaceState({}, '', '/?export=open&oauth=google&status=error&reason=invalid_state');
    const healthCountBefore = fetchMock.mock.calls.filter(([u]) => String(u) === '/api/health').length;
    renderShell();
    const modal2 = screen.getByTestId('export-modal');
    const googleBanner = within(modal2).getByTestId('oauth-feedback-banner');
    expect(googleBanner).toHaveTextContent('Google:');
    expect(googleBanner).toHaveTextContent(/session expired or invalid/i);
    expect(screen.getAllByTestId('oauth-feedback-banner')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    const healthCountAfter = fetchMock.mock.calls.filter(([u]) => String(u) === '/api/health').length;
    expect(healthCountAfter - healthCountBefore).toBeLessThanOrEqual(1);

    // 3. ExportModal sheets-error omits Reconnect Google Drive when oauthConfigured is false
    cleanup();
    window.history.replaceState({}, '', '/');
    let stateToggle: GoogleDriveExportStatus['state'] = 'connected';
    const unconfiguredSheetsFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/settings') {
        return new Response(JSON.stringify(DEFAULT_SETTINGS), { status: 200 });
      }
      if (url === '/api/health') {
        return new Response(JSON.stringify(HEALTH_RESPONSE), { status: 200 });
      }
      if (url === '/api/export/google-drive/status') {
        return new Response(
          JSON.stringify(makeDriveStatus(stateToggle, { oauthConfigured: false })),
          { status: 200 },
        );
      }
      if (url === '/api/export/google-sheets') {
        return new Response(
          JSON.stringify({
            error: 'Google Drive connection expired.',
            code: 'token_expired',
            requiresReconnect: true,
          }),
          { status: 401 },
        );
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 503 });
    });
    vi.stubGlobal('fetch', unconfiguredSheetsFetch);
    renderShell();
    fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Export to Google Sheets' })).toBeEnabled();
    });
    stateToggle = 'needs-reconnect';
    fireEvent.click(screen.getByRole('button', { name: 'Export to Google Sheets' }));
    await waitFor(() => {
      const errBox = screen.getByTestId('google-sheets-error');
      expect(errBox).toHaveTextContent('Google Drive connection expired.');
      expect(errBox.querySelector('a')).toBeNull();
    });
  });

  it('ignores late export mutation resolutions when ExportModal closes mid-flight and guards Safari light-dismiss', async () => {
    let resolveXlsx!: (res: Response) => void;
    const xlsxPromise = new Promise<Response>((resolve) => {
      resolveXlsx = resolve;
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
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
        return xlsxPromise;
      }
      return new Response(JSON.stringify({ error: 'Not mocked' }), { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // Temporarily remove closedBy from prototype to exercise the Safari fallback path
    const proto = HTMLDialogElement.prototype as { closedBy?: unknown };
    const hadClosedBy = Object.prototype.hasOwnProperty.call(proto, 'closedBy');
    const prevDescriptor = Object.getOwnPropertyDescriptor(proto, 'closedBy');
    if (hadClosedBy) {
      delete proto.closedBy;
    }

    try {
      const { queryClient } = renderShell();
      fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
      const dialog = screen.getByTestId('export-modal') as HTMLDialogElement;
      vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
        left: 100,
        right: 500,
        top: 100,
        bottom: 500,
        width: 400,
        height: 400,
        x: 100,
        y: 100,
        toJSON: () => ({}),
      });

      // Clicking a child <input type="date"> outside dialog rect must NOT dismiss
      fireEvent.click(screen.getByRole('button', { name: 'Custom Dates' }));
      const startInput = screen.getByLabelText('Start Date');
      fireEvent.pointerDown(startInput, { clientX: 600, clientY: 600 });
      fireEvent.pointerUp(startInput, { clientX: 600, clientY: 600 });
      expect(dialog).toHaveAttribute('open');

      // Start export and close mid-flight via Safari backdrop pointerdown + pointerup on dialog itself
      fireEvent.click(screen.getByRole('button', { name: 'Active Range' }));
      fireEvent.click(screen.getByRole('button', { name: 'Download .xlsx' }));
      fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 });
      fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });
      expect(dialog).not.toHaveAttribute('open');

      // Resolve in-flight export after close and wait for the entire fetch -> arrayBuffer -> mutation pipeline to settle
      let arrayBufferResolved = false;
      const lateResponse = new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="wb2-late.xlsx"',
        },
      });
      const origArrayBuffer = lateResponse.arrayBuffer.bind(lateResponse);
      lateResponse.arrayBuffer = async () => {
        const buf = await origArrayBuffer();
        arrayBufferResolved = true;
        return buf;
      };
      resolveXlsx(lateResponse);
      await waitFor(() => {
        expect(arrayBufferResolved).toBe(true);
        expect(queryClient.isMutating()).toBe(0);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(URL.createObjectURL).not.toHaveBeenCalled();

      // Reopen and confirm no stale success banner appears
      fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
      expect(dialog).toHaveAttribute('open');
      expect(screen.queryByText(/wb2-late\.xlsx/)).not.toBeInTheDocument();

      // Programmatic dialog.close() between pointerdown and pointerup must reset pressedOutside
      fireEvent.pointerDown(dialog, { clientX: 20, clientY: 20 });
      act(() => {
        dialog.close();
      });
      expect(dialog).not.toHaveAttribute('open');
      fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });
      fireEvent.click(screen.getByRole('button', { name: /^Export$/ }));
      expect(dialog).toHaveAttribute('open');
      fireEvent.pointerUp(dialog, { clientX: 20, clientY: 20 });
      expect(dialog).toHaveAttribute('open');
    } finally {
      if (hadClosedBy && prevDescriptor) {
        Object.defineProperty(proto, 'closedBy', prevDescriptor);
      }
    }
  });
});
