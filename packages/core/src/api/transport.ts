export interface Wb2AbortSignal {
  readonly aborted: boolean;
}

export interface Wb2StreamReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel?(): Promise<unknown>;
}

export interface Wb2FetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
  text?(): Promise<string>;
  readonly body?: { getReader(): Wb2StreamReader } | null;
}

export interface Wb2FetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: Wb2AbortSignal;
}

export type Wb2Fetch = (input: string, init?: Wb2FetchInit) => Promise<Wb2FetchResponse>;

export class Wb2ApiError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string, message?: string) {
    super(message ?? `WB2 API request failed (${status}) for ${path}`);
    this.name = 'Wb2ApiError';
    this.status = status;
    this.path = path;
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

export async function extractApiErrorMessage(response: Wb2FetchResponse): Promise<string | undefined> {
  try {
    const parsed = (await response.json()) as { error?: unknown } | null;
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
      const trimmed = parsed.error.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
  } catch {
    // Response may be plain text or empty; fall back to default status message.
  }
  return undefined;
}
