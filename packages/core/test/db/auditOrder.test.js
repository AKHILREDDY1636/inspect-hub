import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAuditMany, withTenant } from '../../src/index.js';
import { connectAsApp, connectAsOwner } from '../connections.js';
import { createTenant } from '../factories.js';

let app;
let owner;
let tenant;

beforeAll(async () => {
  app = connectAsApp();
  owner = connectAsOwner();
  tenant = await createTenant(owner);
});

afterAll(async () => {
  await app?.destroy();
  await owner?.destroy();
});

describe('audit_log.seq', () => {
  it('follows insertion order for entries that share created_at in one transaction', async () => {
    const entityId = randomUUID();
    const actions = ['report.created', 'report.submitted', 'report.assigned'];
    await withTenant(app, { tenantId: tenant.id }, (ctx) =>
      recordAuditMany(
        ctx,
        actions.map((action) => ({ entityType: 'report', entityId, action })),
      ),
    );
    const rows = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
      trx('auditLog').where({ entityId }).orderBy('seq').select('action', 'createdAt', 'seq'),
    );
    expect(rows.map((row) => row.action)).toEqual(actions);
    expect(new Set(rows.map((row) => row.createdAt.toISOString())).size).toBe(1);
  });

  it('is generated only by the database, never set by the app role', async () => {
    await expect(
      withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
        trx('auditLog').insert({
          tenantId: tenant.id,
          entityType: 'report',
          entityId: randomUUID(),
          action: 'report.created',
          seq: 1,
        }),
      ),
    ).rejects.toMatchObject({ code: '428C9' });
  });
});
