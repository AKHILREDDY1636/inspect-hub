import { fileURLToPath } from 'node:url';
import knexFactory from 'knex';
import { testOwnerUrl } from './env.js';

const migrationsDirectory = fileURLToPath(new URL('../../db/migrations', import.meta.url));

// Runs once per test run: drops everything the owner role owns in db-test, then applies every
// migration as the owner, so each run starts from exactly the schema the migrations define.
// The owner cannot drop the database, but it can drop its own objects; dropping a table does not
// fire the audit log's append-only triggers.
export default async function setup() {
  const owner = knexFactory({
    client: 'pg',
    connection: testOwnerUrl,
    migrations: { directory: migrationsDirectory, loadExtensions: ['.js'] },
  });
  try {
    await owner.raw('DROP OWNED BY inspecthub_owner CASCADE');
    await owner.migrate.latest();
  } finally {
    await owner.destroy();
  }
}
