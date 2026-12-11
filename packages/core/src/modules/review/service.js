import { ForbiddenError, can, planQueue } from '@inspecthub/domain';
import { withTenant } from '../../db/withTenant.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

/**
 * The review queue for a reviewer or an admin (docs/API.md §7): filtered, newest first, one
 * keyset page at a time. Another tenant's IDs in the filters simply match nothing (EC-TEN-3).
 * @param input { filters, after: decoded cursor or null, limit }
 * → { items, hasMore, view }: `view` says which timestamp the next cursor is built from
 */
export async function queue({ knex }, actor, { filters, after, limit }) {
  if (!can(actor, 'queue.view').allowed) throw new ForbiddenError();
  const plan = planQueue(actor, filters, after);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const rows = await repo.queue(ctx, plan, limit);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit, view: plan.view };
  });
}
