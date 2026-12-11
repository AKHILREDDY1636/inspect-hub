// The pg-boss queues (docs/STRUCTURE.md §4). They are created only by db:setup, as the owner,
// because creating a queue needs DDL rights the app role doesn't have (docs/DATA_MODEL.md §2).
export const JOBS = Object.freeze({
  importProcess: 'import.process',
  importFail: 'import.fail',
  importSweep: 'import.sweep',
});

// Each queue's options, in creation order: a dead-letter queue must exist before the queue that
// names it. `policy` can't change once a queue exists; the rest is brought in line on every setup.
//   import.process: one job per import waiting or running at a time (policy 'exclusive', with the
//     import as singleton key); 3 retries with exponential backoff; a job whose worker stops
//     sending heartbeats for 30 s, or that runs 10 minutes, is failed and retried; when retries
//     run out, the job moves to import.fail, which marks the import failed (EC-BLK-13).
//   import.fail: retried, so a brief outage can't leave an import running for ever.
//   import.sweep: not retried; the next one runs a minute later.
export const QUEUE_OPTIONS = Object.freeze({
  [JOBS.importFail]: { policy: 'standard', retryLimit: 5, retryBackoff: true },
  [JOBS.importProcess]: {
    policy: 'exclusive',
    retryLimit: 3,
    retryBackoff: true,
    expireInSeconds: 600,
    heartbeatSeconds: 30,
    deadLetter: JOBS.importFail,
  },
  [JOBS.importSweep]: { policy: 'standard', retryLimit: 0 },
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
