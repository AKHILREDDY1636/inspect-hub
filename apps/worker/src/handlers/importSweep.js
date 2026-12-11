import { imports } from '@inspecthub/core';

// 'import.sweep', every minute: queues again imports that stayed queued (docs/DATA_MODEL.md §8.6).
export function importSweepHandler({ knex, boss, log }) {
  return async () => {
    const queued = await imports.sweep({ knex, boss });
    if (queued > 0) log.info({ queued }, 'sweep queued stuck imports');
  };
}
