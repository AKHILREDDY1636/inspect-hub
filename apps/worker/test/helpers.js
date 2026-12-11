import { createKnex, imports, withTenant } from '@inspecthub/core';
import { pino } from 'pino';
import { testAppUrl, testOwnerUrl } from '../../../test/env.js';
import { createTemplate, createTestTenant, createUser } from '../../../test/factories.js';

export const silentLog = pino({ level: 'silent' });

/**
 * A tenant with an admin, an inspector and the demo template, and helpers to upload a CSV through
 * the real imports.accept service and read the results back. The upload's queue is a stand-in:
 * these tests run the handler themselves rather than through pg-boss.
 */
export async function createImportScene() {
  const knex = createKnex(testAppUrl);
  const tenant = await createTestTenant();
  const admin = await createUser(knex, tenant.id, { role: 'admin' });
  const inspector = await createUser(knex, tenant.id, { role: 'inspector', displayName: 'Ana' });
  const template = await createTemplate(knex, tenant.id, admin);
  const actorFor = (user) => ({
    id: user.id,
    tenantId: tenant.id,
    role: user.role,
    requestId: null,
  });
  const noQueue = { send: async () => null };

  const inTenant = (work) => withTenant(knex, { tenantId: tenant.id }, ({ trx }) => work(trx));

  return {
    knex,
    tenant,
    admin,
    inspector,
    template,
    deps: { knex, log: silentLog },

    /** Uploads `content` as the inspector. → the import's ID */
    async upload(content, { fileName = 'reports.csv', templateId = template.id } = {}) {
      const result = await imports.accept({ knex, boss: noQueue }, actorFor(inspector), {
        templateId,
        fileName,
        content,
      });
      return result.import.id;
    },

    job: (importId) => ({ tenantId: tenant.id, importId }),

    importRow: (importId) => inTenant((trx) => trx('imports').where({ id: importId }).first()),

    rowResults: (importId) =>
      inTenant((trx) => trx('importRowResults').where({ importId }).orderBy('rowNumber')),

    reportsOf: (importId) =>
      inTenant((trx) => trx('reports').where({ importId }).orderBy('reference')),

    auditOf: (importId) =>
      inTenant((trx) =>
        trx('auditLog')
          .where({ importId })
          .orderBy([{ column: 'createdAt' }, { column: 'seq' }]),
      ),

    /** Runs `work` with a trigger that makes inserting `reference` fail, dropping it afterwards. */
    async withFailingReference(reference, work) {
      // DDL takes no bindings, so the values are inlined; both are test-made and checked here.
      if (!/^[A-Za-z0-9-]+$/.test(reference))
        throw new Error(`Unsafe test reference: ${reference}`);
      const owner = createKnex(testOwnerUrl);
      const name = `fail_${tenant.id.replaceAll('-', '')}`;
      await owner.raw(
        `create function ${name}() returns trigger language plpgsql as
         $$ begin raise exception 'insert failed on purpose'; end $$`,
      );
      await owner.raw(
        `create trigger ${name} before insert on reports for each row
         when (new.tenant_id = '${tenant.id}' and new.reference = '${reference}')
         execute function ${name}()`,
      );
      try {
        return await work();
      } finally {
        await owner.raw(`drop trigger ${name} on reports`);
        await owner.raw(`drop function ${name}()`);
        await owner.destroy();
      }
    },

    close: () => knex.destroy(),
  };
}
