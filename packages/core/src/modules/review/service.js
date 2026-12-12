import {
  ConflictError,
  ERROR_CODES,
  ForbiddenError,
  can,
  invalidAssignee,
  normalizeReason,
  planAssignment,
  planFieldFilter,
  planQueue,
  planTransition,
  resolveAssignee,
} from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import { loadReportFor } from '../reports/access.js';
import * as reportsRepo from '../reports/repo.js';
import * as templatesRepo from '../templates/repo.js';
import * as usersRepo from '../users/repo.js';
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

/**
 * Someone else's assignment committed between this request's read and its write. Re-reads the
 * report and answers as if this request had arrived second: INVALID_TRANSITION if it is no longer
 * submitted or in review, otherwise ALREADY_ASSIGNED. Never a reassignment the caller didn't ask
 * for, even for an admin (EC-REV-1, EC-REV-2).
 */
async function throwAssignmentLost(ctx, reportId, assigneeId) {
  const current = await reportsRepo.findById(ctx, reportId);
  planAssignment(current, assigneeId, { allowReassign: false });
  throw new ConflictError(
    ERROR_CODES.ALREADY_ASSIGNED,
    'Another reviewer has already taken this report.',
    { assigneeId: current.assigneeId },
  );
}

/**
 * A reviewer takes a submitted report (T6); an admin assigns it to a reviewer (T7) or reassigns
 * one in review (T8, A-8). Checks: 404, 403, status (409), then the admin's assignee (422,
 * EC-REV-4). Reassigning to the current assignee changes and records nothing.
 * Audit: report.assigned or report.reassigned. → the report
 * @param input { assigneeId? }: none for a reviewer, required for an admin
 */
export async function assign(
  { knex },
  actor,
  reportId,
  { assigneeId: requestedId, expectedAssigneeId },
) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadReportFor(ctx, actor, reportId, 'report.view');
    const assigneeId = resolveAssignee(actor, requestedId);
    if (!can(actor, 'report.assign', report, { assigneeId }).allowed) throw new ForbiddenError();
    const plan = planAssignment(report, assigneeId, {
      allowReassign: can(actor, 'report.reassign', report).allowed,
      expectedAssigneeId,
    });
    if (plan.kind === 'none') return report;
    if (actor.role === 'admin' && !(await usersRepo.findActiveReviewer(ctx, assigneeId))) {
      throw invalidAssignee();
    }

    const written =
      plan.kind === 'assign'
        ? await repo.assign(ctx, reportId, assigneeId)
        : await repo.reassign(ctx, reportId, report.assigneeId, assigneeId);
    if (!written) await throwAssignmentLost(ctx, reportId, assigneeId);

    const assigneeChange = { assignee_id: { old: report.assigneeId, new: assigneeId } };
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: plan.transition.auditActions[0],
      changes:
        plan.kind === 'assign'
          ? { status: { old: report.status, new: plan.transition.to }, ...assigneeChange }
          : assigneeChange,
    });
    return reportsRepo.findById(ctx, reportId);
  });
}

/**
 * The assigned reviewer approves or rejects (T9, T10, FR-REV-8), always with a reason (FR-REV-9).
 * Checks: 404, 403 (only the assigned reviewer; never an admin, A-9), status (409), reason (422).
 * The write is conditional on the status and the assignee, so of two decisions racing one is
 * applied; the other is re-checked against the committed row: 403 if the report was reassigned
 * away, 409 if it was already decided (EC-REV-6, EC-REV-8).
 * Audit: report.approved or report.rejected, with the reason. → the report
 * @param input { decision: 'approve' | 'reject', reason }
 */
export async function decide({ knex }, actor, reportId, { decision, reason: rawReason }) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadReportFor(ctx, actor, reportId, 'report.decide');
    const transition = planTransition(report, decision);
    const reason = normalizeReason(rawReason, transition.reason);

    if (!(await repo.decide(ctx, reportId, actor.id, transition.to))) {
      const current = await loadReportFor(ctx, actor, reportId, 'report.decide');
      planTransition(current, decision);
      throw new Error(
        `Report ${reportId}: conditional ${decision} matched no row, but nothing changed`,
      );
    }
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: transition.auditActions[0],
      changes: { status: { old: report.status, new: transition.to } },
      reason,
    });
    return reportsRepo.findById(ctx, reportId);
  });
}
