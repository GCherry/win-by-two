import { queryOptions, type QueryClient } from '@tanstack/react-query';
import type { Wb2Client } from '../api/index.js';
import type {
  PelotonConnectionStatus,
  PelotonConnectInput,
  PelotonConnectResponse,
  PelotonSyncRunResult,
  SyncTriggerMode,
} from '../types/index.js';
import { invalidateSyncedData, wb2Keys } from './keys.js';
import {
  composeMutationCallbacks,
  type Wb2MutationCallbacks,
  type Wb2MutationOptions,
} from './mutations.js';

export function pelotonStatusQueryOptions(client: Wb2Client) {
  return queryOptions({
    queryKey: wb2Keys.pelotonStatus(),
    queryFn: ({ signal }) => client.getPelotonStatus({ signal }),
    staleTime: 30_000,
    retry: 1,
    refetchInterval: (query) => (query.state.data?.state === 'syncing' ? 2_000 : false),
  });
}

export function connectPelotonMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<PelotonConnectResponse, Error, PelotonConnectInput>,
): Wb2MutationOptions<PelotonConnectResponse, PelotonConnectInput> {
  return {
    mutationFn: (input: PelotonConnectInput) => client.connectPeloton(input),
    ...composeMutationCallbacks(
      {
        onSuccess: async (data) => {
          queryClient.setQueryData(wb2Keys.pelotonStatus(), data.status);
          await queryClient.invalidateQueries({ queryKey: wb2Keys.health() });
        },
      },
      callbacks,
    ),
  };
}

export function disconnectPelotonMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<PelotonConnectionStatus, Error, void>,
): Wb2MutationOptions<PelotonConnectionStatus, void> {
  return {
    mutationFn: () => client.disconnectPeloton(),
    ...composeMutationCallbacks(
      {
        onSuccess: async (status) => {
          queryClient.setQueryData(wb2Keys.pelotonStatus(), status);
          await invalidateSyncedData(queryClient);
        },
      },
      callbacks,
    ),
  };
}

export interface TriggerPelotonSyncVariables {
  mode?: SyncTriggerMode;
}

export function triggerPelotonSyncMutationOptions(
  client: Wb2Client,
  queryClient: QueryClient,
  callbacks?: Wb2MutationCallbacks<
    PelotonSyncRunResult,
    Error,
    TriggerPelotonSyncVariables | void
  >,
): Wb2MutationOptions<PelotonSyncRunResult, TriggerPelotonSyncVariables | void> {
  return {
    mutationFn: (variables?: TriggerPelotonSyncVariables | void) =>
      client.triggerPelotonSync({ mode: variables?.mode }),
    ...composeMutationCallbacks(
      {
        onSettled: async () => {
          await invalidateSyncedData(queryClient);
        },
      },
      callbacks,
    ),
  };
}
