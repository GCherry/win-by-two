import type { SyncErrorCode } from '@wb2/core/types';

export function mapSyncErrorCodeToHttpStatus(code: SyncErrorCode): 401 | 429 | 502 | 503 {
  if (code === 'auth_revoked' || code === 'token_expired') {
    return 401;
  }
  if (code === 'rate_limited') {
    return 429;
  }
  if (code === 'missing_credentials') {
    return 503;
  }
  return 502;
}

export function isJsonContentType(contentType: string | undefined | null): boolean {
  if (!contentType) {
    return false;
  }
  const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
  return mediaType === 'application/json';
}

export async function readOptionalJsonObject(
  c: { req: { text: () => Promise<string>; header: (name: string) => string | undefined } },
): Promise<
  | { ok: true; data: Record<string, unknown> | null }
  | { ok: false; status: 400 | 415; error: string }
> {
  const rawText = await c.req.text();
  if (rawText.trim().length === 0) {
    return { ok: true, data: null };
  }
  if (!isJsonContentType(c.req.header('content-type'))) {
    return {
      ok: false,
      status: 415,
      error: 'Content-Type must be application/json when sending a request body',
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON payload' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, status: 400, error: 'Payload must be a JSON object' };
  }
  return { ok: true, data: parsed as Record<string, unknown> };
}
