import { assertTenant } from '../../db/assertTenant.js';

// A report with what its response needs: the template's key and name, the version number it is
// pinned to, and the inspector's and assignee's names (docs/API.md "Report").
export const SUMMARY_COLUMNS = [
  'r.id',
  'r.reference',
  'r.status',
  'r.version',
  'r.templateId',
  't.key as templateKey',
  't.name as templateName',
  'r.templateVersionId',
  'tv.version as templateVersion',
  'r.inspectorId',
  'ins.displayName as inspectorName',
  'r.assigneeId',
  'asg.displayName as assigneeName',
  'r.importId',
  'r.createdAt',
  'r.updatedAt',
  'r.submittedAt',
  'r.decidedAt',
];

/** Reports in the tenant, joined for their summary. Other modules' list queries start here. */
export function reports(ctx) {
  return ctx
    .trx('reports as r')
    .join('templates as t', 't.id', 'r.templateId')
    .join('templateVersions as tv', 'tv.id', 'r.templateVersionId')
    .join('users as ins', 'ins.id', 'r.inspectorId')
    .leftJoin('users as asg', 'asg.id', 'r.assigneeId')
    .where('r.tenantId', ctx.tenantId);
}

export function findById(ctx, id) {
  assertTenant(ctx);
  return reports(ctx)
    .where('r.id', id)
    .first([...SUMMARY_COLUMNS, 'r.answers']);
}

/**
 * One inspector's reports, newest created first, as a keyset page: `limit + 1` rows, so the caller
 * knows whether another page follows, and no count (CLAUDE.md, code rule 5). `created_at` never
 * changes, so pages stay stable while the inspector works. Served by index R8.
 * @param after { createdAt, id } of the previous page's last row, or null for the first page
 */
export function listByInspector(ctx, inspectorId, { status, after, limit }) {
  assertTenant(ctx);
  const query = reports(ctx).where('r.inspectorId', inspectorId);
  if (status) query.andWhere('r.status', status);
  if (after) {
    query.andWhereRaw('(r.created_at, r.id) < (?::timestamptz, ?::uuid)', [
      after.createdAt,
      after.id,
    ]);
  }
  return query
    .orderBy([
      { column: 'r.createdAt', order: 'desc' },
      { column: 'r.id', order: 'desc' },
    ])
    .limit(limit + 1)
    .select(SUMMARY_COLUMNS);
}

/** A new draft (T1), pinned to `templateVersionId`. → its ID */
export async function insertDraft(ctx, { templateId, templateVersionId, inspectorId }) {
  assertTenant(ctx);
  const [row] = await ctx
    .trx('reports')
    .insert({ tenantId: ctx.tenantId, templateId, templateVersionId, inspectorId })
    .returning('id');
  return row.id;
}

// Every conditional write below repeats the status and, where the client sent one, the version
// it checked (docs/DATA_MODEL.md §8). Zero rows means someone else committed first: the service
// re-reads and reports the conflict. Every write increases `version`.

/** T3 and T5: replace the answers. → true if written */
export async function updateAnswers(ctx, id, expectedVersion, answers) {
  assertTenant(ctx);
  const count = await ctx
    .trx('reports')
    .where({ tenantId: ctx.tenantId, id, version: expectedVersion })
    .whereIn('status', ['draft', 'submitted'])
    .update({
      answers: JSON.stringify(answers),
      version: ctx.trx.raw('version + 1'),
      updatedAt: ctx.trx.fn.now(),
    });
  return count === 1;
}

/** T4: draft → submitted. → true if written */
export async function markSubmitted(ctx, id, expectedVersion) {
  assertTenant(ctx);
  const now = ctx.trx.fn.now();
  const count = await ctx
    .trx('reports')
    .where({ tenantId: ctx.tenantId, id, version: expectedVersion, status: 'draft' })
    .update({
      status: 'submitted',
      submittedAt: now,
      version: ctx.trx.raw('version + 1'),
      updatedAt: now,
    });
  return count === 1;
}

/** T11: rejected → draft, clearing the assignee and the decision time (A-3). → true if written */
export async function markSentBack(ctx, id) {
  assertTenant(ctx);
  const count = await ctx
    .trx('reports')
    .where({ tenantId: ctx.tenantId, id, status: 'rejected' })
    .update({
      status: 'draft',
      assigneeId: null,
      decidedAt: null,
      version: ctx.trx.raw('version + 1'),
      updatedAt: ctx.trx.fn.now(),
    });
  return count === 1;
}
