import { APP_ROLE_BOSS_OPTIONS, createKnex } from '@inspecthub/core';
import pg from 'pg';
import { PgBoss } from 'pg-boss';
import { createApp } from '../src/app.js';
import { createSessionStore } from '../src/middleware/session.js';
import { testAppUrl } from '../../../test/env.js';

// A fixed value for tests only; the real secret comes from the environment (config.js).
const TEST_CONFIG = Object.freeze({
  sessionSecret: 'test-only-session-secret-0123456789abcdef',
  cookieSecure: false,
  logLevel: 'silent',
});

/** Every change request from the SPA carries this header (docs/API.md §1). */
export const CSRF = Object.freeze({ 'X-Requested-With': 'InspectHub' });

/**
 * The real app on the db-test database, connected as the app role. `knex` may be replaced, to
 * make the database fail on purpose. With `queue: true`, it also gets a started pg-boss (app role,
 * enqueue only) and `ready` resolves once it has started. `webDir` serves a built SPA from that
 * folder. Call close() in afterAll.
 */
export function createTestApp({ knex = createKnex(testAppUrl), queue = false, webDir } = {}) {
  const sessionPool = new pg.Pool({ connectionString: testAppUrl, max: 2 });
  const sessionStore = createSessionStore(sessionPool, { pruneIntervalSeconds: false });
  const boss = queue
    ? new PgBoss({
        connectionString: testAppUrl,
        ...APP_ROLE_BOSS_OPTIONS,
        supervise: false,
        schedule: false,
      })
    : null;
  const app = createApp({ knex, sessionStore, boss, config: TEST_CONFIG, webDir });
  return {
    app,
    knex,
    boss,
    ready: boss ? boss.start() : Promise.resolve(),
    async close() {
      await boss?.stop({ graceful: false });
      await Promise.all([knex.destroy(), sessionPool.end()]);
    },
  };
}
