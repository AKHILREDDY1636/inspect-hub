import connectPgSimple from 'connect-pg-simple';
import session from 'express-session';

const PgStore = connectPgSimple(session);

export const SESSION_COOKIE = 'ih.sid';
const IDLE_TIMEOUT_MS = 8 * 60 * 60 * 1000;

/**
 * Sessions live in the `session` table, created by a migration (docs/DATA_MODEL.md §5.6). The
 * table is not tenant-scoped, because it is read to find the tenant. `pruneIntervalSeconds: false`
 * turns off the background pruning, for tests.
 */
export function createSessionStore(pool, { pruneIntervalSeconds = 15 * 60 } = {}) {
  return new PgStore({
    pool,
    tableName: 'session',
    createTableIfMissing: false,
    pruneSessionInterval: pruneIntervalSeconds,
  });
}

/**
 * The session holds only { userId, tenantId }. The user's role is re-read on every request
 * (loadUser), never taken from the session (A-22). The cookie expires after 8 hours without a
 * request.
 */
export function sessionMiddleware({ store, secret, cookieSecure }) {
  return session({
    name: SESSION_COOKIE,
    store,
    secret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: cookieSecure, maxAge: IDLE_TIMEOUT_MS },
  });
}
