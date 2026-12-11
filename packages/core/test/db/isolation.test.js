import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { recordAudit, withTenant } from '../../src/index.js';
import { connectAsApp, connectAsOwner } from '../connections.js';
import { createTenant, createTenantData } from '../factories.js';

// Every table holding tenant data. The catalog test below fails if a table with a tenant_id column
// is missing here, so a new table cannot skip these tests.
const TENANT_TABLES = [
  'audit_log',
  'import_files',
  'import_row_results',
  'imports',
  'reports',
  'template_versions',
  'templates',
  'users',
];

let app;
let owner;
let tenantA;
let tenantB;

beforeAll(async () => {
  app = connectAsApp();
  owner = connectAsOwner();
  tenantA = await createTenant(owner);
  tenantB = await createTenant(owner);
  tenantA.data = await createTenantData(app, tenantA.id);
  tenantB.data = await createTenantData(app, tenantB.id);
});

afterAll(async () => {
  await app?.destroy();
  await owner?.destroy();
});

describe('the app role', () => {
  it('is neither superuser nor able to bypass row-level security', async () => {
    const { rows } = await app.raw(
      'select rolsuper, rolbypassrls from pg_roles where rolname = current_user',
    );
    expect(rows).toEqual([{ rolsuper: false, rolbypassrls: false }]);
  });

  it('cannot run DDL', async () => {
    await expect(app.raw('create table public.probe (id int)')).rejects.toMatchObject({
      code: '42501',
    });
  });
});

describe('row-level security', () => {
  it('is enabled and forced on every table with a tenant_id column', async () => {
    const { rows } = await app.raw(`
      select c.relname as table, c.relrowsecurity as enabled, c.relforcerowsecurity as forced
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p')
      order by c.relname
    `);
    expect(rows).toEqual(TENANT_TABLES.map((table) => ({ table, enabled: true, forced: true })));
  });

  describe('a query with no WHERE returns only the current tenant rows (EC-TEN-4)', () => {
    it.each(TENANT_TABLES)('%s', async (table) => {
      for (const tenant of [tenantA, tenantB]) {
        const rows = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
          trx.select('tenant_id').from(table),
        );
        expect(rows).toHaveLength(tenant.data.counts[table]);
        expect(new Set(rows.map((row) => row.tenantId))).toEqual(new Set([tenant.id]));
      }
    });
  });

  describe('with no tenant set, nothing is returned (EC-TEN-4)', () => {
    it.each(TENANT_TABLES)('%s', async (table) => {
      const [{ count }] = await app.transaction((trx) => trx(table).count({ count: '*' }));
      expect(Number(count)).toBe(0);
    });
  });

  it('returns nothing on a pooled connection reused after withTenant (SET LOCAL ended)', async () => {
    const single = connectAsApp({ poolMax: 1 });
    try {
      const first = await withTenant(single, { tenantId: tenantA.id }, async ({ trx }) => {
        const { rows } = await trx.raw('select pg_backend_pid() as pid');
        const visible = await trx('reports').select('id');
        return { pid: rows[0].pid, visible: visible.length };
      });
      const second = await single.transaction(async (trx) => {
        const { rows } = await trx.raw(
          "select pg_backend_pid() as pid, current_setting('app.tenant_id', true) as setting",
        );
        const [{ count }] = await trx('reports').count({ count: '*' });
        return { ...rows[0], count: Number(count) };
      });

      expect(first.visible).toBe(1);
      expect(second.pid).toBe(first.pid); // the same pooled connection
      expect(second.setting).toBe(''); // what a pooled connection reports after SET LOCAL ends
      expect(second.count).toBe(0);
    } finally {
      await single.destroy();
    }
  });

  it('rejects an insert when no tenant is set', async () => {
    await expect(
      app('auditLog').insert({
        tenantId: tenantA.id,
        entityType: 'report',
        entityId: tenantA.data.reportId,
        action: 'report.created',
      }),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("rejects a row for another tenant inside a tenant's transaction", async () => {
    await expect(
      withTenant(app, { tenantId: tenantA.id }, ({ trx }) =>
        trx('auditLog').insert({
          tenantId: tenantB.id,
          entityType: 'report',
          entityId: tenantB.data.reportId,
          action: 'report.created',
        }),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});

describe('composite tenant keys and constraints', () => {
  it("rejects a report that points at another tenant's template", async () => {
    await expect(
      withTenant(app, { tenantId: tenantA.id }, ({ trx }) =>
        trx('reports').insert({
          tenantId: tenantA.id,
          templateId: tenantB.data.templateId,
          templateVersionId: tenantB.data.templateVersionId,
          inspectorId: tenantA.data.inspectorId,
        }),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('rejects a report in review with no assignee', async () => {
    await expect(
      withTenant(app, { tenantId: tenantA.id }, ({ trx }) =>
        trx('reports').insert({
          tenantId: tenantA.id,
          templateId: tenantA.data.templateId,
          templateVersionId: tenantA.data.templateVersionId,
          inspectorId: tenantA.data.inspectorId,
          status: 'in_review',
          submittedAt: new Date(),
        }),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('audit_log is append-only (EC-AUD-2)', () => {
  const asTenantA = (db, work) => withTenant(db, { tenantId: tenantA.id }, work);

  it('accepts inserts from the app role through recordAudit', async () => {
    const entries = await asTenantA(app, async (ctx) => {
      await recordAudit(
        { ...ctx, actor: { id: tenantA.data.adminId } },
        { entityType: 'user', entityId: tenantA.data.inspectorId, action: 'user.added' },
      );
      return ctx.trx('auditLog').where({ action: 'user.added' }).select('actorId', 'tenantId');
    });
    expect(entries).toEqual([{ actorId: tenantA.data.adminId, tenantId: tenantA.id }]);
  });

  describe('as the app role, refused by the grants', () => {
    it.each([
      ['UPDATE', (trx) => trx('auditLog').update({ reason: 'rewritten' })],
      ['DELETE', (trx) => trx('auditLog').del()],
      ['TRUNCATE', (trx) => trx.raw('truncate audit_log')],
    ])('%s', async (_, statement) => {
      await expect(asTenantA(app, ({ trx }) => statement(trx))).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('permission denied for table audit_log'),
      });
    });
  });

  describe('as the owner, refused by the triggers', () => {
    it.each([
      ['UPDATE', (trx) => trx('auditLog').update({ reason: 'rewritten' })],
      ['DELETE', (trx) => trx('auditLog').del()],
      ['TRUNCATE', (trx) => trx.raw('truncate audit_log')],
    ])('%s', async (_, statement) => {
      await expect(
        asTenantA(owner, async ({ trx }) => {
          // With FORCE RLS the owner needs the tenant set to see any rows. Without them the
          // UPDATE and DELETE would match nothing, and the trigger would never be tested.
          const [{ count }] = await trx('auditLog').count({ count: '*' });
          expect(Number(count)).toBeGreaterThan(0);
          return statement(trx);
        }),
      ).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('audit_log is append-only'),
      });
    });
  });
});
