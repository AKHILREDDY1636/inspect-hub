import { imports } from '@inspecthub/core';
import { z } from 'zod';

// 'import.fail': the dead-letter queue of import.process. pg-boss moves a job here once it has
// used up its retries, whether the handler threw or the worker died (expired or no heartbeat), so
// an import never stays running for ever (EC-BLK-13).

const jobData = z.object({ tenantId: z.uuid(), importId: z.uuid() });

export function importFailHandler({ knex, log }) {
  return async ([job]) => {
    const { tenantId, importId } = jobData.parse(job.data);
    // The last attempt's error stays in the log; the import gets a message fit to show.
    const failed = await imports.fail({ knex }, { tenantId, importId });
    log.error(
      { tenantId, importId, failed, error: job.sourceOutput?.message },
      'import failed after its retries',
    );
  };
}
