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
