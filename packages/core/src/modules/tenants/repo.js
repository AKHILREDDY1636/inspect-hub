import { assertTenant } from '../../db/assertTenant.js';

/** Inserts the tenant whose ID the transaction is scoped to. */
export async function insert(ctx, { code, name }) {
  assertTenant(ctx);
  const [tenant] = await ctx
    .trx('tenants')
    .insert({ id: ctx.tenantId, code, name })
    .returning(['id', 'code', 'name']);
  return tenant;
}

/**
 * Every tenant's ID, for the worker's sweep, which then works inside each tenant in turn
 * (docs/DATA_MODEL.md §3). `tenants` has no row-level security, so this is the one read across
 * tenants, and it returns IDs only.
 */
export function listIds(knex) {
  return knex('tenants').orderBy('id').pluck('id');
}
