import { createKnex } from '@inspecthub/core';
import knexFactory from 'knex';
import knexConfig from '../knexfile.js';
import { setupPgBoss } from './pgboss.js';
import { seed } from './seed.js';

/**
 * npm run db:setup, as the owner (docs/STRUCTURE.md §6): migrations, then the pg-boss schema,
 * queues and grants, then the demo seed. What the one-shot `migrate` container runs before the
 * API starts. Every step is safe to run again, so a second run changes nothing.
 * @param hooks passed to the seed, for tests
 */
export async function setup(ownerUrl, hooks) {
  const migrator = knexFactory({ ...knexConfig, connection: ownerUrl });
  const owner = createKnex(ownerUrl, { poolMax: 2 });
  try {
    await migrator.migrate.latest();
    await setupPgBoss(ownerUrl, owner);
    return await seed(owner, hooks);
  } finally {
    await Promise.all([migrator.destroy(), owner.destroy()]);
  }
}

if (import.meta.main) {
  const result = await setup(knexConfig.connection);
  console.log(
    result.seeded ? 'db:setup: done, demo data seeded' : 'db:setup: done, nothing to seed',
  );
}
