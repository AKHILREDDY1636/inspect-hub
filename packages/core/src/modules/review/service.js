import { ForbiddenError, can, planFieldFilter, planQueue } from '@inspecthub/domain';
import { withTenant } from '../../db/withTenant.js';
import * as templatesRepo from '../templates/repo.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

/**
 * The review queue for a reviewer or an admin (docs/API.md §7): filtered, newest first, one
 * keyset page at a time. Another tenant's IDs in the filters simply match nothing (EC-TEN-3),
 * including a templateId with a field-value filter: a template the caller can't see has no fields
 * to check, so the page is empty rather than INVALID_FILTER.
 * @param input { filters, after: decoded cursor or null, limit }
 * → { items, hasMore, view }: `view` says which timestamp the next cursor is built from
 */
export async function queue({ knex }, actor, { filters, after, limit }) {
  if (!can(actor, 'queue.view').allowed) throw new ForbiddenError();
  const plan = planQueue(actor, filters, after);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    let fieldGroups = [];
    if (plan.field !== undefined) {
      const versions = await templatesRepo.listVersionDefinitions(ctx, plan.templateId);
      if (versions.length === 0) return { items: [], hasMore: false, view: plan.view };
      fieldGroups = planFieldFilter(plan.field, plan.value, versions);
    }
    const rows = await repo.queue(ctx, plan, limit, fieldGroups);
    return { items: rows.slice(0, limit), hasMore: rows.length > limit, view: plan.view };
  });
}
