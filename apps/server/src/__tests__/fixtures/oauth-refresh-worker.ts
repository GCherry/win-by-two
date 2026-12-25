import { createDb } from '../../db/client.js';
import { loadFitbodOAuthConfig } from '../../fitbod/config.js';
import { getValidFitbodAccessToken } from '../../fitbod/oauth.js';
import { loadGoogleOAuthConfig } from '../../google/config.js';
import { getValidGoogleAccessToken } from '../../google/oauth.js';

interface WorkerPayload {
  dbPath: string;
  source: 'fitbod' | 'google-health';
  tokenUri: string;
  nowIso: string;
}

const rawArg = process.argv[2];
if (!rawArg) {
  throw new Error('Missing JSON payload argument');
}

const payload = JSON.parse(rawArg) as WorkerPayload;
const handle = createDb(payload.dbPath);

try {
  let accessToken: string;
  if (payload.source === 'fitbod') {
    const config = loadFitbodOAuthConfig({
      explicitConfig: {
        authUri: 'https://auth.fitbod.me/oauth/authorize',
        tokenUri: payload.tokenUri,
        allowInsecureLocalEndpoints: true,
      },
    });
    accessToken = await getValidFitbodAccessToken(handle.db, config, {
      now: () => new Date(payload.nowIso),
    });
  } else {
    const config = loadGoogleOAuthConfig({
      explicitConfig: {
        clientId: 'test-client-id.apps.googleusercontent.com',
        clientSecret: 'test-client-secret',
        authUri: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUri: payload.tokenUri,
        allowInsecureLocalEndpoints: true,
      },
    });
    if (!config) {
      throw new Error('Failed to build test Google OAuth config');
    }
    accessToken = await getValidGoogleAccessToken(handle.db, config, {
      now: () => new Date(payload.nowIso),
    });
  }

  process.stdout.write(`${JSON.stringify({ accessToken })}\n`);
} finally {
  handle.close();
}
