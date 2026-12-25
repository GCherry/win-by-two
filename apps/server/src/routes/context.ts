import type { Wb2DbHandle } from '../db/client.js';
import type { FitbodMcpClient } from '../fitbod/client.js';
import type { FitbodOAuthConfig } from '../fitbod/config.js';
import type { GoogleOAuthConfig } from '../google/config.js';
import type { LlmProvider, LlmProviderDeps, ResolvedLlmRuntimeConfig } from '../llm/index.js';
import type { PendingOAuthStateStore } from '../shared/oauth-common.js';

export interface AppRouteContext {
  dbHandle: Wb2DbHandle;
  env?: NodeJS.ProcessEnv;
  googleStateStore: PendingOAuthStateStore;
  fitbodStateStore: PendingOAuthStateStore;
  resolveGoogleConfig: () => GoogleOAuthConfig | null;
  resolveFitbodConfig: () => FitbodOAuthConfig;
  getNow: () => Date;
  fitbodMcpClientFactory?: () => Promise<FitbodMcpClient>;
  llmProviderFactory?: (config: ResolvedLlmRuntimeConfig, deps: LlmProviderDeps) => LlmProvider;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onAutoSyncScheduled?: (promise: Promise<unknown>) => void;
}

export function buildWebRedirectUrl(
  webAppUrl: string,
  returnPath: string,
  params: Record<string, string>,
): string {
  const target = new URL(returnPath, `${webAppUrl}/`);
  for (const [key, value] of Object.entries(params)) {
    target.searchParams.set(key, value);
  }
  return target.toString();
}
