export interface Wb2AbortSignal {
  readonly aborted: boolean;
}

export interface Wb2StreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel?(): Promise<unknown>;
}

export interface Wb2FetchHeaders {
  get(name: string): string | null;
}

export interface Wb2FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
  arrayBuffer?(): Promise<ArrayBuffer>;
  readonly headers?: Wb2FetchHeaders;
  readonly body?: { getReader(): Wb2StreamReader } | null;
}

export interface Wb2FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: Wb2AbortSignal;
}

export type Wb2Fetch = (input: string, init?: Wb2FetchInit) => Promise<Wb2FetchResponse>;

export interface Wb2ApiErrorOptions {
  code?: string;
  requiresReconnect?: boolean;
}

export class Wb2ApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly code?: string;
  readonly requiresReconnect?: boolean;

  constructor(status: number, path: string, message?: string, options?: Wb2ApiErrorOptions) {
    super(message ?? `WB2 API request failed (${status}) for ${path}`);
    this.name = 'Wb2ApiError';
    this.status = status;
    this.path = path;
    this.code = options?.code;
    this.requiresReconnect = options?.requiresReconnect;
  }
}

export interface Wb2ClientConfig {
  baseUrl: string;
  fetch?: Wb2Fetch;
}

interface StructuralTextDecoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}

export function createUtf8Decoder(): {
  decode: (chunk: Uint8Array, stream: boolean) => string;
} {
  const ctor = (
    globalThis as unknown as {
      TextDecoder?: new (label?: string) => StructuralTextDecoder;
    }
  ).TextDecoder;
  if (typeof ctor === 'function') {
    const decoder = new ctor('utf-8');
    return {
      decode: (chunk, stream) => decoder.decode(chunk, { stream }),
    };
  }
  // Minimal ES2022 fallback when TextDecoder is unavailable (never imports Node or DOM types)
  let pending: number[] = [];
  return {
    decode: (chunk, stream) => {
      const bytes = pending.length > 0 ? [...pending, ...chunk] : Array.from(chunk);
      pending = [];
      let out = '';
      let i = 0;
      while (i < bytes.length) {
        const b0 = bytes[i]!;
        if (b0 < 0x80) {
          out += String.fromCharCode(b0);
          i += 1;
        } else if ((b0 & 0xe0) === 0xc0) {
          if (i + 1 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
          i += 2;
        } else if ((b0 & 0xf0) === 0xe0) {
          if (i + 2 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          const b2 = bytes[i + 2] ?? 0;
          out += String.fromCharCode(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
          i += 3;
        } else if ((b0 & 0xf8) === 0xf0) {
          if (i + 3 >= bytes.length && stream) {
            pending = bytes.slice(i);
            break;
          }
          const b1 = bytes[i + 1] ?? 0;
          const b2 = bytes[i + 2] ?? 0;
          const b3 = bytes[i + 3] ?? 0;
          const cp =
            ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
          const adjusted = cp - 0x10000;
          out += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
          i += 4;
        } else {
          out += '\ufffd';
          i += 1;
        }
      }
      return out;
    },
  };
}

export interface ExtractedApiErrorDetails {
  message?: string;
  code?: string;
  requiresReconnect?: boolean;
}

export async function extractApiErrorDetails(
  response: Wb2FetchResponse,
): Promise<ExtractedApiErrorDetails> {
  try {
    const parsed = (await response.json()) as {
      error?: unknown;
      code?: unknown;
      requiresReconnect?: unknown;
    } | null;
    if (parsed && typeof parsed === 'object') {
      const message =
        typeof parsed.error === 'string' && parsed.error.trim().length > 0
          ? parsed.error.trim()
          : undefined;
      const code =
        typeof parsed.code === 'string' && parsed.code.trim().length > 0
          ? parsed.code.trim()
          : undefined;
      const requiresReconnect =
        typeof parsed.requiresReconnect === 'boolean' ? parsed.requiresReconnect : undefined;
      return { message, code, requiresReconnect };
    }
  } catch {
    // Response may be plain text or empty; fall back to default status message.
  }
  return {};
}

export async function extractApiErrorMessage(response: Wb2FetchResponse): Promise<string | undefined> {
  return (await extractApiErrorDetails(response)).message;
}

export async function createWb2ApiErrorFromResponse(
  response: Wb2FetchResponse,
  path: string,
): Promise<Wb2ApiError> {
  const details = await extractApiErrorDetails(response);
  const message = details.message
    ? `WB2 API request failed (${response.status}) for ${path}: ${details.message}`
    : undefined;
  return new Wb2ApiError(response.status, path, message, {
    code: details.code,
    requiresReconnect: details.requiresReconnect,
  });
}

export function parseContentDispositionFilename(
  header: string | null | undefined,
  fallback: string,
): string {
  if (!header) {
    return fallback;
  }
  const quoted = /filename="([^"]+)"/i.exec(header);
  const unquoted = /filename=([^;\s]+)/i.exec(header);
  const candidate = (quoted?.[1] ?? unquoted?.[1] ?? '').trim();
  const sanitized = candidate
    .replace(/[^A-Za-z0-9._-]/g, '-')
    .replace(/^[.-]+/, '');
  if (sanitized.length === 0 || sanitized.toLowerCase() === 'xlsx') {
    return fallback;
  }
  return sanitized;
}
