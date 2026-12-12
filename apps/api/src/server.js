import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP_ROLE_BOSS_OPTIONS, createKnex } from '@inspecthub/core';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createSessionStore } from './middleware/session.js';

const config = loadConfig();
const knex = createKnex(config.databaseUrl);
const sessionPool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
const sessionStore = createSessionStore(sessionPool);

// The API only enqueues jobs (the CSV upload), so it doesn't supervise or schedule.
// Starting it checks that db:setup has installed the current pg-boss schema.
const boss = new PgBoss({
  connectionString: config.databaseUrl,
  ...APP_ROLE_BOSS_OPTIONS,
  supervise: false,
  schedule: false,
});
boss.on('error', (error) => console.error('pg-boss error', error));
await boss.start();

// The built SPA, when there is one: the image always has it; `npm start` without a build serves
// the API alone, and the Vite dev server is used for the UI.
const webDir = fileURLToPath(new URL('../../web/dist', import.meta.url));

const app = createApp({
  knex,
  sessionStore,
  boss,
  config,
  webDir: existsSync(webDir) ? webDir : undefined,
});
const server = app.listen(config.port);

async function shutdown() {
  server.close();
  await sessionStore.close();
  await boss.stop();
  await Promise.all([knex.destroy(), sessionPool.end()]);
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
