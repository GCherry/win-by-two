import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createDb } from './db/client.js';
import { loadDotEnvIntoProcessEnv } from './shared/env.js';

loadDotEnvIntoProcessEnv();

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8765);

const dbHandle = createDb();
const app = createApp({ dbHandle });

const server = serve(
  {
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  },
  (info) => {
    console.log(`wb2-server listening on http://${HOST}:${info.port} (db: ${dbHandle.dbPath})`);
  },
);

function shutdown() {
  server.close(() => {
    dbHandle.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
