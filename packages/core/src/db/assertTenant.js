/**
 * Guards every repository function: it must be called with the ctx built by withTenant.
 * A missing ctx is a programming error, so it throws instead of querying without a tenant.
 */
export function assertTenant(ctx) {
  if (!ctx?.trx || typeof ctx.tenantId !== 'string') {
    throw new TypeError('Data access needs the ctx from withTenant ({ trx, tenantId, … })');
  }
}
