import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { removeServerPidFile, writeServerPidFile } from './backup/restore.js';
import { createDb } from './db/client.js';
import { loadDotEnvIntoProcessEnv } from './shared/env.js';

loadDotEnvIntoProcessEnv();

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8765);

const dbHandle = createDb();
const app = createApp({ dbHandle });
let pidFileWritten = false;
let shuttingDown = false;

function cleanupPid() {
  if (!pidFileWritten) {
    return;
  }
  pidFileWritten = false;
  removeServerPidFile(dbHandle.dbPath, process.pid);
}

const server = serve(
  {
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  },
  (info) => {
    writeServerPidFile(dbHandle.dbPath);
    pidFileWritten = true;
    console.log(`wb2-server listening on http://${HOST}:${info.port} (db: ${dbHandle.dbPath})`);
  },
);

function shutdown() {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  server.close(() => {
    dbHandle.close();
    cleanupPid();
    process.exit(0);
  });
}

process.on('exit', cleanupPid);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
