import { describe, expect, it } from 'vitest';
import {
  REPORT_ACTIONS,
  TRANSITIONS,
  assertVersion,
  planAssignment,
  planTransition,
} from './statusMachine.js';

// The allowed transitions (docs/RULES.md §2). Every (status, action) pair not listed must fail:
// edits in a locked status with REPORT_LOCKED, everything else with INVALID_TRANSITION.
const ALLOWED = {
  null: { create: 'T1', import: 'T2' },
  draft: { edit: 'T3', submit: 'T4' },
  submitted: { edit: 'T5', assign: 'T6/T7' },
  in_review: { reassign: 'T8', approve: 'T9', reject: 'T10' },
  approved: {},
  rejected: { sendBack: 'T11' },
};
const LOCKED = ['in_review', 'approved', 'rejected'];

const reportIn = (status) => (status === 'null' ? null : { status });
const pairs = Object.keys(ALLOWED).flatMap((status) =>
  REPORT_ACTIONS.map((action) => [status, action]),
);

describe('every status × every action', () => {
  it.each(pairs)('%s + %s', (status, action) => {
    const expectedId = ALLOWED[status][action];
    if (expectedId) {
      expect(planTransition(reportIn(status), action).id).toBe(expectedId);
      return;
    }
    const code =
      action === 'edit' && LOCKED.includes(status) ? 'REPORT_LOCKED' : 'INVALID_TRANSITION';
    expect(() => planTransition(reportIn(status), action)).toThrow(
      expect.objectContaining({
        name: 'ConflictError',
        code,
        details: { currentStatus: status === 'null' ? null : status },
      }),
    );
  });
});

describe('what each transition requires and does', () => {
  it.each([
    ['T1', 'draft', 'none', 'draft', ['report.created'], {}],
    [
      'T2',
      'submitted',
      'none',
      'submit',
      ['report.created', 'report.submitted'],
      { setSubmittedAt: true },
    ],
    ['T3', 'draft', 'none', 'draft', ['report.draft_edited'], {}],
    ['T4', 'submitted', 'none', 'submit', ['report.submitted'], { setSubmittedAt: true }],
    // An edit after submission needs a reason and full validation (FR-REP-5, A-1, EC-REP-5).
    ['T5', 'submitted', 'required', 'submit', ['report.edited'], {}],
    ['T6/T7', 'in_review', 'none', null, ['report.assigned'], { setAssignee: true }],
    ['T8', 'in_review', 'none', null, ['report.reassigned'], { setAssignee: true }],
    // Approve and reject both need a reason (FR-REV-9).
    ['T9', 'approved', 'required', null, ['report.approved'], { setDecidedAt: true }],
    ['T10', 'rejected', 'required', null, ['report.rejected'], { setDecidedAt: true }],
    // Sending back clears the assignee (A-3); its reason is optional.
    [
      'T11',
      'draft',
      'optional',
      null,
      ['report.sent_back'],
      { clearAssignee: true, clearDecidedAt: true },
    ],
  ])('%s', (id, to, reason, validation, auditActions, effects) => {
    const transition = TRANSITIONS.find((t) => t.id === id);
    expect(transition).toMatchObject({ to, reason, validation, auditActions, effects });
  });

  it('cannot be changed by a caller', () => {
    const plan = planTransition({ status: 'draft' }, 'submit');
    expect(() => {
      plan.to = 'approved';
    }).toThrow(TypeError);
  });

  it('treats approved as final (A-4)', () => {
    for (const action of REPORT_ACTIONS) {
      expect(() => planTransition({ status: 'approved' }, action)).toThrow();
    }
  });

  it('explains a refused transition in plain words', () => {
    expect(() => planTransition({ status: 'in_review' }, 'approve')).not.toThrow();
    expect(() => planTransition({ status: 'draft' }, 'approve')).toThrow(
      "A report that is draft can't be approved.",
    );
    expect(() => planTransition({ status: 'in_review' }, 'edit')).toThrow(
      "A report that is in review can't be edited.",
    );
  });

  it('rejects an unknown action', () => {
    expect(() => planTransition({ status: 'draft' }, 'delete')).toThrow(/Unknown report action/);
  });
});

describe('planAssignment', () => {
  const submitted = { status: 'submitted', assigneeId: null };
  const inReview = { status: 'in_review', assigneeId: 'reviewer-1' };

  it('assigns a submitted report', () => {
    expect(planAssignment(submitted, 'reviewer-1', { allowReassign: false })).toMatchObject({
      kind: 'assign',
      transition: { id: 'T6/T7' },
    });
  });

  it('lets an admin reassign a report in review (EC-REV-5)', () => {
    const admin = { allowReassign: true, expectedAssigneeId: 'reviewer-1' };
    expect(planAssignment(inReview, 'reviewer-2', admin)).toMatchObject({
      kind: 'reassign',
      transition: { id: 'T8' },
    });
  });

  it('does nothing when the report already has that reviewer', () => {
    const admin = { allowReassign: true, expectedAssigneeId: 'reviewer-1' };
    expect(planAssignment(inReview, 'reviewer-1', admin)).toEqual({ kind: 'none' });
    expect(planAssignment(inReview, 'reviewer-1', { allowReassign: false })).toEqual({
      kind: 'none',
    });
  });

  it('tells a second reviewer the report is already taken (EC-REV-1)', () => {
    expect(() => planAssignment(inReview, 'reviewer-2', { allowReassign: false })).toThrow(
      expect.objectContaining({ code: 'ALREADY_ASSIGNED', details: { assigneeId: 'reviewer-1' } }),
    );
  });

  it('lets an admin assign a submitted report they saw unassigned', () => {
    const admin = { allowReassign: true, expectedAssigneeId: null };
    expect(planAssignment(submitted, 'reviewer-2', admin)).toMatchObject({ kind: 'assign' });
  });

  it('never turns an admin’s assign into a reassignment after a reviewer claimed it (EC-REV-2)', () => {
    const admin = { allowReassign: true, expectedAssigneeId: null };
    expect(() => planAssignment(inReview, 'reviewer-2', admin)).toThrow(
      expect.objectContaining({ code: 'ALREADY_ASSIGNED', details: { assigneeId: 'reviewer-1' } }),
    );
  });

  it('refuses an admin’s reassign when someone else reassigned it first', () => {
    const admin = { allowReassign: true, expectedAssigneeId: 'reviewer-3' };
    expect(() => planAssignment(inReview, 'reviewer-2', admin)).toThrow(
      expect.objectContaining({ code: 'ALREADY_ASSIGNED' }),
    );
  });

  it('needs an admin to say who they saw assigned', () => {
    expect(() => planAssignment(submitted, 'reviewer-2', { allowReassign: true })).toThrow(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        details: { fields: [expect.objectContaining({ field: 'expectedAssigneeId' })] },
      }),
    );
  });

  it.each(['draft', 'approved', 'rejected'])(
    'refuses to assign a report that is %s (EC-REV-3)',
    (status) => {
      expect(() => planAssignment({ status }, 'reviewer-1', { allowReassign: true })).toThrow(
        expect.objectContaining({ code: 'INVALID_TRANSITION', details: { currentStatus: status } }),
      );
    },
  );
});

describe('assertVersion (EC-REP-1)', () => {
  it('accepts the current version', () => {
    expect(() => assertVersion({ version: 4 }, 4)).not.toThrow();
  });

  it('rejects a stale version, telling the client the current one', () => {
    expect(() => assertVersion({ version: 5 }, 4)).toThrow(
      expect.objectContaining({ code: 'VERSION_CONFLICT', details: { currentVersion: 5 } }),
    );
  });
});
