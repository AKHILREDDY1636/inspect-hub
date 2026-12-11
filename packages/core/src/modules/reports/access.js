import { ForbiddenError, NotFoundError, can } from '@inspecthub/domain';
import * as repo from './repo.js';

/**
 * Loads a report and applies the first checks of every report use case, in the order of
 * docs/RULES.md §2: a report the actor can't see is NOT_FOUND (404), one they can see but may not
 * act on is FORBIDDEN (403). Shared by the reports and review services, inside their transaction.
 * @param options passed to the permission, e.g. { assigneeId } for 'report.assign'
 */
export async function loadReportFor(ctx, actor, reportId, permission, options) {
  const report = await repo.findById(ctx, reportId);
  const access = report ? can(actor, permission, report, options) : { visible: false };
  if (!access.visible) throw new NotFoundError();
  if (!access.allowed) throw new ForbiddenError();
  return report;
}
