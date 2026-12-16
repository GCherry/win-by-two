import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT ?? 8765);

const app = createApp();

serve(
  {
    fetch: app.fetch,
    hostname: HOST,
    port: PORT,
  },
  (info) => {
    console.log(`wb2-server listening on http://${HOST}:${info.port}`);
  },
);
