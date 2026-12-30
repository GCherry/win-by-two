import type { Hono } from 'hono';
import type { PelotonConnectResponse, SyncTriggerMode } from '@wb2/core/types';
import { maybeRunPostSyncAutoBackup } from '../backup/engine.js';
import { classifyPelotonError, PelotonSyncError } from '../peloton/errors.js';
import {
  connectPelotonWithPassword,
  connectPelotonWithToken,
  disconnectPeloton,
  getPelotonConnectionStatus,
} from '../peloton/oauth.js';
import { syncPeloton } from '../peloton/sync.js';
import { readOptionalJsonObject } from '../shared/http-errors.js';
import type { AppRouteContext } from './context.js';

function pelotonErrorStatus(err: PelotonSyncError): 400 | 401 | 403 | 429 | 502 {
  if (err.status === 400 || err.status === 401 || err.status === 403 || err.status === 429) {
    return err.status;
  }
  if (err.code === 'rate_limited') return 429;
  if (err.code === 'invalid_credentials' || err.code === 'token_expired' || err.code === 'auth_revoked') {
    return 401;
  }
  if (err.code === 'mfa_required') return 403;
  return 502;
}

export function registerPelotonRoutes(app: Hono, ctx: AppRouteContext): void {
  const { dbHandle, env, resolvePelotonConfig, getNow, fetchFn, sleep } = ctx;

  app.get('/api/peloton/status', (c) => {
    const status = getPelotonConnectionStatus(dbHandle.db, { nowMs: getNow().getTime() });
    return c.json(status);
  });

  app.post('/auth/peloton/connect', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    const body = bodyResult.data;
    if (!body) {
      return c.json({ error: 'Connection payload must be a JSON object.' }, 400);
    }

    const mode = body.mode;
    const pelotonConfig = resolvePelotonConfig();
    try {
      let status;
      if (mode === 'password') {
        const username = typeof body.username === 'string' ? body.username : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!username.trim() || !password) {
          return c.json({ error: 'Email/username and password are required.', code: 'invalid_credentials' }, 400);
        }
        status = await connectPelotonWithPassword(
          dbHandle.db,
          pelotonConfig,
          { username, password },
          { fetchFn, now: getNow },
        );
      } else if (mode === 'token') {
        const token = typeof body.token === 'string' ? body.token : '';
        const tokenKind = body.tokenKind;
        if (tokenKind !== 'refresh_token' && tokenKind !== 'access_token') {
          return c.json({ error: 'tokenKind must be "refresh_token" or "access_token".' }, 400);
        }
        if (!token.trim()) {
          return c.json({ error: 'Paste a non-empty Peloton token.', code: 'token_expired' }, 400);
        }
        status = await connectPelotonWithToken(
          dbHandle.db,
          pelotonConfig,
          { token, tokenKind },
          { fetchFn, now: getNow },
        );
      } else {
        return c.json({ error: 'mode must be "password" or "token".' }, 400);
      }

      const payload: PelotonConnectResponse = { status };
      return c.json(payload);
    } catch (err) {
      const classified = classifyPelotonError(err);
      return c.json(
        {
          error: classified.userMessage,
          code: classified.code,
          status: getPelotonConnectionStatus(dbHandle.db, { nowMs: getNow().getTime() }),
        },
        pelotonErrorStatus(classified),
      );
    }
  });

  app.post('/auth/peloton/disconnect', async (c) => {
    const pelotonConfig = resolvePelotonConfig();
    const status = await disconnectPeloton(dbHandle.db, pelotonConfig, {
      fetchFn,
      now: getNow,
    });
    return c.json(status);
  });

  app.post('/api/sync/peloton', async (c) => {
    const bodyResult = await readOptionalJsonObject(c);
    if (!bodyResult.ok) {
      return c.json({ error: bodyResult.error }, bodyResult.status);
    }
    let mode: SyncTriggerMode = 'default';
    if (bodyResult.data && bodyResult.data.mode !== undefined) {
      const rawMode = bodyResult.data.mode;
      if (rawMode !== 'default' && rawMode !== 'full') {
        return c.json({ error: 'mode must be "default" or "full".' }, 400);
      }
      mode = rawMode;
    }

    const pelotonConfig = resolvePelotonConfig();
    try {
      const result = await syncPeloton(dbHandle.db, pelotonConfig, {
        mode,
        fetchFn,
        now: getNow,
        sleep,
      });
      await maybeRunPostSyncAutoBackup(dbHandle, { env, now: getNow });
      return c.json(result);
    } catch (err) {
      const classified = classifyPelotonError(err);
      return c.json(
        {
          error: classified.userMessage,
          code: classified.code,
          status: getPelotonConnectionStatus(dbHandle.db, { nowMs: getNow().getTime() }),
        },
        pelotonErrorStatus(classified),
      );
    }
  });
}
