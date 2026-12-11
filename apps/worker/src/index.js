import { APP_ROLE_BOSS_OPTIONS, JOBS, createKnex } from '@inspecthub/core';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { loadConfig } from './config.js';
import { importFailHandler } from './handlers/importFail.js';
import { importProcessHandler } from './handlers/importProcess.js';
import { importSweepHandler } from './handlers/importSweep.js';

// The worker: pg-boss as the app role, with migrate and reindex off (docs/DATA_MODEL.md §2). It
// supervises the queues (expiring jobs whose worker died, so they're retried) and runs schedules.

const config = loadConfig();
const log = pino({ level: config.logLevel });
const knex = createKnex(config.databaseUrl);
const boss = new PgBoss({
  connectionString: config.databaseUrl,
  ...APP_ROLE_BOSS_OPTIONS,
  supervise: true,
  schedule: true,
});
boss.on('error', (error) => log.error({ err: error }, 'pg-boss error'));

await boss.start();
await boss.work(JOBS.importProcess, { batchSize: 1 }, importProcessHandler({ knex, log }));
await boss.work(
  JOBS.importFail,
  { batchSize: 1, includeMetadata: true },
  importFailHandler({ knex, log }),
);
await boss.work(JOBS.importSweep, importSweepHandler({ knex, boss, log }));
// Writes one row in pgboss.schedule; pg-boss sends the job each minute.
await boss.schedule(JOBS.importSweep, '* * * * *');
log.info('worker started');

// On SIGTERM, stop taking jobs and let the current one finish its chunk; a job cut short is
// retried and resumes from its committed chunks.
async function shutdown(signal) {
  log.info({ signal }, 'worker stopping');
  await boss.stop({ graceful: true, timeout: 30_000 });
  await knex.destroy();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
