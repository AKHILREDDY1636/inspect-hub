import { assertTenant } from '../../db/assertTenant.js';
import { SUMMARY_COLUMNS, reports } from '../reports/repo.js';

// The sort column for each queue view. A fixed choice, never taken from the request.
const SORT = {
  submittedAt: { column: 'r.submittedAt', sql: 'r.submitted_at' },
  createdAt: { column: 'r.createdAt', sql: 'r.created_at' },
};

/**
 * One keyset page of the review queue (docs/DATA_MODEL.md §8.1): `limit + 1` rows and no count.
 * Each filter is added only when present. The reviewer's view keeps `status <> 'draft'` literally,
 * so the partial indexes R3 to R7 apply; the admin's view pages through R10.
 * @param plan from domain's planQueue
 * @param fieldGroups from domain's planFieldFilter, when the field-value filter is used: each
 *        group matches `template_version_id IN (…) AND answers @> json`, using GIN index R9. The
 *        field key is inside the bound JSON, never in the SQL text.
 */
export function queue(ctx, plan, limit, fieldGroups = []) {
  assertTenant(ctx);
  const sort = SORT[plan.view.sortKey];
  const query = reports(ctx);
  if (!plan.view.includesDrafts) query.andWhere('r.status', '<>', 'draft');
  if (plan.status) query.andWhere('r.status', plan.status);
  if (plan.templateId) query.andWhere('r.templateId', plan.templateId);
  if (plan.inspectorId) query.andWhere('r.inspectorId', plan.inspectorId);
  if (plan.assigneeId) query.andWhere('r.assigneeId', plan.assigneeId);
  if (plan.submittedFrom) query.andWhere('r.submittedAt', '>=', plan.submittedFrom);
  if (plan.submittedBefore) query.andWhere('r.submittedAt', '<', plan.submittedBefore);
  if (fieldGroups.length > 0) {
    query.andWhere((groups) => {
      for (const { versionIds, json } of fieldGroups) {
        groups.orWhere((group) =>
          group
            .whereIn('r.templateVersionId', versionIds)
            .andWhereRaw('r.answers @> ?::jsonb', [json]),
        );
      }
    });
  }
  if (plan.after) {
    query.andWhereRaw(`(${sort.sql}, r.id) < (?::timestamptz, ?::uuid)`, [
      plan.after.sortKey,
      plan.after.id,
    ]);
  }
  return query
    .orderBy([
      { column: sort.column, order: 'desc' },
      { column: 'r.id', order: 'desc' },
    ])
    .limit(limit + 1)
    .select(SUMMARY_COLUMNS);
}
