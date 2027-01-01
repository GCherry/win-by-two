import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  healthQueryOptions,
  invalidateGoogleDriveExportStatus,
  invalidateSyncedData,
  wb2Keys,
} from '@wb2/core/hooks';
import type { HealthResponse } from '@wb2/core/types';
import { useEffect, useRef, useState } from 'react';
import { wb2Client } from '../../app/providers.js';
import type { OAuthCallbackFeedback } from './OAuthFeedbackBanner.js';
import {
  parseReturnUrlIntent,
  stripReturnUrlParamsFromLocation,
  type ParsedReturnUrlIntent,
} from './oauth-links.js';

export const OAUTH_HEALTH_POLL_MAX_MS = 20_000;

function isHealthQueryKey(queryKey: readonly unknown[]): boolean {
  const expected = wb2Keys.health();
  return queryKey.length === expected.length && queryKey.every((part, i) => part === expected[i]);
}

function getSyncingSourceKeys(health: HealthResponse | undefined): Set<string> {
  const syncing = new Set<string>();
  if (!health) {
    return syncing;
  }
  for (const source of health.sources) {
    if (source.state === 'syncing') {
      syncing.add(source.source);
    }
  }
  if (health.peloton?.state === 'syncing') {
    syncing.add('peloton');
  }
  return syncing;
}

function isSyncingOAuthTarget(feedback: OAuthCallbackFeedback | null): boolean {
  return Boolean(
    feedback &&
      feedback.status === 'connected' &&
      feedback.phase === 'syncing' &&
      feedback.source !== 'google-drive' &&
      feedback.source !== 'google',
  );
}

/**
 * Handles post-OAuth URL intent cleanup, dismissible connection feedback, and
 * automatic synced-cache invalidation driven by `healthQueryOptions`'s single
 * 2,000ms `'syncing' -> idle` transition (covering OAuth, UI, and CLI syncs).
 */
export function useOAuthCallbackFeedback(): {
  feedback: OAuthCallbackFeedback | null;
  dismiss: () => void;
} {
  const queryClient = useQueryClient();
  // Subscribe to the canonical healthQuery so its 2,000ms refetchInterval drives
  // both OAuth settlement and background `wb2 sync` CLI completion detection.
  useQuery(healthQueryOptions(wb2Client));

  const [initial] = useState<ParsedReturnUrlIntent>(() => parseReturnUrlIntent());
  const [feedback, setFeedback] = useState<OAuthCallbackFeedback | null>(initial.oauthFeedback);
  const handledUrlRef = useRef(false);
  const dismissedRef = useRef(false);
  const activeOAuthTargetRef = useRef<OAuthCallbackFeedback | null>(
    isSyncingOAuthTarget(initial.oauthFeedback) ? initial.oauthFeedback : null,
  );
  const prevSyncingKeysRef = useRef<Set<string>>(new Set());
  const clearTimeoutRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (handledUrlRef.current) {
      return;
    }
    handledUrlRef.current = true;

    if (!initial.hasParamsToStrip) {
      return;
    }

    stripReturnUrlParamsFromLocation();

    if (initial.oauthFeedback) {
      if (initial.oauthFeedback.source === 'google-drive') {
        void invalidateGoogleDriveExportStatus(queryClient);
      } else if (initial.oauthFeedback.source !== 'google') {
        void invalidateSyncedData(queryClient);
      }
    }
  }, [initial, queryClient]);

  useEffect(() => {
    // Seed syncing keys from any pre-populated health cache so an immediate
    // syncing -> connected response still triggers synced-data invalidation.
    prevSyncingKeysRef.current = getSyncingSourceKeys(
      queryClient.getQueryData<HealthResponse>(wb2Keys.health()),
    );

    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    const clearPendingTimeout = () => {
      if (timeoutTimer !== null) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };
    clearTimeoutRef.current = clearPendingTimeout;

    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (
        event.type !== 'updated' ||
        event.action.type !== 'success' ||
        !isHealthQueryKey(event.query.queryKey)
      ) {
        return;
      }

      const health = event.query.state.data as HealthResponse | undefined;
      const nextSyncing = getSyncingSourceKeys(health);

      let anySourceFinishedSyncing = false;
      for (const prevKey of prevSyncingKeysRef.current) {
        if (!nextSyncing.has(prevKey)) {
          anySourceFinishedSyncing = true;
          break;
        }
      }
      prevSyncingKeysRef.current = nextSyncing;

      let shouldInvalidateSynced = anySourceFinishedSyncing;

      const target = activeOAuthTargetRef.current;
      if (target && !dismissedRef.current && health) {
        const sourceStatus = health.sources.find((s) => s.source === target.source);
        if (sourceStatus && sourceStatus.state !== 'syncing') {
          activeOAuthTargetRef.current = null;
          clearPendingTimeout();
          shouldInvalidateSynced = true;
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
        }
      }

      if (shouldInvalidateSynced) {
        void invalidateSyncedData(queryClient);
      }
    });

    const initialTarget = activeOAuthTargetRef.current;
    if (initialTarget && !dismissedRef.current) {
      timeoutTimer = setTimeout(() => {
        clearPendingTimeout();
        if (activeOAuthTargetRef.current && !dismissedRef.current) {
          activeOAuthTargetRef.current = null;
          setFeedback({
            source: initialTarget.source,
            status: 'connected',
            phase: 'synced',
            message: 'Connected — initial sync is continuing in the background.',
          });
        }
      }, OAUTH_HEALTH_POLL_MAX_MS);
    }

    return () => {
      unsubscribe();
      clearPendingTimeout();
      if (clearTimeoutRef.current === clearPendingTimeout) {
        clearTimeoutRef.current = null;
      }
    };
  }, [queryClient]);

  const dismiss = () => {
    dismissedRef.current = true;
    activeOAuthTargetRef.current = null;
    clearTimeoutRef.current?.();
    setFeedback(null);
  };

  return { feedback, dismiss };
}
