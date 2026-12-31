import type { GoogleSheetsExportResponse } from '@wb2/core/types';
import { AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react';
import {
  OAuthFeedbackBanner,
  type OAuthCallbackFeedback,
} from '../sync/OAuthFeedbackBanner.js';

export type ExportFeedbackState =
  | null
  | { kind: 'xlsx-success'; message: string }
  | { kind: 'xlsx-error'; message: string }
  | { kind: 'sheets-success'; result: GoogleSheetsExportResponse }
  | { kind: 'sheets-error'; message: string; code?: string; requiresReconnect?: boolean };

export interface ExportModalBannersProps {
  oauthFeedback?: OAuthCallbackFeedback | null;
  onDismissOAuthFeedback?: () => void;
  feedback: ExportFeedbackState;
  isDriveOAuthConfigured: boolean;
  driveConnectHref: string;
}

export function ExportModalBanners({
  oauthFeedback,
  onDismissOAuthFeedback,
  feedback,
  isDriveOAuthConfigured,
  driveConnectHref,
}: ExportModalBannersProps) {
  return (
    <>
      {oauthFeedback && onDismissOAuthFeedback && (
        <div className="rounded-xl overflow-hidden border border-line">
          <OAuthFeedbackBanner feedback={oauthFeedback} onDismiss={onDismissOAuthFeedback} />
        </div>
      )}
      {feedback?.kind === 'xlsx-success' && (
        <div
          role="status"
          className="rounded-xl border border-line bg-ok-soft text-ok px-3.5 py-2.5 text-xs flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-ink">{feedback.message}</span>
        </div>
      )}
      {feedback?.kind === 'xlsx-error' && (
        <div
          role="alert"
          className="rounded-xl border border-line bg-danger-soft text-danger px-3.5 py-2.5 text-xs flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="font-semibold text-ink">{feedback.message}</span>
        </div>
      )}
      {feedback?.kind === 'sheets-success' && (
        <div
          role="status"
          data-testid="google-sheets-success"
          className="rounded-xl border border-line bg-ok-soft px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 text-ink font-semibold">
            <CheckCircle2 className="w-4 h-4 text-ok shrink-0" aria-hidden="true" />
            Created {feedback.result.fileName}
          </span>
          <a
            href={feedback.result.webViewLink}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-8 px-3 py-1 rounded-lg bg-accent text-accent-ink font-bold inline-flex items-center gap-1 hover:opacity-90"
          >
            <span>Open in Google Sheets</span>
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
          </a>
        </div>
      )}
      {feedback?.kind === 'sheets-error' && (
        <div
          role="alert"
          data-testid="google-sheets-error"
          className="rounded-xl border border-line bg-danger-soft px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <span className="inline-flex items-center gap-2 text-ink font-medium">
            <AlertTriangle className="w-4 h-4 text-danger shrink-0" aria-hidden="true" />
            <span>{feedback.message}</span>
          </span>
          {feedback.requiresReconnect && isDriveOAuthConfigured && (
            <a
              href={driveConnectHref}
              className="min-h-8 px-3 py-1 rounded-lg bg-accent-2 text-accent-2-ink font-bold inline-flex items-center gap-1 hover:opacity-90"
            >
              Reconnect Google Drive
            </a>
          )}
        </div>
      )}
    </>
  );
}
