import { randomUUID } from 'node:crypto';
import { templates, withTenant } from '@inspecthub/core';
import { propertyInspectionV2Definition } from '@inspecthub/domain/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importCsv } from '../../../test/factories.js';
import { CHUNK_SIZE, processImport } from '../src/handlers/importProcess.js';
import { createImportScene } from './helpers.js';

let scene;

beforeAll(async () => {
  scene = await createImportScene();
});

afterAll(() => scene.close());

// References unique to one test, so every file is new and no row is already imported.
const refs = (count) => {
  const prefix = randomUUID().slice(0, 8);
  return Array.from(
    { length: count },
    (_, index) => `${prefix}-${String(index + 1).padStart(4, '0')}`,
  );
};
const rowsFor = (references, overrides = {}) =>
  references.map((reference) => ({ reference, ...(overrides[reference] ?? {}) }));

const run = (importId, hooks) => processImport(scene.deps, scene.job(importId), hooks);

describe('processing an import (FR-BLK-3, FR-BLK-5)', () => {
  it('creates submitted reports for valid rows and lists every failed row (EC-BLK-4, A-15, A-16)', async () => {
    const [a, b, c, d] = refs(4);
    const importId = await scene.upload(
      importCsv(rowsFor([a, b, c, d], { [c]: { roof_condition: 'awful' } })),
    );

    expect(await run(importId)).toBe('completed');

    expect(await scene.importRow(importId)).toMatchObject({
      status: 'completed',
      totalRows: 4,
      processedRows: 4,
      createdCount: 3,
      failedCount: 1,
      skippedCount: 0,
      error: null,
      startedAt: expect.any(Date),
      finishedAt: expect.any(Date),
    });
    const reports = await scene.reportsOf(importId);
    expect(reports.map((report) => report.reference)).toEqual([a, b, d]);
    for (const report of reports) {
      expect(report).toMatchObject({
        status: 'submitted',
        inspectorId: scene.inspector.id,
        submittedAt: expect.any(Date),
        version: 1,
      });
    }
    const results = await scene.rowResults(importId);
    expect(results.map((row) => [row.rowNumber, row.outcome])).toEqual([
      [1, 'created'],
      [2, 'created'],
      [3, 'failed'],
      [4, 'created'],
    ]);
    expect(results[2]).toMatchObject({
      reference: c,
      reportId: null,
      errors: [{ field: 'roof_condition', code: 'INVALID_OPTION', message: expect.any(String) }],
    });
  });

  it('completes with nothing created when every row is bad (EC-BLK-5)', async () => {
    const references = refs(3);
    const importId = await scene.upload(
      importCsv(
        rowsFor(references, Object.fromEntries(references.map((r) => [r, { roof_type: 'dome' }]))),
      ),
    );
    await run(importId);
    expect(await scene.importRow(importId)).toMatchObject({
      status: 'completed',
      createdCount: 0,
      failedCount: 3,
    });
    expect(await scene.reportsOf(importId)).toEqual([]);
  });

  it('fails a row with the wrong number of values and carries on (EC-BLK-6)', async () => {
    const [a, b] = refs(2);
    const [header, rowA, rowB] = importCsv(rowsFor([a, b]))
      .toString()
      .split('\n');
    const csv = [header, rowA, `${b}-short,only two`, rowB, ''].join('\n');
    const importId = await scene.upload(Buffer.from(csv));
    await run(importId);
    const results = await scene.rowResults(importId);
    expect(results.map((row) => row.outcome)).toEqual(['created', 'failed', 'created']);
    expect(results[1].errors).toEqual([
      {
        field: null,
        code: 'PARSE_ERROR',
        message: expect.stringMatching(/^Line 3: expected \d+ values, found 2\.$/),
      },
    ]);
  });

  it('fails later rows that repeat a reference from earlier in the file (EC-BLK-7)', async () => {
    const [a, b] = refs(2);
    const importId = await scene.upload(importCsv(rowsFor([a, b, a])));
    await run(importId);
    const results = await scene.rowResults(importId);
    expect(results.map((row) => row.outcome)).toEqual(['created', 'created', 'failed']);
    expect(results[2].errors[0]).toMatchObject({ field: 'reference', code: 'DUPLICATE_REFERENCE' });
  });

  it('skips references imported earlier and creates only the rows that failed before (EC-BLK-8, EC-BLK-10)', async () => {
    const [a, b, c] = refs(3);
    const first = await scene.upload(
      importCsv(rowsFor([a, b, c], { [b]: { roof_condition: 'awful' } })),
    );
    await run(first);

    const corrected = await scene.upload(importCsv(rowsFor([a, b, c])), { fileName: 'fixed.csv' });
    await run(corrected);
    expect(await scene.importRow(corrected)).toMatchObject({
      status: 'completed',
      createdCount: 1,
      failedCount: 0,
      skippedCount: 2,
    });
    expect((await scene.reportsOf(corrected)).map((report) => report.reference)).toEqual([b]);
    const skipped = (await scene.rowResults(corrected)).filter((row) => row.outcome === 'skipped');
    expect(skipped.map((row) => [row.reference, row.reportId])).toEqual([
      [a, null],
      [c, null],
    ]);
  });

  it('writes report.created then report.submitted per report, by the uploader, with the import (EC-AUD-3)', async () => {
    const [a] = refs(1);
    const importId = await scene.upload(importCsv(rowsFor([a])));
    await run(importId);
    const [report] = await scene.reportsOf(importId);
    const entries = (await scene.auditOf(importId)).filter((entry) => entry.entityId === report.id);
    expect(entries.map((entry) => [entry.action, entry.actorId, entry.changes])).toEqual([
      ['report.created', scene.inspector.id, null],
      ['report.submitted', scene.inspector.id, { status: { old: 'draft', new: 'submitted' } }],
    ]);
    const completed = (
      await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
        trx('auditLog').where({ entityId: importId, action: 'import.completed' }),
      )
    )[0];
    expect(completed.changes).toEqual({
      created: { old: null, new: 1 },
      failed: { old: null, new: 0 },
      skipped: { old: null, new: 0 },
    });
  });
});

describe('failures and retries', () => {
  const ROWS = CHUNK_SIZE * 2 + 200;

  async function expectExactlyOnce(importId, references) {
    expect(await scene.importRow(importId)).toMatchObject({
      status: 'completed',
      processedRows: references.length,
      createdCount: references.length,
    });
    const reports = await scene.reportsOf(importId);
    expect(reports.map((report) => report.reference)).toEqual(references);
    const entries = await scene.auditOf(importId);
    expect(entries.filter((entry) => entry.action === 'report.created')).toHaveLength(
      references.length,
    );
    expect(entries.filter((entry) => entry.action === 'report.submitted')).toHaveLength(
      references.length,
    );
  }

  it('resumes after a run that stopped between chunks, counting each row once (EC-BLK-11)', async () => {
    const references = refs(ROWS);
    const importId = await scene.upload(importCsv(rowsFor(references)));
    const crash = new Error('worker stopped after chunk 2');
    await expect(
      run(importId, {
        afterChunk: ({ chunk }) => {
          if (chunk === 2) throw crash;
        },
      }),
    ).rejects.toBe(crash);
    expect(await scene.importRow(importId)).toMatchObject({
      status: 'running',
      processedRows: CHUNK_SIZE * 2,
    });

    expect(await run(importId)).toBe('completed');
    await expectExactlyOnce(importId, references);
  });

  it('rolls back a chunk that fails in the middle, and the retry redoes all of it (EC-BLK-11)', async () => {
    const references = refs(ROWS);
    const importId = await scene.upload(importCsv(rowsFor(references)));
    const inChunkTwo = references[CHUNK_SIZE + 100];

    await scene.withFailingReference(inChunkTwo, () =>
      expect(run(importId)).rejects.toThrow(/insert failed on purpose/),
    );
    expect(await scene.importRow(importId)).toMatchObject({
      status: 'running',
      processedRows: CHUNK_SIZE,
      createdCount: CHUNK_SIZE,
    });
    expect(await scene.reportsOf(importId)).toHaveLength(CHUNK_SIZE);
    expect(await scene.rowResults(importId)).toHaveLength(CHUNK_SIZE);

    await run(importId);
    await expectExactlyOnce(importId, references);
  });

  it('lets two runs at once create every report once and count every row once (EC-BLK-12)', async () => {
    const references = refs(ROWS);
    const importId = await scene.upload(importCsv(rowsFor(references)));
    const outcomes = await Promise.all([run(importId), run(importId)]);
    expect(outcomes).toContain('completed');

    await expectExactlyOnce(importId, references);
    const completedEntries = await withTenant(
      scene.knex,
      { tenantId: scene.tenant.id },
      ({ trx }) => trx('auditLog').where({ entityId: importId, action: 'import.completed' }),
    );
    expect(completedEntries).toHaveLength(1);
  });

  it('does nothing for a finished import', async () => {
    const [a] = refs(1);
    const importId = await scene.upload(importCsv(rowsFor([a])));
    await run(importId);
    const before = await scene.auditOf(importId);
    expect(await run(importId)).toBe('nothing');
    expect(await scene.auditOf(importId)).toEqual(before);
  });
});

describe('changes during an import', () => {
  it('keeps validating against the version pinned at upload (EC-BLK-14, A-18)', async () => {
    const [a] = refs(1);
    const importId = await scene.upload(importCsv(rowsFor([a])));
    const actor = { id: scene.admin.id, tenantId: scene.tenant.id, role: 'admin', requestId: null };
    await templates.publishVersion({ knex: scene.knex }, actor, scene.template.id, {
      basedOnVersion: 1,
      definition: propertyInspectionV2Definition,
    });
    await run(importId);
    const [report] = await scene.reportsOf(importId);
    const pinned = await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
      trx('templateVersions').where({ id: report.templateVersionId }).first('version'),
    );
    expect(pinned.version).toBe(1);
  });

  it('finishes when the uploader was removed meanwhile, owned by them (EC-BLK-15)', async () => {
    const [a] = refs(1);
    const importId = await scene.upload(importCsv(rowsFor([a])));
    await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
      trx('users')
        .where({ id: scene.inspector.id })
        .update({ active: false, deactivatedAt: trx.fn.now() }),
    );
    try {
      expect(await run(importId)).toBe('completed');
      const [report] = await scene.reportsOf(importId);
      expect(report.inspectorId).toBe(scene.inspector.id);
    } finally {
      await withTenant(scene.knex, { tenantId: scene.tenant.id }, ({ trx }) =>
        trx('users')
          .where({ id: scene.inspector.id })
          .update({ active: true, deactivatedAt: null }),
      );
    }
  });

  it('takes the tenant from the job and touches nothing in another tenant (EC-TEN-5)', async () => {
    const [a] = refs(1);
    const importId = await scene.upload(importCsv(rowsFor([a])));
    const other = await createImportScene();
    try {
      expect(await processImport(other.deps, other.job(importId))).toBe('nothing');
    } finally {
      await other.close();
    }
    expect(await scene.importRow(importId)).toMatchObject({ status: 'queued', processedRows: 0 });
  });

  it('refuses job data that isn’t a tenant and an import', async () => {
    await expect(processImport(scene.deps, { importId: 'x' })).rejects.toThrow();
  });
});
