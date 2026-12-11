import { QUEUE_OPTIONS } from '@inspecthub/core';
import { PgBoss } from 'pg-boss';

// What the app role needs to send, fetch and complete jobs, and nothing else (docs/DATA_MODEL.md
// §2). The default privileges cover tables a later pg-boss upgrade adds, since that upgrade also
// runs here, as the owner.
const GRANTS = `
  GRANT USAGE ON SCHEMA pgboss TO inspecthub_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO inspecthub_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO inspecthub_app;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO inspecthub_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO inspecthub_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
    GRANT USAGE, SELECT ON SEQUENCES TO inspecthub_app;
  ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
    GRANT EXECUTE ON FUNCTIONS TO inspecthub_app;
`;

/**
 * Creates a queue, or brings an existing one's options in line. A queue's policy can't change once
 * it exists, so a queue created with another policy (by an older version of this setup) stops the
 * setup with a message saying how to recreate the local database.
 */
async function ensureQueue(boss, name, { policy, ...options }) {
  const existing = await boss.getQueue(name);
  if (!existing) {
    await boss.createQueue(name, { policy, ...options });
    return;
  }
  if (existing.policy !== policy) {
    throw new Error(
      `The pg-boss queue "${name}" has policy "${existing.policy}", but this version needs ` +
        `"${policy}", and a queue's policy can't be changed. For a local database, recreate it ` +
        'with `docker compose down -v`, then start the stack again.',
    );
  }
  await boss.updateQueue(name, options);
}

/**
 * Creates or upgrades the pgboss schema as the owner, creates the queues, and grants the app role
 * access. Safe to run again: pg-boss skips migrations already applied, existing queues keep their
 * policy and get their other options updated, and the grants are idempotent.
 * @param ownerUrl connection string for inspecthub_owner
 * @param knex a Knex instance connected as the owner, for the grants
 */
export async function setupPgBoss(ownerUrl, knex) {
  const boss = new PgBoss({
    connectionString: ownerUrl,
    migrate: true,
    supervise: false,
    schedule: false,
  });
  await boss.start();
  try {
    for (const [name, options] of Object.entries(QUEUE_OPTIONS)) {
      await ensureQueue(boss, name, options);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
  await knex.raw(GRANTS);
}
