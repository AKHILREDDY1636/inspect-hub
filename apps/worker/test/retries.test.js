import { randomUUID } from 'node:crypto';
import { APP_ROLE_BOSS_OPTIONS, JOBS, imports, withTenant } from '@inspecthub/core';
import { PgBoss } from 'pg-boss';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testAppUrl, testOwnerUrl } from '../../../test/env.js';
import { importCsv } from '../../../test/factories.js';
import { importFailHandler } from '../src/handlers/importFail.js';
import { CHUNK_SIZE, importProcessHandler, processImport } from '../src/handlers/importProcess.js';
import { createImportScene, silentLog } from './helpers.js';

let scene;
let boss;

const refs = (count) => {
  const prefix = randomUUID().slice(0, 8);
  return Array.from(
    { length: count },
    (_, index) => `${prefix}-${String(index + 1).padStart(4, '0')}`,
  );
};
const importCsvFor = (references) => importCsv(references.map((reference) => ({ reference })));

beforeAll(async () => {
  scene = await createImportScene();
  boss = new PgBoss({
    connectionString: testAppUrl,
    ...APP_ROLE_BOSS_OPTIONS,
    supervise: false,
    schedule: false,
  });
  await boss.start();
});

afterAll(async () => {
  await boss.stop({ graceful: false });
  await scene.close();
});

async function eventually(check, { timeoutMs = 20_000 } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

describe('a job that keeps failing (EC-BLK-13)', () => {
  it('is retried, then dead-lettered, and the import is marked failed with its error', async () => {
    // The real handlers on a pair of queues of this test's own, so no other test's job is taken.
    const suffix = randomUUID().slice(0, 8);
    const processQueue = `test.process.${suffix}`;
    const failQueue = `test.fail.${suffix}`;
    const owner = new PgBoss({ connectionString: testOwnerUrl, supervise: false, schedule: false });
    await owner.start();
    await owner.createQueue(failQueue);
    await owner.createQueue(processQueue, {
      policy: 'exclusive',
      retryLimit: 1,
      retryDelay: 0,
      deadLetter: failQueue,
    });
    await owner.stop({ graceful: false });

    const references = refs(CHUNK_SIZE + 100);
    const importId = await scene.upload(importCsvFor(references));
    const deps = { knex: scene.knex, log: silentLog };
    await boss.work(
      processQueue,
      { batchSize: 1, pollingIntervalSeconds: 0.5 },
      importProcessHandler(deps),
    );
    await boss.work(
      failQueue,
      { batchSize: 1, includeMetadata: true, pollingIntervalSeconds: 0.5 },
      importFailHandler(deps),
    );

    await scene.withFailingReference(references[CHUNK_SIZE + 10], async () => {
      await boss.send(processQueue, scene.job(importId), { singletonKey: importId });
      await eventually(async () => (await scene.importRow(importId)).status === 'failed');
    });
    await boss.offWork(processQueue);
    await boss.offWork(failQueue);

    expect(await scene.importRow(importId)).toMatchObject({
      status: 'failed',
      // The cause (here, an SQL error) is logged, never shown: no SQL reaches the client.
      error: imports.IMPORT_FAILED_MESSAGE,
      finishedAt: expect.any(Date),
      processedRows: CHUNK_SIZE,
      createdCount: CHUNK_SIZE,
    });
    expect(await scene.reportsOf(importId)).toHaveLength(CHUNK_SIZE);
    const failedEntries = await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
      trx('auditLog').where({ entityId: importId, action: 'import.failed' }),
    );
    expect(failedEntries).toHaveLength(1);
    expect(failedEntries[0].actorId).toBe(scene.inspector.id);
  });
});

describe('imports.fail', () => {
  it('fails an import once, keeping the rows already created', async () => {
    const references = refs(CHUNK_SIZE + 10);
    const importId = await scene.upload(importCsvFor(references));
    await expect(
      processImport(scene.deps, scene.job(importId), {
        afterChunk: () => {
          throw new Error('stopped');
        },
      }),
    ).rejects.toThrow('stopped');

    const job = scene.job(importId);
    expect(await imports.fail({ knex: scene.knex }, job)).toBe(true);
    expect(await imports.fail({ knex: scene.knex }, job)).toBe(false);
    expect(await scene.importRow(importId)).toMatchObject({
      status: 'failed',
      error: imports.IMPORT_FAILED_MESSAGE,
      createdCount: CHUNK_SIZE,
    });
  });

  it('leaves a completed import alone', async () => {
    const importId = await scene.upload(importCsvFor(refs(1)));
    await processImport(scene.deps, scene.job(importId));
    expect(await imports.fail({ knex: scene.knex }, scene.job(importId))).toBe(false);
    expect((await scene.importRow(importId)).status).toBe('completed');
  });
});

describe('the sweep (DATA_MODEL.md §8.6)', () => {
  const jobsFor = (importId) =>
    scene.knex.raw('select id from pgboss.job where name = ? and singleton_key = ?', [
      JOBS.importProcess,
      importId,
    ]);

  it('queues an import left queued for over two minutes, once, and leaves fresh ones alone', async () => {
    const stuck = await scene.upload(importCsvFor(refs(1)));
    const fresh = await scene.upload(importCsvFor(refs(1)));
    await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
      trx('imports')
        .where({ id: stuck })
        .update({ createdAt: trx.raw("now() - interval '3 minutes'") }),
    );

    await imports.sweep({ knex: scene.knex, boss });
    await imports.sweep({ knex: scene.knex, boss });

    expect((await jobsFor(stuck)).rows).toHaveLength(1);
    expect((await jobsFor(fresh)).rows).toHaveLength(0);
  });
});
