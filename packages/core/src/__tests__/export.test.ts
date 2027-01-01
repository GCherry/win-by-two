import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { createWb2Client, Wb2ApiError } from '../api/index.js';
import { parseContentDispositionFilename } from '../api/transport.js';
import {
  buildExportFilename,
  buildExportRangeLabel,
  buildExportWorkbookTitle,
  canonicalizeExportTabs,
  detectExportPreset,
  EXPORT_TAB_IDS,
  FULL_WORKBOOK_TABS,
  getTabsForExportPreset,
  isExportTabId,
  SHAREABLE_REPORT_TABS,
} from '../domain/index.js';
import { convertPersonalRecordNumericValue, metersToDisplayDistance } from '../format/index.js';
import {
  disconnectGoogleDriveMutationOptions,
  exportGoogleSheetsMutationOptions,
  exportXlsxMutationOptions,
  googleDriveExportStatusQueryOptions,
  wb2Keys,
} from '../hooks/index.js';

describe('@wb2/core export domain, format, api, and hooks', () => {
  it('canonicalizes, detects, and builds preset tab sets cleanly', () => {
    expect(EXPORT_TAB_IDS).toEqual([
      'summary',
      'daily-rollup',
      'workouts',
      'workout-sets',
      'activities',
      'prs',
    ]);
    expect(getTabsForExportPreset('full')).toEqual(FULL_WORKBOOK_TABS);
    expect(getTabsForExportPreset('shareable')).toEqual(['summary', 'daily-rollup', 'prs']);
    expect(canonicalizeExportTabs(['prs', 'summary', 'prs', 'daily-rollup'])).toEqual([
      'summary',
      'daily-rollup',
      'prs',
    ]);
    expect(detectExportPreset([...FULL_WORKBOOK_TABS].reverse())).toBe('full');
    expect(detectExportPreset(['prs', 'daily-rollup', 'summary'])).toBe('shareable');
    expect(detectExportPreset(['workouts', 'activities'])).toBe('custom');
    expect(isExportTabId('summary')).toBe(true);
    expect(isExportTabId('conversations')).toBe(false);
  });

  it('builds consistent range labels, workbook titles, and ASCII filenames', () => {
    const presetLabel = buildExportRangeLabel({ dateMode: 'preset', range: '30D' });
    expect(presetLabel).toBe('30D');
    expect(buildExportWorkbookTitle('full', presetLabel, '2026-12-25')).toBe(
      'WB2 Full Workbook (30D) — 2026-12-25',
    );
    expect(buildExportFilename('full', presetLabel, '2026-12-25')).toBe(
      'wb2-full-workbook-30d-2026-12-25.xlsx',
    );

    const customLabel = buildExportRangeLabel({
      dateMode: 'custom',
      range: '7D',
      from: '2026-12-01',
      to: '2026-12-25',
    });
    expect(customLabel).toBe('2026-12-01 to 2026-12-25');
    expect(buildExportWorkbookTitle('shareable', customLabel, '2026-12-25')).toBe(
      'WB2 Shareable Report (2026-12-01 to 2026-12-25) — 2026-12-25',
    );
    expect(buildExportFilename('shareable', customLabel, '2026-12-25')).toBe(
      'wb2-shareable-report-2026-12-01-to-2026-12-25-2026-12-25.xlsx',
    );
    expect(buildExportFilename('full', `${'-'.repeat(500)}7D${'-'.repeat(500)}`, '---')).toBe(
      'wb2-full-workbook-7d-date.xlsx',
    );
    expect(parseContentDispositionFilename('attachment; filename="wb2-test.xlsx"', 'fallback.xlsx')).toBe(
      'wb2-test.xlsx',
    );
    expect(parseContentDispositionFilename('attachment; filename="../bad name?.xlsx"', 'fallback.xlsx')).toBe(
      'bad-name-.xlsx',
    );
    expect(parseContentDispositionFilename('attachment; filename="...hidden.xlsx"', 'fallback.xlsx')).toBe(
      'hidden.xlsx',
    );
    expect(parseContentDispositionFilename('attachment; filename=".xlsx"', 'fallback.xlsx')).toBe(
      'fallback.xlsx',
    );
    expect(parseContentDispositionFilename('attachment; filename="..---"', 'fallback.xlsx')).toBe(
      'fallback.xlsx',
    );
    expect(parseContentDispositionFilename(null, 'fallback.xlsx')).toBe('fallback.xlsx');
  });

  it('converts display distance and numeric PR values by unit system', () => {
    expect(metersToDisplayDistance(5000, 'metric')).toBe(5);
    expect(metersToDisplayDistance(5000, 'imperial')).toBe(3.11);
    expect(convertPersonalRecordNumericValue(100, 'kg', 'metric')).toEqual({
      value: 100,
      unit: 'kg',
    });
    expect(convertPersonalRecordNumericValue(100, 'kg', 'imperial')).toEqual({
      value: 220.5,
      unit: 'lb',
    });
    expect(convertPersonalRecordNumericValue(1609.344, 'm', 'imperial')).toEqual({
      value: 1,
      unit: 'mi',
    });
    expect(convertPersonalRecordNumericValue(125.4, 's', 'metric')).toEqual({
      value: 125.4,
      unit: 'sec',
    });
    expect(convertPersonalRecordNumericValue(12, 'reps', 'imperial')).toEqual({
      value: 12,
      unit: 'reps',
    });
  });

  it('supports binary XLSX export, Drive status, disconnect, and structured API errors via injectable fetch', async () => {
    const sampleBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'http://local/api/export/xlsx') {
        return {
          ok: true,
          status: 200,
          headers: {
            get: (name: string) => {
              if (name.toLowerCase() === 'content-disposition') {
                return 'attachment; filename="wb2-full-workbook-7d-2026-12-25.xlsx"';
              }
              if (name.toLowerCase() === 'content-type') {
                return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
              }
              return null;
            },
          },
          arrayBuffer: async () => sampleBytes.buffer.slice(0),
          json: async () => ({}),
        };
      }
      if (url === 'http://local/api/export/google-drive/status') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            source: 'google-drive',
            label: 'Google Drive',
            state: 'connected',
            oauthConfigured: true,
            refreshTokenExpiresAt: null,
            expiringSoon: false,
            detail: null,
          }),
        };
      }
      if (url === 'http://local/auth/google-drive/disconnect') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            source: 'google-drive',
            label: 'Google Drive',
            state: 'disconnected',
            oauthConfigured: true,
            refreshTokenExpiresAt: null,
            expiringSoon: false,
            detail: 'Not connected yet',
          }),
        };
      }
      return {
        ok: false,
        status: 403,
        json: async () => ({
          error: 'Google Drive API disabled',
          code: 'drive_api_disabled',
          requiresReconnect: false,
        }),
      };
    });

    const client = createWb2Client({ baseUrl: 'http://local', fetch: fetchMock });

    const xlsx = await exportXlsxMutationOptions(client).mutationFn({ preset: 'full', range: '7D' });
    expect(xlsx.filename).toBe('wb2-full-workbook-7d-2026-12-25.xlsx');
    expect(Array.from(xlsx.bytes)).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const statusOpts = googleDriveExportStatusQueryOptions(client);
    expect(statusOpts.queryKey).toEqual(wb2Keys.googleDriveExportStatus());
    const status = await client.getGoogleDriveExportStatus();
    expect(status.state).toBe('connected');

    const queryClient = new QueryClient();
    const disconnected = await disconnectGoogleDriveMutationOptions(client, queryClient).mutationFn();
    expect(disconnected.state).toBe('disconnected');

    await expect(
      exportGoogleSheetsMutationOptions(client, queryClient).mutationFn({
        preset: 'shareable',
        tabs: [...SHAREABLE_REPORT_TABS],
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof Wb2ApiError &&
        err.status === 403 &&
        err.code === 'drive_api_disabled' &&
        err.requiresReconnect === false
      );
    });
  });
});
