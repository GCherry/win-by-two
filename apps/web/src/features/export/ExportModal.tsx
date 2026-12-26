import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Wb2ApiError } from '@wb2/core/api';
import {
  canonicalizeExportTabs,
  detectExportPreset,
  EXPORT_TABS,
  formatSyncFreshness,
  FULL_WORKBOOK_TABS,
  SHAREABLE_REPORT_TABS,
  TIME_RANGES,
} from '@wb2/core/domain';
import {
  exportGoogleSheetsMutationOptions,
  exportXlsxMutationOptions,
  googleDriveExportStatusQueryOptions,
  healthQueryOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type {
  ExportDateMode,
  ExportTabId,
  ExportWorkbookRequest,
  GoogleSheetsExportResponse,
  TimeRange,
} from '@wb2/core/types';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, FileSpreadsheet, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useShellPreferences, wb2Client } from '../../app/providers.js';
import { buildGoogleDriveOAuthStartHref } from '../sync/oauth-links.js';
import { triggerBrowserXlsxDownload } from './export-helpers.js';
import { GoogleDriveConnectionCard } from './GoogleDriveConnectionCard.js';

export function ExportModal() {
  const { isExportModalOpen, closeExportModal, timeRange, units, activeNav } = useShellPreferences();
  const queryClient = useQueryClient();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [selectedTabs, setSelectedTabs] = useState<ExportTabId[]>([...FULL_WORKBOOK_TABS]);
  const [dateMode, setDateMode] = useState<ExportDateMode>('preset');
  const [rangeOverride, setRangeOverride] = useState<TimeRange | null>(null);
  const selectedRange = rangeOverride ?? timeRange;
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [xlsxSuccess, setXlsxSuccess] = useState<string | null>(null);
  const [xlsxError, setXlsxError] = useState<string | null>(null);
  const [sheetsSuccess, setSheetsSuccess] = useState<GoogleSheetsExportResponse | null>(null);
  const [sheetsError, setSheetsError] = useState<{
    message: string;
    code?: string;
    requiresReconnect?: boolean;
  } | null>(null);

  const healthQuery = useQuery({
    ...healthQueryOptions(wb2Client),
    enabled: isExportModalOpen,
  });
  const driveQuery = useQuery({
    ...googleDriveExportStatusQueryOptions(wb2Client),
    enabled: isExportModalOpen,
  });
  const driveStatus = driveQuery.data;
  const sources = healthQuery.data?.sources ?? [];

  const xlsxMutation = useMutation(exportXlsxMutationOptions(wb2Client));
  const sheetsMutation = useMutation(exportGoogleSheetsMutationOptions(wb2Client));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }
    if (isExportModalOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isExportModalOpen && dialog.open) {
      dialog.close();
    }
  }, [isExportModalOpen]);

  // Fallback light-dismiss for browsers without native <dialog closedby="any"> (e.g., Safari).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) {
      return undefined;
    }
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };
    let pressedOutside = false;
    const onPointerDown = (event: PointerEvent) => {
      pressedOutside = isOutside(event);
    };
    const onPointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutside(event)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const activePreset = detectExportPreset(selectedTabs);
  const customDatesInvalid =
    dateMode === 'custom' && (!customFrom || !customTo || customFrom > customTo);
  const noTabsSelected = selectedTabs.length === 0;
  const canExport = !noTabsSelected && !customDatesInvalid;
  const isBusy = xlsxMutation.isPending || sheetsMutation.isPending;

  const buildPayload = (): ExportWorkbookRequest => ({
    preset: activePreset,
    tabs: canonicalizeExportTabs(selectedTabs),
    dateMode,
    range: selectedRange,
    ...(dateMode === 'custom' ? { from: customFrom, to: customTo } : {}),
    unitSystem: units,
  });

  const handleToggleTab = (tabId: ExportTabId) => {
    setSelectedTabs((prev) =>
      prev.includes(tabId)
        ? prev.filter((id) => id !== tabId)
        : canonicalizeExportTabs([...prev, tabId]),
    );
  };

  const handleDownloadXlsx = async () => {
    setXlsxSuccess(null);
    setXlsxError(null);
    try {
      const result = await xlsxMutation.mutateAsync(buildPayload());
      triggerBrowserXlsxDownload(result);
      setXlsxSuccess(`Downloaded ${result.filename}`);
    } catch (err) {
      setXlsxError(err instanceof Error ? err.message : 'Failed to build .xlsx workbook.');
    }
  };

  const handleExportSheets = async () => {
    setSheetsSuccess(null);
    setSheetsError(null);
    try {
      const result = await sheetsMutation.mutateAsync(buildPayload());
      setSheetsSuccess(result);
    } catch (err) {
      if (err instanceof Wb2ApiError) {
        if (err.requiresReconnect) {
          void queryClient.invalidateQueries({ queryKey: wb2Keys.googleDriveExportStatus() });
        }
        setSheetsError({
          message: err.message,
          code: err.code,
          requiresReconnect: err.requiresReconnect,
        });
      } else {
        setSheetsError({
          message: err instanceof Error ? err.message : 'Failed to export to Google Sheets.',
        });
      }
    }
  };

  const driveConnectHref = buildGoogleDriveOAuthStartHref(activeNav, true);
  const isDriveConnected = driveStatus?.state === 'connected';

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="export-modal"
      onClose={() => {
        if (dialogRef.current) {
          dialogRef.current.returnValue = '';
        }
        setRangeOverride(null);
        setXlsxSuccess(null);
        setXlsxError(null);
        setSheetsSuccess(null);
        setSheetsError(null);
        closeExportModal();
      }}
      className="m-auto w-[min(94vw,46rem)] max-h-[90vh] overflow-y-auto rounded-[18px] border border-line bg-surface p-0 text-ink shadow-2xl open:flex open:flex-col"
    >
      <header className="px-6 py-4 border-b border-line flex items-start justify-between gap-3 bg-surface">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 id={titleId} className="display-type text-2xl text-ink">
              Export Workbook
            </h1>
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-surface-2 text-ink num">
              {units === 'imperial' ? 'US Imperial (lb / mi)' : 'Metric (kg / km)'}
            </span>
          </div>
          <p className="text-xs text-muted">
            Deterministic, 100% No-LLM export from your local SQLite cache. Ask WB2 Conversations
            stay copy-as-Markdown.
          </p>
        </div>

        <button
          type="button"
          aria-label="Close export modal"
          onClick={() => dialogRef.current?.close()}
          className="min-h-8 min-w-8 p-1.5 rounded-xl border border-line-strong bg-bg text-ink hover:bg-surface-2 transition shrink-0"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </header>

      <div className="p-6 space-y-5 overflow-y-auto">
        {/* Quick Presets */}
        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">Preset</div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Export presets">
            <button
              type="button"
              autoFocus
              aria-pressed={activePreset === 'full'}
              onClick={() => setSelectedTabs([...FULL_WORKBOOK_TABS])}
              className={`min-h-9 px-3.5 py-1.5 rounded-xl text-xs font-bold transition border ${
                activePreset === 'full'
                  ? 'bg-accent text-accent-ink border-accent'
                  : 'bg-bg text-ink border-line-strong hover:bg-surface-2'
              }`}
            >
              Full Workbook (6 tabs)
            </button>
            <button
              type="button"
              aria-pressed={activePreset === 'shareable'}
              onClick={() => setSelectedTabs([...SHAREABLE_REPORT_TABS])}
              className={`min-h-9 px-3.5 py-1.5 rounded-xl text-xs font-bold transition border ${
                activePreset === 'shareable'
                  ? 'bg-accent text-accent-ink border-accent'
                  : 'bg-bg text-ink border-line-strong hover:bg-surface-2'
              }`}
            >
              Shareable Report (3 tabs)
            </button>
            {activePreset === 'custom' && (
              <span className="min-h-9 px-3 py-1.5 rounded-xl text-xs font-semibold bg-accent-2-soft text-accent-2 inline-flex items-center">
                Custom ({selectedTabs.length} selected)
              </span>
            )}
          </div>
        </div>

        {/* Individual Tab Checkboxes */}
        <fieldset className="space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wider text-muted">
            Included Tabs
          </legend>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {EXPORT_TABS.map((tab) => {
              const checked = selectedTabs.includes(tab.id);
              return (
                <label
                  key={tab.id}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    checked ? 'border-accent bg-accent-soft' : 'border-line bg-bg hover:bg-surface-2'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => handleToggleTab(tab.id)}
                    className="mt-0.5 accent-current"
                  />
                  <span className="min-w-0">
                    <span className="block text-xs font-bold text-ink">{tab.label}</span>
                    <span className="block text-[11px] text-muted">{tab.description}</span>
                  </span>
                </label>
              );
            })}
          </div>
          {noTabsSelected && (
            <p className="text-xs font-semibold text-danger" role="alert">
              Select at least one tab to export.
            </p>
          )}
        </fieldset>

        {/* Date Range */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted">
              Date Range
            </span>
            <div
              role="group"
              aria-label="Export date mode"
              className="inline-flex items-center p-0.5 rounded-xl border border-line-strong bg-bg"
            >
              <button
                type="button"
                aria-pressed={dateMode === 'preset'}
                onClick={() => setDateMode('preset')}
                className={`min-h-8 px-3 py-1 rounded-lg text-xs transition ${
                  dateMode === 'preset'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                Active Range
              </button>
              <button
                type="button"
                aria-pressed={dateMode === 'custom'}
                onClick={() => setDateMode('custom')}
                className={`min-h-8 px-3 py-1 rounded-lg text-xs transition ${
                  dateMode === 'custom'
                    ? 'bg-accent text-accent-ink font-bold'
                    : 'text-muted hover:text-ink font-medium'
                }`}
              >
                Custom Dates
              </button>
            </div>
          </div>

          {dateMode === 'preset' ? (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Export time range">
              {TIME_RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={selectedRange === range}
                  onClick={() => setRangeOverride(range)}
                  className={`min-h-8 px-3 py-1 rounded-lg text-xs num border transition ${
                    selectedRange === range
                      ? 'bg-accent text-accent-ink border-accent font-bold'
                      : 'bg-bg text-muted border-line-strong hover:text-ink font-medium'
                  }`}
                >
                  {range}
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-muted block">Start Date</span>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="w-full min-h-9 rounded-xl border border-line-strong bg-bg px-3 text-xs text-ink num"
                />
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-semibold text-muted block">End Date</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="w-full min-h-9 rounded-xl border border-line-strong bg-bg px-3 text-xs text-ink num"
                />
              </label>
            </div>
          )}
          {customDatesInvalid && (
            <p className="text-xs font-semibold text-danger" role="alert">
              {!customFrom || !customTo
                ? 'Choose both a Start Date and an End Date.'
                : 'Start Date must be on or before End Date.'}
            </p>
          )}
        </div>

        {/* Source Freshness Strip */}
        <div className="rounded-xl border border-line bg-bg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-muted">Cache Freshness (non-blocking):</span>
          <div className="flex flex-wrap items-center gap-3 num">
            {sources.map((src) => (
              <span key={src.source} className="text-ink">
                <span className="font-bold">{src.label}:</span>{' '}
                <span className="text-muted">{formatSyncFreshness(src.lastSyncedAt)}</span>
              </span>
            ))}
          </div>
        </div>

        {/* Isolated Google Drive Connection Card */}
        <GoogleDriveConnectionCard
          compact
          reopenExportModalOnReturn
          enabled={isExportModalOpen}
        />

        {/* Feedback banners */}
        {xlsxSuccess && (
          <div
            role="status"
            className="rounded-xl border border-line bg-ok-soft text-ok px-3.5 py-2.5 text-xs flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold text-ink">{xlsxSuccess}</span>
          </div>
        )}
        {xlsxError && (
          <div
            role="alert"
            className="rounded-xl border border-line bg-danger-soft text-danger px-3.5 py-2.5 text-xs flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold text-ink">{xlsxError}</span>
          </div>
        )}
        {sheetsSuccess && (
          <div
            role="status"
            data-testid="google-sheets-success"
            className="rounded-xl border border-line bg-ok-soft px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2 text-ink font-semibold">
              <CheckCircle2 className="w-4 h-4 text-ok shrink-0" aria-hidden="true" />
              Created {sheetsSuccess.fileName}
            </span>
            <a
              href={sheetsSuccess.webViewLink}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink font-bold inline-flex items-center gap-1 hover:opacity-90"
            >
              <span>Open in Google Sheets</span>
              <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            </a>
          </div>
        )}
        {sheetsError && (
          <div
            role="alert"
            data-testid="google-sheets-error"
            className="rounded-xl border border-line bg-danger-soft px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2 text-ink font-medium">
              <AlertTriangle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />
              <span>{sheetsError.message}</span>
            </span>
            {sheetsError.requiresReconnect && (
              <a
                href={driveConnectHref}
                className="min-h-8 px-3 py-1 rounded-lg bg-accent-2 text-accent-2-ink font-bold inline-flex items-center gap-1 hover:opacity-90"
              >
                Reconnect Google Drive
              </a>
            )}
          </div>
        )}
      </div>

      <footer className="px-6 py-4 border-t border-line bg-surface flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => dialogRef.current?.close()}
          className="min-h-9 px-3.5 py-1.5 rounded-xl border border-line-strong bg-bg text-ink text-xs font-semibold hover:bg-surface-2 transition"
        >
          Close
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!canExport || isBusy}
            onClick={() => void handleDownloadXlsx()}
            className="min-h-9 px-4 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:opacity-90 disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{xlsxMutation.isPending ? 'Building .xlsx…' : 'Download .xlsx'}</span>
          </button>

          <button
            type="button"
            disabled={!canExport || isBusy || !isDriveConnected}
            onClick={() => void handleExportSheets()}
            className="min-h-9 px-4 py-1.5 rounded-xl border border-line-strong bg-surface-2 text-ink text-xs font-bold inline-flex items-center gap-1.5 transition hover:bg-bg disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {sheetsMutation.isPending ? 'Uploading…' : 'Export to Google Sheets'}
            </span>
          </button>
        </div>
      </footer>
    </dialog>
  );
}
