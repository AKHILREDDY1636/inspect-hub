import { randomUUID } from 'node:crypto';
import { withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  IMPORT_COLUMNS,
  createTemplate,
  createTestTenant,
  createUser,
  importCsv,
  signIn,
  upload,
} from './factories.js';

const harness = createTestApp({ queue: true });
const { app, knex } = harness;

let tenant;
let template;
let otherTemplate;
let foreignTemplate;
const users = {};
const agents = {};

const uniqueRows = (count = 2) =>
  Array.from({ length: count }, () => ({ reference: `INS-${randomUUID().slice(0, 8)}` }));

function jobsFor(importId) {
  return knex.raw(
    `select data, singleton_key from pgboss.job where name = ? and singleton_key = ?`,
    ['import.process', importId],
  );
}

function importAuditCount() {
  return withTenant(knex, { tenantId: tenant.id }, async ({ trx }) =>
    Number((await trx('auditLog').where({ entityType: 'import' }).count({ n: '*' }).first()).n),
  );
}

function importCount() {
  return withTenant(knex, { tenantId: tenant.id }, async ({ trx }) =>
    Number((await trx('imports').count({ n: '*' }).first()).n),
  );
}

beforeAll(async () => {
  await harness.ready;
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  otherTemplate = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector', displayName: 'Ana' });
  users.otherInspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);

  const foreign = await createTestTenant();
  foreignTemplate = await createTemplate(
    knex,
    foreign.id,
    await createUser(knex, foreign.id, { role: 'admin' }),
  );
});

afterAll(() => harness.close());

describe('POST /api/imports (FR-BLK-1, FR-BLK-3)', () => {
  it('stores the import pinned to the latest version, records import.created and queues one job', async () => {
    const res = await upload(
      agents.inspector,
      template.id,
      importCsv(uniqueRows(3)),
      'december.csv',
    );
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ importId: expect.any(String), status: 'queued', totalRows: 3 });

    const detail = await agents.inspector.get(`/api/imports/${res.body.importId}`);
    expect(detail.body).toMatchObject({
      fileName: 'december.csv',
      status: 'queued',
      template: { id: template.id, name: 'Property inspection' },
      templateVersion: 1,
      uploadedBy: { id: users.inspector.id, displayName: 'Ana' },
      totalRows: 3,
      processedRows: 0,
      createdCount: 0,
      failedCount: 0,
      skippedCount: 0,
      error: null,
      startedAt: null,
      finishedAt: null,
    });

    const entries = await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
      trx('auditLog').where({ entityId: res.body.importId }).select('actorId', 'action', 'changes'),
    );
    expect(entries).toEqual([
      {
        actorId: users.inspector.id,
        action: 'import.created',
        changes: {
          file_name: { old: null, new: 'december.csv' },
          total_rows: { old: null, new: 3 },
          template_version: { old: null, new: 1 },
        },
      },
    ]);

    const { rows } = await jobsFor(res.body.importId);
    expect(rows).toEqual([
      {
        data: { tenantId: tenant.id, importId: res.body.importId },
        singletonKey: res.body.importId,
      },
    ]);
  });

  it('accepts a BOM, CRLF line endings, padded header names and blank lines (EC-BLK-2)', async () => {
    const csv = importCsv(uniqueRows(2), {
      columns: IMPORT_COLUMNS.map((column, index) => (index === 0 ? ' Reference ' : column)),
      eol: '\r\n',
    });
    const padded = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), csv, Buffer.from('\r\n\r\n')]);
    const res = await upload(agents.inspector, template.id, padded);
    expect(res.status).toBe(202);
    expect(res.body.totalRows).toBe(2);
  });
});

describe('the same file twice (A-17, EC-BLK-9, FR-BLK-6)', () => {
  it('returns the first import, with no new job or audit entry', async () => {
    const csv = importCsv(uniqueRows());
    const first = await upload(agents.inspector, template.id, csv);
    const auditBefore = await importAuditCount();

    const second = await upload(agents.inspector, template.id, csv, 'renamed.csv');
    expect(second.status).toBe(200);
    expect(second.body).toEqual({
      importId: first.body.importId,
      status: expect.any(String),
      totalRows: 2,
      existingImport: true,
    });
    expect((await jobsFor(first.body.importId)).rows).toHaveLength(1);
    expect(await importAuditCount()).toBe(auditBefore);
  });

  it('creates one import when both uploads arrive at once', async () => {
    const csv = importCsv(uniqueRows());
    const before = await importCount();
    const results = await Promise.all([
      upload(agents.inspector, template.id, csv),
      upload(agents.inspector, template.id, csv),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 202]);
    expect(results[0].body.importId).toBe(results[1].body.importId);
    expect(await importCount()).toBe(before + 1);
    expect((await jobsFor(results[0].body.importId)).rows).toHaveLength(1);
  });

  it('starts a new import for the same file on another template', async () => {
    const csv = importCsv(uniqueRows());
    const first = await upload(agents.inspector, template.id, csv);
    const second = await upload(agents.inspector, otherTemplate.id, csv);
    expect(second.status).toBe(202);
    expect(second.body.importId).not.toBe(first.body.importId);
  });

  it('accepts the file again once its import has failed (EC-BLK-13)', async () => {
    const csv = importCsv(uniqueRows());
    const first = await upload(agents.inspector, template.id, csv);
    await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
      trx('imports')
        .where({ id: first.body.importId })
        .update({ status: 'failed', error: 'Gave up', finishedAt: trx.fn.now() }),
    );
    const again = await upload(agents.inspector, template.id, csv);
    expect(again.status).toBe(202);
    expect(again.body.importId).not.toBe(first.body.importId);
  });
});

describe('files refused before any import exists', () => {
  async function expectRefused(content, status, code) {
    const before = await importCount();
    const res = await upload(agents.inspector, template.id, content);
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(code);
    expect(await importCount()).toBe(before);
    return res;
  }

  it('lists every header problem with 422 INVALID_CSV_HEADER (EC-BLK-1)', async () => {
    const columns = [...IMPORT_COLUMNS.slice(2), 'roof_colour', 'roof_notes', 'roof_notes'];
    const res = await expectRefused(
      importCsv(uniqueRows(), { columns }),
      422,
      'INVALID_CSV_HEADER',
    );
    expect(res.body.error.details.problems).toEqual(
      expect.arrayContaining([
        { column: 'reference', code: 'missing_column' },
        { column: IMPORT_COLUMNS[1], code: 'missing_column' },
        { column: 'roof_colour', code: 'unknown_column' },
        { column: 'roof_notes', code: 'duplicate_column' },
      ]),
    );
  });

  it.each([
    ['an empty file', Buffer.alloc(0)],
    ['a header with no rows', Buffer.from(`${IMPORT_COLUMNS.join(',')}\n`)],
    ['a file that isn’t UTF-8', Buffer.from([0x52, 0xe9, 0x66, 0xff, 0xfe, 0x0a])],
  ])('refuses %s with 422 INVALID_FILE (EC-BLK-2)', async (_, content) => {
    await expectRefused(content, 422, 'INVALID_FILE');
  });

  it('refuses a broken quote with 422 INVALID_FILE, naming the line (EC-BLK-6)', async () => {
    const csv = Buffer.from(
      `${importCsv(uniqueRows(2)).toString()}INS-BROKEN,"never closed,${'x,'.repeat(5)}\n`,
    );
    const res = await expectRefused(csv, 422, 'INVALID_FILE');
    expect(res.body.error.message).toMatch(/^Line \d+:/);
  });

  it('refuses 10,001 data rows with 422 TOO_MANY_ROWS (EC-BLK-3)', async () => {
    const rows = Array.from({ length: 10001 }, (_, index) => ({ reference: `R-${index}` }));
    const res = await expectRefused(importCsv(rows), 422, 'TOO_MANY_ROWS');
    expect(res.body.error.details).toEqual({ limit: 10000, found: 10001 });
  });

  it('refuses a file over 20 MiB with 413 (EC-BLK-3)', async () => {
    const res = await expectRefused(
      Buffer.alloc(20 * 1024 * 1024 + 1, 'a'),
      413,
      'PAYLOAD_TOO_LARGE',
    );
    expect(res.body.error.details).toEqual({ limitBytes: 20 * 1024 * 1024 });
  });

  it.each([
    ['another tenant’s template', () => foreignTemplate.id],
    ['a template that doesn’t exist', () => randomUUID()],
  ])('refuses %s with 422 INVALID_REFERENCE (EC-TEN-2)', async (_, templateId) => {
    const res = await upload(agents.inspector, templateId(), importCsv(uniqueRows()));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_REFERENCE',
      details: { field: 'templateId' },
    });
  });

  it('needs a file and a templateId', async () => {
    const noFile = await agents.inspector
      .post('/api/imports')
      .set(CSRF)
      .field('templateId', template.id);
    expect(noFile.status).toBe(422);
    expect(noFile.body.error.details.fields[0]).toMatchObject({ field: 'file', code: 'REQUIRED' });
    const noTemplate = await agents.inspector
      .post('/api/imports')
      .set(CSRF)
      .attach('file', importCsv(uniqueRows()), 'f.csv');
    expect(noTemplate.status).toBe(422);
  });

  it.each(['admin', 'reviewer'])('refuses a %s with 403 (EC-TEN-8)', async (role) => {
    const res = await upload(agents[role], template.id, importCsv(uniqueRows()));
    expect(res.status).toBe(403);
  });

  it('needs the CSRF header like every change request', async () => {
    const res = await agents.inspector
      .post('/api/imports')
      .field('templateId', template.id)
      .attach('file', importCsv(uniqueRows()), 'f.csv');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_CHECK_FAILED');
  });
});

describe('reading imports', () => {
  let mine;
  let theirs;

  beforeAll(async () => {
    mine = (await upload(agents.inspector, template.id, importCsv(uniqueRows()))).body.importId;
    theirs = (await upload(agents.otherInspector, template.id, importCsv(uniqueRows()))).body
      .importId;
  });

  it('lists an inspector’s own imports, newest first, and an admin’s whole tenant', async () => {
    const own = await agents.inspector.get('/api/imports').query({ limit: 100 });
    expect(own.status).toBe(200);
    const ownIds = own.body.items.map((item) => item.id);
    expect(ownIds).toContain(mine);
    expect(ownIds).not.toContain(theirs);
    expect(own.body.items.every((item) => item.uploadedBy.id === users.inspector.id)).toBe(true);

    const all = await agents.admin.get('/api/imports').query({ limit: 100 });
    expect(all.body.items.map((item) => item.id)).toEqual(expect.arrayContaining([mine, theirs]));
  });

  it('pages the list by cursor with no repeats', async () => {
    const everything = (await agents.admin.get('/api/imports').query({ limit: 100 })).body.items;
    const seen = [];
    let cursor;
    do {
      const res = await agents.admin
        .get('/api/imports')
        .query({ limit: 3, ...(cursor ? { cursor } : {}) });
      seen.push(...res.body.items.map((item) => item.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(everything.map((item) => item.id));
  });

  it('answers 404 to another inspector, and 403 to a reviewer for the list', async () => {
    expect((await agents.otherInspector.get(`/api/imports/${mine}`)).status).toBe(404);
    expect((await agents.otherInspector.get(`/api/imports/${mine}/rows`)).status).toBe(404);
    expect((await agents.reviewer.get('/api/imports')).status).toBe(403);
    expect((await agents.reviewer.get(`/api/imports/${mine}`)).status).toBe(404);
  });

  it('answers 404 to another tenant’s admin, and leaves the import out of their list (EC-TEN-1)', async () => {
    const other = await createTestTenant();
    const foreignAdmin = await signIn(
      app,
      other,
      await createUser(knex, other.id, { role: 'admin' }),
    );
    expect((await foreignAdmin.get(`/api/imports/${mine}`)).status).toBe(404);
    expect((await foreignAdmin.get(`/api/imports/${mine}/rows`)).status).toBe(404);
    const list = await foreignAdmin.get('/api/imports');
    expect(list.body.items.map((item) => item.id)).not.toContain(mine);
  });

  it('pages one import’s row results in file order, filtered by outcome (FR-BLK-5)', async () => {
    await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
      trx('importRowResults').insert(
        [1, 2, 3, 4, 5].map((rowNumber) => ({
          importId: mine,
          rowNumber,
          tenantId: tenant.id,
          outcome: rowNumber % 2 ? 'failed' : 'skipped',
          reference: `R-${rowNumber}`,
          errors:
            rowNumber % 2
              ? JSON.stringify([{ field: 'storeys', code: 'INVALID_NUMBER', message: 'Bad' }])
              : null,
        })),
      ),
    );
    const failed = [];
    let cursor;
    do {
      const res = await agents.inspector
        .get(`/api/imports/${mine}/rows`)
        .query({ outcome: 'failed', limit: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      failed.push(...res.body.items);
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(failed.map((row) => row.rowNumber)).toEqual([1, 3, 5]);
    expect(failed[0]).toEqual({
      rowNumber: 1,
      outcome: 'failed',
      reference: 'R-1',
      reportId: null,
      errors: [{ field: 'storeys', code: 'INVALID_NUMBER', message: 'Bad' }],
    });

    const bad = await agents.inspector
      .get(`/api/imports/${mine}/rows`)
      .query({ cursor: 'eyJrIjoiciJ9' });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('INVALID_CURSOR');
  });
});
