const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `work` in one transaction scoped to one tenant (docs/DATA_MODEL.md §3).
 *
 * The tenant is set with set_config(..., is_local = true), which is SET LOCAL: it ends with the
 * transaction, so it can never leak to the next user of a pooled connection. Row-level security
 * reads it through app_current_tenant(). `work` receives ctx = { trx, tenantId, actor, requestId },
 * which services pass explicitly to every repository and to recordAudit.
 *
 * `knex` may itself be a transaction (the seed's outer transaction); Knex then uses a savepoint.
 */
export async function withTenant(knex, { tenantId, actor = null, requestId = null }, work) {
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) {
    throw new TypeError(`withTenant needs a tenant UUID, got ${JSON.stringify(tenantId)}`);
  }
  return knex.transaction(async (trx) => {
    await trx.raw("select set_config('app.tenant_id', ?, true)", [tenantId]);
    return work(Object.freeze({ trx, tenantId, actor, requestId }));
  });
}
