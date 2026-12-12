import { ConflictError, ERROR_CODES, ValidationError } from './errors.js';

// When an action may happen (docs/RULES.md §2): one row per transition, T1–T11. The repositories'
// conditional UPDATEs enforce the same rules in the database (docs/DATA_MODEL.md §8).
//   reason:     'required' | 'optional' | 'none'
//   validation: the validateAnswers mode for the transition, or null if answers aren't validated
//   effects:    what else changes on the report besides its status
const TRANSITIONS = Object.freeze(
  [
    {
      id: 'T1',
      action: 'create',
      from: null,
      to: 'draft',
      reason: 'none',
      validation: 'draft',
      auditActions: ['report.created'],
      effects: {},
    },
    {
      id: 'T2',
      action: 'import',
      from: null,
      to: 'submitted',
      reason: 'none',
      validation: 'submit',
      auditActions: ['report.created', 'report.submitted'],
      effects: { setSubmittedAt: true },
    },
    {
      id: 'T3',
      action: 'edit',
      from: 'draft',
      to: 'draft',
      reason: 'none',
      validation: 'draft',
      auditActions: ['report.draft_edited'],
      effects: {},
    },
    {
      id: 'T4',
      action: 'submit',
      from: 'draft',
      to: 'submitted',
      reason: 'none',
      validation: 'submit',
      auditActions: ['report.submitted'],
      effects: { setSubmittedAt: true },
    },
    {
      id: 'T5',
      action: 'edit',
      from: 'submitted',
      to: 'submitted',
      reason: 'required',
      validation: 'submit',
      auditActions: ['report.edited'],
      effects: {},
    },
    {
      id: 'T6/T7',
      action: 'assign',
      from: 'submitted',
      to: 'in_review',
      reason: 'none',
      validation: null,
      auditActions: ['report.assigned'],
      effects: { setAssignee: true },
    },
    {
      id: 'T8',
      action: 'reassign',
      from: 'in_review',
      to: 'in_review',
      reason: 'none',
      validation: null,
      auditActions: ['report.reassigned'],
      effects: { setAssignee: true },
    },
    {
      id: 'T9',
      action: 'approve',
      from: 'in_review',
      to: 'approved',
      reason: 'required',
      validation: null,
      auditActions: ['report.approved'],
      effects: { setDecidedAt: true },
    },
    {
      id: 'T10',
      action: 'reject',
      from: 'in_review',
      to: 'rejected',
      reason: 'required',
      validation: null,
      auditActions: ['report.rejected'],
      effects: { setDecidedAt: true },
    },
    {
      id: 'T11',
      action: 'sendBack',
      from: 'rejected',
      to: 'draft',
      reason: 'optional',
      validation: null,
      auditActions: ['report.sent_back'],
      effects: { clearAssignee: true, clearDecidedAt: true },
    },
  ].map((transition) => Object.freeze(transition)),
);

// How each action reads in an error message ("can't be approved").
const PAST_TENSE = Object.freeze({
  create: 'created',
  import: 'imported',
  edit: 'edited',
  submit: 'submitted',
  assign: 'assigned',
  reassign: 'reassigned',
  approve: 'approved',
  reject: 'rejected',
  sendBack: 'sent back',
});

export const REPORT_ACTIONS = Object.freeze([
  'create',
  'import',
  'edit',
  'submit',
  'assign',
  'reassign',
  'approve',
  'reject',
  'sendBack',
]);

/**
 * The transition `action` makes from the report's current status. `report` is null for actions
 * that create a report. Throws REPORT_LOCKED for an edit in a locked status (in_review, approved,
 * rejected), and INVALID_TRANSITION for anything else the table doesn't allow. Both carry
 * details.currentStatus.
 */
export function planTransition(report, action) {
  if (!REPORT_ACTIONS.includes(action)) throw new Error(`Unknown report action: ${action}`);
  const from = report?.status ?? null;
  const transition = TRANSITIONS.find((t) => t.action === action && t.from === from);
  if (transition) return transition;

  if (action === 'edit' && from !== null) {
    throw new ConflictError(
      ERROR_CODES.REPORT_LOCKED,
      `A report that is ${from.replace('_', ' ')} can't be edited.`,
      { currentStatus: from },
    );
  }
  throw new ConflictError(
    ERROR_CODES.INVALID_TRANSITION,
    from === null
      ? `A report must exist before it can be ${PAST_TENSE[action]}.`
      : `A report that is ${from.replace('_', ' ')} can't be ${PAST_TENSE[action]}.`,
    { currentStatus: from },
  );
}

/**
 * What assigning `assigneeId` does to the report:
 *   submitted                      → 'assign'   (T6/T7)
 *   in_review, same assignee       → 'none'     (nothing changes, nothing is audited)
 *   in_review, other assignee      → 'reassign' (T8) if allowed, else ALREADY_ASSIGNED
 *   any other status               → INVALID_TRANSITION
 * `allowReassign` is true for admins only; whether the actor may assign at all is permissions'.
 * An admin also says who was assigned when they chose (`expectedAssigneeId`, null for nobody). If
 * that has changed, it's ALREADY_ASSIGNED: an admin's request never silently turns into a
 * reassignment because a reviewer claimed the report a moment earlier (EC-REV-2).
 */
export function planAssignment(report, assigneeId, { allowReassign, expectedAssigneeId }) {
  const assignable = report.status === 'submitted' || report.status === 'in_review';
  if (allowReassign && assignable) {
    if (expectedAssigneeId === undefined) {
      throw ValidationError.fields([
        {
          field: 'expectedAssigneeId',
          code: 'REQUIRED',
          message: 'Say who was assigned when you chose: a reviewer, or null for nobody.',
        },
      ]);
    }
    if ((report.assigneeId ?? null) !== expectedAssigneeId) {
      throw new ConflictError(
        ERROR_CODES.ALREADY_ASSIGNED,
        'Another reviewer has already taken this report.',
        { assigneeId: report.assigneeId },
      );
    }
  }
  if (report.status === 'in_review') {
    if (report.assigneeId === assigneeId) return { kind: 'none' };
    if (allowReassign) return { kind: 'reassign', transition: planTransition(report, 'reassign') };
    throw new ConflictError(
      ERROR_CODES.ALREADY_ASSIGNED,
      'Another reviewer has already taken this report.',
      { assigneeId: report.assigneeId },
    );
  }
  // Returns T6/T7 for a submitted report; throws INVALID_TRANSITION for every other status.
  return { kind: 'assign', transition: planTransition(report, 'assign') };
}

/** Optimistic locking: the client must have seen the current version (checked after the status). */
export function assertVersion(report, clientVersion) {
  if (report.version !== clientVersion) {
    throw new ConflictError(
      ERROR_CODES.VERSION_CONFLICT,
      'This report was changed by someone else. Reload it to see the latest version.',
      { currentVersion: report.version },
    );
  }
}

export { TRANSITIONS };
