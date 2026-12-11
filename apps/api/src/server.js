import { createKnex } from '@inspecthub/core';
import pg from 'pg';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createSessionStore } from './middleware/session.js';

const config = loadConfig();
const knex = createKnex(config.databaseUrl);
const sessionPool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
const sessionStore = createSessionStore(sessionPool);

const app = createApp({ knex, sessionStore, config });
const server = app.listen(config.port);

async function shutdown() {
  server.close();
  await sessionStore.close();
  await Promise.all([knex.destroy(), sessionPool.end()]);
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
