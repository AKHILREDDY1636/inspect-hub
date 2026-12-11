import {
  ERROR_CODES,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  assertVersion,
  can,
  diffAnswers,
  normalizeReason,
  planTransition,
  validateAnswers,
} from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import * as auditRepo from '../../audit/repo.js';
import { withTenant } from '../../db/withTenant.js';
import * as templatesRepo from '../templates/repo.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

/**
 * Loads a report and applies the first checks of every use case, in the order of docs/RULES.md
 * §2: a report the actor can't see is NOT_FOUND (404), one they can see but may not act on is
 * FORBIDDEN (403).
 */
async function loadFor(ctx, actor, reportId, permission) {
  const report = await repo.findById(ctx, reportId);
  const access = report ? can(actor, permission, report) : { visible: false };
  if (!access.visible) throw new NotFoundError();
  if (!access.allowed) throw new ForbiddenError();
  return report;
}

/**
 * A conditional write matched no row, so another request committed first. Re-reads the report
 * and throws the error the client would have got had it arrived second: the status first, then
 * the version (EC-REP-1, EC-REP-2, EC-REP-9).
 */
async function throwLostRace(ctx, reportId, action, clientVersion) {
  const current = await repo.findById(ctx, reportId);
  planTransition(current, action);
  if (clientVersion !== undefined) assertVersion(current, clientVersion);
  throw new Error(`Report ${reportId}: conditional ${action} matched no row, but nothing changed`);
}

function assertValid(definition, answers, mode) {
  const result = validateAnswers(definition, answers, mode);
  if (!result.ok) throw ValidationError.fields(result.errors);
  return result.value;
}

/**
 * Inspector creates a draft on the template's latest version (T1). A template that isn't in the
 * tenant is INVALID_REFERENCE (EC-TEN-2). Audit: report.created. → the report
 */
export async function create({ knex }, actor, { templateId }) {
  if (!can(actor, 'report.create').allowed) throw new ForbiddenError();
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const latest = await templatesRepo.findLatestVersion(ctx, templateId);
    if (!latest) {
      throw new ValidationError(ERROR_CODES.INVALID_REFERENCE, 'This template does not exist.', {
        field: 'templateId',
      });
    }
    const transition = planTransition(null, 'create');
    const reportId = await repo.insertDraft(ctx, {
      templateId,
      templateVersionId: latest.id,
      inspectorId: actor.id,
    });
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: transition.auditActions[0],
      changes: { status: { old: null, new: transition.to } },
    });
    return repo.findById(ctx, reportId);
  });
}

/** One report, with its answers, for anyone who can see it (EC-TEN-6, EC-TEN-7). */
export async function get({ knex }, actor, reportId) {
  return withTenant(knex, scopeOf(actor), (ctx) => loadFor(ctx, actor, reportId, 'report.view'));
}

/**
 * Inspector's own reports, drafts included, newest created first.
 * @param page { status?, after?: { createdAt, id }, limit }
 * → { items, hasMore }
 */
export async function listMine({ knex }, actor, { status, after, limit }) {
  if (!can(actor, 'report.listMine').allowed) throw new ForbiddenError();
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const rows = await repo.listByInspector(ctx, actor.id, { status, after, limit });
    return { items: rows.slice(0, limit), hasMore: rows.length > limit };
  });
}

/**
 * Owner replaces the answers: freely in a draft (T3), with a reason in a submitted report (T5).
 * Checks run in the order of RULES.md §2: 404, 403, status (REPORT_LOCKED), version, reason,
 * validation (draft or submit mode), then "did anything change?". A save that changes nothing
 * writes nothing and returns changed: false (EC-REP-4). Audit: report.draft_edited or
 * report.edited, with every changed field's old and new value.
 * @param input { version, answers, reason? }
 * → { changed, report }
 */
export async function saveAnswers({ knex }, actor, reportId, input) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadFor(ctx, actor, reportId, 'report.edit');
    const transition = planTransition(report, 'edit');
    assertVersion(report, input.version);
    const reason = normalizeReason(input.reason, transition.reason);
    const definition = await templatesRepo.getDefinition(ctx, report.templateVersionId);
    const answers = assertValid(definition, input.answers, transition.validation);

    const changes = diffAnswers(report.answers, answers);
    if (Object.keys(changes).length === 0) return { changed: false, report };

    if (!(await repo.updateAnswers(ctx, reportId, input.version, answers))) {
      await throwLostRace(ctx, reportId, 'edit', input.version);
    }
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: transition.auditActions[0],
      changes,
      reason,
    });
    return { changed: true, report: await repo.findById(ctx, reportId) };
  });
}

/**
 * Owner submits a draft (T4), validating the saved answers in submit mode and listing every
 * failing field (EC-REP-8). A second submit is INVALID_TRANSITION (EC-REP-9).
 * Audit: report.submitted. → the report
 */
export async function submit({ knex }, actor, reportId, { version }) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadFor(ctx, actor, reportId, 'report.submit');
    const transition = planTransition(report, 'submit');
    assertVersion(report, version);
    const definition = await templatesRepo.getDefinition(ctx, report.templateVersionId);
    assertValid(definition, report.answers, transition.validation);

    if (!(await repo.markSubmitted(ctx, reportId, version))) {
      await throwLostRace(ctx, reportId, 'submit', version);
    }
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: transition.auditActions[0],
      changes: { status: { old: report.status, new: transition.to } },
    });
    return repo.findById(ctx, reportId);
  });
}

/**
 * The owning inspector or an admin sends a rejected report back to draft (T11, A-2), with an
 * optional reason. Takes no version: the status condition protects it (docs/API.md §1).
 * Audit: report.sent_back. → the report
 */
export async function sendBack({ knex }, actor, reportId, { reason: rawReason }) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadFor(ctx, actor, reportId, 'report.sendBack');
    const transition = planTransition(report, 'sendBack');
    const reason = normalizeReason(rawReason, transition.reason);

    if (!(await repo.markSentBack(ctx, reportId))) {
      await throwLostRace(ctx, reportId, 'sendBack');
    }
    await recordAudit(ctx, {
      entityType: 'report',
      entityId: reportId,
      action: transition.auditActions[0],
      changes: {
        status: { old: report.status, new: transition.to },
        assignee_id: { old: report.assigneeId, new: null },
      },
      reason,
    });
    return repo.findById(ctx, reportId);
  });
}

/** A report's audit history, newest first, for anyone who can see the report (A-26). */
export async function history({ knex }, actor, reportId) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const report = await loadFor(ctx, actor, reportId, 'report.history');
    return auditRepo.reportHistory(ctx, reportId, report.createdAt);
  });
}
