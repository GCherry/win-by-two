import { useQueryClient } from '@tanstack/react-query';
import { healthQueryOptions, wb2Keys } from '@wb2/core/hooks';
import type { OAuthTokenSource } from '@wb2/core/types';
import { useEffect, useRef, useState } from 'react';
import { wb2Client } from '../../app/providers.js';
import type { OAuthCallbackFeedback } from './OAuthFeedbackBanner.js';

export const OAUTH_HEALTH_POLL_INTERVAL_MS = 1_500;
export const OAUTH_HEALTH_POLL_MAX_MS = 20_000;

// Map callback error codes through a Map allowlist so untrusted query strings
// (including __proto__, constructor, toString) never resolve or render.
const OAUTH_ERROR_REASON_MESSAGES: ReadonlyMap<string, string> = new Map([
  ['access_denied', 'Authorization was cancelled — reconnect when ready.'],
  ['invalid_state', 'OAuth session expired or invalid — please try reconnecting.'],
  ['invalid_issuer', 'OAuth issuer verification failed — please try reconnecting.'],
]);

function sanitizeOAuthErrorReason(reason: string | null): string {
  if (!reason) {
    return 'Connection failed — please try reconnecting.';
  }
  return (
    OAUTH_ERROR_REASON_MESSAGES.get(reason) ?? 'Connection failed — please try reconnecting.'
  );
}

interface ParsedOAuthUrl {
  feedback: OAuthCallbackFeedback | null;
  hasParamsToStrip: boolean;
}

function parseOAuthCallbackFromUrl(): ParsedOAuthUrl {
  if (typeof window === 'undefined') {
    return { feedback: null, hasParamsToStrip: false };
  }
  const params = new URLSearchParams(window.location.search);
  const rawSource = params.get('oauth');
  const rawStatus = params.get('status');
  const rawReason = params.get('reason');
  const hasAuxParams = params.has('nav') || params.has('export');

  const source: OAuthTokenSource | null =
    rawSource === 'google-health' || rawSource === 'fitbod' || rawSource === 'google-drive'
      ? rawSource
      : null;

  if (!source) {
    return { feedback: null, hasParamsToStrip: hasAuxParams };
  }

  if (rawStatus === 'connected') {
    if (source === 'google-drive') {
      return {
        feedback: {
          source,
          status: 'connected',
          phase: 'synced',
          message: 'Connected — ready to export to Google Sheets.',
        },
        hasParamsToStrip: true,
      };
    }
    return {
      feedback: {
        source,
        status: 'connected',
        phase: 'syncing',
        message: 'Connected — syncing latest data…',
      },
      hasParamsToStrip: true,
    };
  }

  return {
    feedback: {
      source,
      status: 'error',
      phase: 'error',
      message: sanitizeOAuthErrorReason(rawReason),
    },
    hasParamsToStrip: true,
  };
}

export function useOAuthCallbackFeedback(invalidateSyncedData: () => Promise<void>): {
  feedback: OAuthCallbackFeedback | null;
  dismiss: () => void;
} {
  const queryClient = useQueryClient();
  const [initial] = useState<ParsedOAuthUrl>(() => parseOAuthCallbackFromUrl());
  const [feedback, setFeedback] = useState<OAuthCallbackFeedback | null>(initial.feedback);
  const handledUrlRef = useRef(false);
  const dismissedRef = useRef(false);
  const invalidateRef = useRef(invalidateSyncedData);
  const stopPollingRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    invalidateRef.current = invalidateSyncedData;
  }, [invalidateSyncedData]);

  useEffect(() => {
    if (handledUrlRef.current) {
      return;
    }
    handledUrlRef.current = true;

    if (!initial.hasParamsToStrip) {
      return;
    }

    const params = new URLSearchParams(window.location.search);
    params.delete('oauth');
    params.delete('status');
    params.delete('reason');
    params.delete('nav');
    params.delete('export');
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', nextUrl);

    if (initial.feedback) {
      if (initial.feedback.source === 'google-drive') {
        void queryClient.invalidateQueries({ queryKey: wb2Keys.googleDriveExportStatus() });
      } else {
        void invalidateRef.current();
      }
    }
  }, [initial, queryClient]);

  useEffect(() => {
    const target = initial.feedback;
    if (
      !target ||
      target.status !== 'connected' ||
      target.source === 'google-drive' ||
      dismissedRef.current
    ) {
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const stopPolling = () => {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };
    stopPollingRef.current = stopPolling;

    const checkSyncState = async () => {
      if (cancelled || dismissedRef.current || inFlight) {
        return;
      }
      inFlight = true;
      try {
        const fresh = await queryClient.fetchQuery({
          ...healthQueryOptions(wb2Client),
          staleTime: 0,
        });
        if (cancelled || dismissedRef.current) {
          return;
        }
        const sourceStatus = fresh.sources.find((s) => s.source === target.source);
        if (!sourceStatus || sourceStatus.state === 'syncing') {
          return;
        }
        stopPolling();
        void invalidateRef.current();
        if (sourceStatus.state === 'connected') {
          setFeedback({
            source: target.source,
            status: 'connected',
            phase: 'synced',
            message: 'Connected and synced.',
          });
        } else {
          setFeedback({
            source: target.source,
            status: 'connected',
            phase: 'error',
            message: sourceStatus.detail ?? 'Connected, but initial sync reported an issue.',
          });
        }
      } catch {
        // Keep polling within the bounded window on transient network errors.
      } finally {
        inFlight = false;
      }
    };

    pollTimer = setInterval(() => {
      void checkSyncState();
    }, OAUTH_HEALTH_POLL_INTERVAL_MS);

    timeoutTimer = setTimeout(() => {
      stopPolling();
      if (!cancelled && !dismissedRef.current) {
        setFeedback({
          source: target.source,
          status: 'connected',
          phase: 'synced',
          message: 'Connected — initial sync is continuing in the background.',
        });
      }
    }, OAUTH_HEALTH_POLL_MAX_MS);

    return () => {
      cancelled = true;
      stopPolling();
      if (stopPollingRef.current === stopPolling) {
        stopPollingRef.current = null;
      }
    };
  }, [initial.feedback, queryClient]);

  const dismiss = () => {
    dismissedRef.current = true;
    stopPollingRef.current?.();
    setFeedback(null);
  };

  return { feedback, dismiss };
}
