// The pg-boss queues (docs/STRUCTURE.md §4). They are created only by db:setup, as the owner,
// because creating a queue needs DDL rights the app role doesn't have (docs/DATA_MODEL.md §2).
export const JOBS = Object.freeze({
  importProcess: 'import.process',
  importSweep: 'import.sweep',
});

// Options each queue is created with. import.process retries 3 times with exponential backoff;
// a failed sweep isn't retried, because the next one runs a minute later.
export const QUEUE_OPTIONS = Object.freeze({
  [JOBS.importProcess]: { retryLimit: 3, retryBackoff: true },
  [JOBS.importSweep]: { retryLimit: 0 },
});

// How the API and the worker start pg-boss as the app role: never migrate (DDL), and never
// rebuild indexes (REINDEX needs ownership). Detecting index bloat still runs where supervising.
export const APP_ROLE_BOSS_OPTIONS = Object.freeze({ migrate: false, reindex: false });

/**
 * Queues the processing of one import. The import's ID is the singleton key, so pg-boss keeps at
 * most one job per import waiting or running. The tenant travels in the job, never in the file
 * (EC-TEN-5).
 */
export function enqueueImport(boss, { tenantId, importId }) {
  return boss.send(JOBS.importProcess, { tenantId, importId }, { singletonKey: importId });
}
