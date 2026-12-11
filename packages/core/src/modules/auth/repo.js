import { assertTenant } from '../../db/assertTenant.js';

const USER_COLUMNS = ['id', 'email', 'displayName', 'role', 'active', 'createdAt'];

/**
 * Sign-in step 1, the one read without tenant context (docs/DATA_MODEL.md §4). `tenants` has no
 * row-level security and the app role may only SELECT it; it holds only id, code and name.
 */
export function findTenantByCode(knex, code) {
  return knex('tenants').where({ code }).first('id', 'code', 'name');
}

/** Sign-in step 2, inside the tenant's transaction. Includes the hash, for verifying only. */
export function findUserByEmail(ctx, email) {
  assertTenant(ctx);
  return ctx
    .trx('users')
    .where({ tenantId: ctx.tenantId, email })
    .first([...USER_COLUMNS, 'passwordHash']);
}

/** The signed-in user, re-read on every request; only an active user counts (EC-USR-1). */
export async function findActiveUserWithTenant(ctx, userId) {
  assertTenant(ctx);
  const row = await ctx
    .trx('users')
    .join('tenants', 'tenants.id', 'users.tenantId')
    .where({ 'users.tenantId': ctx.tenantId, 'users.id': userId, 'users.active': true })
    .first([
      ...USER_COLUMNS.map((column) => `users.${column}`),
      'tenants.code as tenantCode',
      'tenants.name as tenantName',
    ]);
  if (!row) return null;
  const { tenantCode, tenantName, ...user } = row;
  return { user, tenant: { id: ctx.tenantId, code: tenantCode, name: tenantName } };
}
