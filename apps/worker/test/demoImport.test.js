import { readFileSync } from 'node:fs';
import { imports } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { processImport } from '../src/handlers/importProcess.js';
import { createImportScene } from './helpers.js';

// The demo CSV that ships with the seed data, through the real upload service and the handler.
const demoCsv = readFileSync(
  new URL('../../../packages/db/fixtures/demo-import.csv', import.meta.url),
);

let scene;

beforeAll(async () => {
  scene = await createImportScene();
});

afterAll(() => scene.close());

describe('the demo CSV', () => {
  let importId;

  it('creates the good rows and explains every bad one (EC-BLK-4, EC-BLK-6, EC-BLK-7)', async () => {
    importId = await scene.upload(demoCsv, { fileName: 'demo-import.csv' });
    expect(await processImport(scene.deps, scene.job(importId))).toBe('completed');

    expect(await scene.importRow(importId)).toMatchObject({
      status: 'completed',
      totalRows: 9,
      processedRows: 9,
      createdCount: 5,
      failedCount: 4,
      skippedCount: 0,
    });
    const results = await scene.rowResults(importId);
    expect(
      results.map((row) => [row.reference, row.outcome, row.errors?.[0].code ?? null]),
    ).toEqual([
      ['DEMO-001', 'created', null],
      ['DEMO-002', 'created', null],
      ['DEMO-003', 'created', null],
      ['DEMO-004', 'created', null],
      ['DEMO-005', 'failed', 'INVALID_OPTION'],
      ['DEMO-006', 'failed', 'INVALID_DATE'],
      ['DEMO-007', 'failed', 'PARSE_ERROR'],
      ['DEMO-002', 'failed', 'DUPLICATE_REFERENCE'],
      ['DEMO-008', 'created', null],
    ]);
    const reports = await scene.reportsOf(importId);
    expect(reports.find((report) => report.reference === 'DEMO-004').answers).toMatchObject({
      roof_condition: 'poor',
      roof_age_years: 31,
    });
  });

  it('returns the same import when uploaded again, creating nothing (EC-BLK-9, FR-BLK-6)', async () => {
    const actor = {
      id: scene.inspector.id,
      tenantId: scene.tenant.id,
      role: 'inspector',
      requestId: null,
    };
    const again = await imports.accept(
      { knex: scene.knex, boss: { send: async () => null } },
      actor,
      { templateId: scene.template.id, fileName: 'demo-import.csv', content: demoCsv },
    );
    expect(again.existing).toBe(true);
    expect(again.import.id).toBe(importId);
  });

  it('creates only the corrected rows from a fixed file (EC-BLK-10)', async () => {
    const fixed = Buffer.from(
      demoCsv.toString().replace(',awful,', ',good,').replace('01/12/2026', '2026-12-01'),
    );
    const correctedId = await scene.upload(fixed, { fileName: 'demo-import-fixed.csv' });
    await processImport(scene.deps, scene.job(correctedId));
    expect(await scene.importRow(correctedId)).toMatchObject({
      status: 'completed',
      createdCount: 2,
      skippedCount: 5,
      failedCount: 2,
    });
    expect((await scene.reportsOf(correctedId)).map((report) => report.reference)).toEqual([
      'DEMO-005',
      'DEMO-006',
    ]);
  });
});
