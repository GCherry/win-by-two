import type {
  PelotonConnectionStatus,
  PelotonConnectInput,
  PelotonConnectResponse,
  PelotonSyncRunResult,
  SyncTriggerMode,
} from '../types/index.js';
import {
  PELOTON_CONNECT_PATH,
  PELOTON_DISCONNECT_PATH,
  PELOTON_STATUS_PATH,
  PELOTON_SYNC_PATH,
} from './paths.js';
import type { Wb2AbortSignal } from './transport.js';

export interface PelotonClientMethods {
  getPelotonStatus(options?: { signal?: Wb2AbortSignal }): Promise<PelotonConnectionStatus>;
  connectPeloton(
    input: PelotonConnectInput,
    options?: { signal?: Wb2AbortSignal },
  ): Promise<PelotonConnectResponse>;
  disconnectPeloton(options?: { signal?: Wb2AbortSignal }): Promise<PelotonConnectionStatus>;
  triggerPelotonSync(options?: {
    mode?: SyncTriggerMode;
    signal?: Wb2AbortSignal;
  }): Promise<PelotonSyncRunResult>;
}

export function createPelotonClientMethods(deps: {
  requestJson: <T>(
    path: string,
    options?: {
      method?: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
      body?: unknown;
      signal?: Wb2AbortSignal;
    },
  ) => Promise<T>;
}): PelotonClientMethods {
  return {
    getPelotonStatus(options) {
      return deps.requestJson<PelotonConnectionStatus>(PELOTON_STATUS_PATH, options);
    },
    connectPeloton(input, options) {
      return deps.requestJson<PelotonConnectResponse>(PELOTON_CONNECT_PATH, {
        method: 'POST',
        body: input,
        signal: options?.signal,
      });
    },
    disconnectPeloton(options) {
      return deps.requestJson<PelotonConnectionStatus>(PELOTON_DISCONNECT_PATH, {
        method: 'POST',
        signal: options?.signal,
      });
    },
    triggerPelotonSync(options) {
      return deps.requestJson<PelotonSyncRunResult>(PELOTON_SYNC_PATH, {
        method: 'POST',
        body: options?.mode ? { mode: options.mode } : undefined,
        signal: options?.signal,
      });
    },
  };
}
