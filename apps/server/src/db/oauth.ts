import { eq } from 'drizzle-orm';
import type { DataSourceId } from '@wb2/core/types';
import type { Wb2Database } from './client.js';
import { oauthTokens } from './schema.js';

export interface OAuthTokenRecord {
  source: DataSourceId;
  accessToken: string;
  refreshToken: string | null;
  tokenType: string;
  scope: string | null;
  expiresAt: string | null;
  refreshTokenExpiresAt: string | null;
  updatedAt: string;
}

export interface UpsertOAuthTokenInput {
  source: DataSourceId;
  accessToken: string;
  refreshToken?: string | null;
  tokenType?: string;
  scope?: string | null;
  expiresAt?: string | null;
  refreshTokenExpiresAt?: string | null;
}

const refreshLocks = new Map<DataSourceId, Promise<unknown>>();

export function getOAuthToken(
  db: Wb2Database,
  source: DataSourceId,
): OAuthTokenRecord | null {
  const row = db
    .select()
    .from(oauthTokens)
    .where(eq(oauthTokens.source, source))
    .get();

  if (!row) {
    return null;
  }

  return {
    source: row.source as DataSourceId,
    accessToken: row.accessToken,
    refreshToken: row.refreshToken,
    tokenType: row.tokenType,
    scope: row.scope,
    expiresAt: row.expiresAt,
    refreshTokenExpiresAt: row.refreshTokenExpiresAt,
    updatedAt: row.updatedAt,
  };
}

export function upsertOAuthToken(
  db: Wb2Database,
  input: UpsertOAuthTokenInput,
): OAuthTokenRecord {
  const now = new Date().toISOString();
  return db.transaction((tx) => {
    const updateSet: Partial<typeof oauthTokens.$inferInsert> = {
      accessToken: input.accessToken,
      tokenType: input.tokenType ?? 'Bearer',
      scope: input.scope ?? null,
      expiresAt: input.expiresAt ?? null,
      refreshTokenExpiresAt: input.refreshTokenExpiresAt ?? null,
      updatedAt: now,
    };
    if (input.refreshToken !== undefined) {
      updateSet.refreshToken = input.refreshToken;
    }

    tx.insert(oauthTokens)
      .values({
        source: input.source,
        accessToken: input.accessToken,
        refreshToken: input.refreshToken ?? null,
        tokenType: input.tokenType ?? 'Bearer',
        scope: input.scope ?? null,
        expiresAt: input.expiresAt ?? null,
        refreshTokenExpiresAt: input.refreshTokenExpiresAt ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: oauthTokens.source,
        set: updateSet,
      })
      .run();

    const updated = tx
      .select()
      .from(oauthTokens)
      .where(eq(oauthTokens.source, input.source))
      .get();

    if (!updated) {
      throw new Error(`Failed to persist OAuth token for ${input.source}`);
    }

    return {
      source: updated.source as DataSourceId,
      accessToken: updated.accessToken,
      refreshToken: updated.refreshToken,
      tokenType: updated.tokenType,
      scope: updated.scope,
      expiresAt: updated.expiresAt,
      refreshTokenExpiresAt: updated.refreshTokenExpiresAt,
      updatedAt: updated.updatedAt,
    };
  });
}

export function deleteOAuthToken(db: Wb2Database, source: DataSourceId): void {
  db.delete(oauthTokens).where(eq(oauthTokens.source, source)).run();
}

export async function withTokenRefreshLock<T>(
  source: DataSourceId,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = refreshLocks.get(source) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  refreshLocks.set(source, chained);

  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (refreshLocks.get(source) === chained) {
      refreshLocks.delete(source);
    }
  }
}
