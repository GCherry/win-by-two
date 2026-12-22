import type {
  ByoLlmProviderId,
  LlmConnectionTestResponse,
  LlmProviderId,
} from '@wb2/core/types';
import type { ServerFetch } from '../shared/oauth-common.js';

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface LlmToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type LlmChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: LlmToolCall[] }
  | { role: 'tool'; toolCallId: string; name: string; content: string };

export interface LlmStreamRequest {
  messages: LlmChatMessage[];
  tools?: LlmToolDefinition[];
  signal?: AbortSignal;
  temperature?: number;
}

export type LlmStreamChunk =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; call: LlmToolCall }
  | { type: 'done'; finishReason?: string };

export type LlmProviderErrorCode =
  | 'missing_credentials'
  | 'invalid_config'
  | 'auth_error'
  | 'rate_limited'
  | 'tools_unsupported'
  | 'upstream_error'
  | 'network_error'
  | 'aborted';

export class LlmProviderError extends Error {
  readonly code: LlmProviderErrorCode;
  readonly provider: LlmProviderId;
  readonly userMessage: string;
  readonly status?: number;

  constructor(options: {
    code: LlmProviderErrorCode;
    provider: LlmProviderId;
    message: string;
    userMessage: string;
    status?: number;
    cause?: unknown;
  }) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'LlmProviderError';
    this.code = options.code;
    this.provider = options.provider;
    this.userMessage = options.userMessage;
    this.status = options.status;
  }
}

export interface LlmProviderDeps {
  fetchFn?: ServerFetch;
  timeoutMs?: number;
  now?: () => Date;
}

export interface LlmProvider {
  readonly id: LlmProviderId;
  readonly model: string;
  streamChat(request: LlmStreamRequest): AsyncIterable<LlmStreamChunk>;
  testConnection(signal?: AbortSignal): Promise<LlmConnectionTestResponse>;
}

export interface ResolvedLlmRuntimeConfig {
  provider: Exclude<LlmProviderId, 'none'>;
  model: string;
  baseUrl?: string;
  apiKey?: string;
  keySource?: 'env' | 'saved' | 'none';
  byoProvider?: ByoLlmProviderId;
  allowLanHttp: boolean;
}

/**
 * Strips known secret tokens (API keys, Bearer tokens) from diagnostic strings before logging or returning.
 */
export function redactSecrets(input: string, secrets: readonly (string | undefined | null)[]): string {
  let out = input;
  for (const secret of secrets) {
    if (secret && secret.trim().length >= 4) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{12,}/g, '[REDACTED]');
}
