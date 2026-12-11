import { ForbiddenError, can, resolveAuditWindow } from '@inspecthub/domain';
import { withTenant } from '../db/withTenant.js';
import * as repo from './repo.js';

/**
 * The admin's tenant-wide audit log (FR-AUD-7, docs/API.md §9): filtered, newest first, within a
 * window of at most 366 days (the last 30 by default), one keyset page at a time.
 * @param input { filters: { from?, to?, entityType?, entityId?, action?, actorId? },
 *                after: { createdAt, seq } or null, limit }
 * → { items, hasMore }
 */
export async function list({ knex }, actor, { filters, after, limit }) {
  if (!can(actor, 'audit.view').allowed) throw new ForbiddenError();
  const { from, to, ...match } = filters;
  const today = new Date().toISOString().slice(0, 10);
  const window = resolveAuditWindow({ from, to }, today);
  const scope = { tenantId: actor.tenantId, actor, requestId: actor.requestId };
  return withTenant(knex, scope, async (ctx) => {
    const rows = await repo.tenantLog(ctx, { ...window, ...match, after }, limit);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  });
}
