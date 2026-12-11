import { fileURLToPath } from 'node:url';
import knexFactory from 'knex';
import { testOwnerUrl } from './env.js';

const migrationsDirectory = fileURLToPath(new URL('../packages/db/migrations', import.meta.url));

// Drops everything the owner role owns in db-test, then applies every migration as the owner, so
// each run starts from exactly the schema the migrations define. The owner cannot drop the
// database, but it can drop its own objects; dropping a table does not fire the audit log's
// append-only triggers.
async function resetDatabase() {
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

// Every integration project (core, api, db) lists this file as its global setup, so the unit
// project needs no database. Vitest runs global setups in its main process, so the promise kept on
// globalThis makes the reset happen once per run, however many projects start at the same time.
export default function setup() {
  globalThis.inspecthubTestDatabaseReset ??= resetDatabase();
  return globalThis.inspecthubTestDatabaseReset;
}
