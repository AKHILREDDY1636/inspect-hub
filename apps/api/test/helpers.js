import { createKnex } from '@inspecthub/core';
import pg from 'pg';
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
 * make the database fail on purpose. Call close() in afterAll.
 */
export function createTestApp({ knex = createKnex(testAppUrl) } = {}) {
  const sessionPool = new pg.Pool({ connectionString: testAppUrl, max: 2 });
  const sessionStore = createSessionStore(sessionPool, { pruneIntervalSeconds: false });
  const app = createApp({ knex, sessionStore, config: TEST_CONFIG });
  return {
    app,
    knex,
    async close() {
      await Promise.all([knex.destroy(), sessionPool.end()]);
    },
  };
}
