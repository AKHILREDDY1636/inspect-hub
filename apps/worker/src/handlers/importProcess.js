import { imports, readCsv } from '@inspecthub/core';
import { planImportRows } from '@inspecthub/domain';
import { z } from 'zod';

// 'import.process' (docs/STRUCTURE.md §4): processes one import, chunk by chunk. Each step is a
// core service call in its own transaction; this handler only coordinates them.

export const CHUNK_SIZE = 500;

// The tenant travels in the job, never in the file (EC-TEN-5).
const jobData = z.object({ tenantId: z.uuid(), importId: z.uuid() });

/**
 * Processes one import, resuming after any rows that already have a result (EC-BLK-11).
 * Errors are rethrown, so pg-boss retries the job with backoff.
 * @param deps { knex, log }
 * @param hooks.afterChunk called after each committed chunk with { chunk, counts }, so tests can
 *        fail a run partway through
 * → 'completed' | 'stopped' (another run finished it first) | 'nothing' (finished already, or not
 *   in the job's tenant)
 */
export async function processImport({ knex, log }, data, { afterChunk } = {}) {
  const job = jobData.parse(data);
  const started = await imports.start({ knex }, job);
  if (!started) {
    log.info(job, 'import has nothing to process');
    return 'nothing';
  }

  const { headers, rows } = readCsv(started.content);
  const pending = planImportRows(started.definition, headers, rows).filter(
    (row) => !started.processed.has(row.rowNumber),
  );
  for (let start = 0, chunk = 1; start < pending.length; start += CHUNK_SIZE, chunk += 1) {
    const result = await imports.commitChunk(
      { knex },
      started.import,
      pending.slice(start, start + CHUNK_SIZE),
    );
    if (result.stopped) return 'stopped';
    await afterChunk?.({ chunk, counts: result.counts });
  }
  await imports.finish({ knex }, started.import);
  log.info(job, 'import completed');
  return 'completed';
}

/** The pg-boss handler: one job per fetch. */
export function importProcessHandler(deps, hooks) {
  return async ([job]) => processImport(deps, job.data, hooks);
}
