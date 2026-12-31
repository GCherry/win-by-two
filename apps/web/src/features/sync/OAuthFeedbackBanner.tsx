import type { OAuthTokenSource } from '@wb2/core/types';
import { AlertTriangle, CheckCircle2, RefreshCw, X } from 'lucide-react';

export type OAuthFeedbackPhase = 'syncing' | 'synced' | 'error';

export type OAuthFeedbackSource = OAuthTokenSource | 'google';

export interface OAuthCallbackFeedback {
  source: OAuthFeedbackSource;
  status: 'connected' | 'error';
  phase: OAuthFeedbackPhase;
  message: string;
}

export interface OAuthFeedbackBannerProps {
  feedback: OAuthCallbackFeedback | null;
  onDismiss: () => void;
  embedded?: boolean;
}

function getSourceLabel(source: OAuthFeedbackSource): string {
  if (source === 'google') return 'Google';
  if (source === 'google-health') return 'Google Health';
  if (source === 'google-drive') return 'Google Drive';
  if (source === 'peloton') return 'Peloton';
  return 'Fitbod MCP';
}

export function OAuthFeedbackBanner({
  feedback,
  onDismiss,
  embedded = false,
}: OAuthFeedbackBannerProps) {
  if (!feedback) {
    return null;
  }

  const label = getSourceLabel(feedback.source);
  const colorClass =
    feedback.phase === 'error'
      ? 'bg-danger-soft text-danger'
      : feedback.phase === 'synced'
        ? 'bg-ok-soft text-ok'
        : 'bg-accent-2-soft text-accent-2';
  const borderClass = embedded ? 'rounded-xl border border-line' : 'border-b border-line';

  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="oauth-feedback-banner"
      className={`${borderClass} px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${colorClass}`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {feedback.phase === 'error' ? (
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
        ) : feedback.phase === 'synced' ? (
          <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        ) : (
          <RefreshCw className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
        )}
        <span className="font-bold">{label}:</span>
        <span className="text-ink font-medium">{feedback.message}</span>
      </div>

      <button
        type="button"
        aria-label="Dismiss connection notice"
        onClick={onDismiss}
        className="min-h-7 min-w-7 rounded-lg inline-flex items-center justify-center text-ink hover:bg-surface/60 transition shrink-0"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </section>
  );
}
