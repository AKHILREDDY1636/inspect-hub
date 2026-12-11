import { assertTenant } from '../db/assertTenant.js';

/**
 * Writes audit entries inside the caller's transaction (CLAUDE.md, code rule 3), so an entry
 * commits or rolls back together with the change it records. Tenant, actor and request ID come
 * from ctx; each entry gives { entityType, entityId, action, changes?, reason?, importId? }.
 */
export async function recordAuditMany(ctx, entries) {
  assertTenant(ctx);
  if (entries.length === 0) return;
  await ctx.trx('auditLog').insert(
    entries.map((entry) => ({
      tenantId: ctx.tenantId,
      actorId: ctx.actor?.id ?? null,
      requestId: ctx.requestId ?? null,
      entityType: entry.entityType,
      entityId: entry.entityId,
      action: entry.action,
      changes: entry.changes == null ? null : JSON.stringify(entry.changes),
      reason: entry.reason ?? null,
      importId: entry.importId ?? null,
    })),
  );
}

export function recordAudit(ctx, entry) {
  return recordAuditMany(ctx, [entry]);
}
