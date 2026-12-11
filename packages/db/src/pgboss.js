import { JOBS, QUEUE_OPTIONS } from '@inspecthub/core';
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
 * Creates or upgrades the pgboss schema as the owner, creates the queues, and grants the app role
 * access. Safe to run again: pg-boss skips migrations already applied, creating an existing queue
 * does nothing, and the grants are idempotent.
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
    for (const name of Object.values(JOBS)) {
      await boss.createQueue(name, QUEUE_OPTIONS[name]);
    }
  } finally {
    await boss.stop({ graceful: false });
  }
  await knex.raw(GRANTS);
}
