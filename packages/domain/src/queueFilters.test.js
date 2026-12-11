import { describe, expect, it } from 'vitest';
import { planQueue, queueView } from './queueFilters.js';

const admin = { id: 'admin-1', role: 'admin' };
const reviewer = { id: 'reviewer-1', role: 'reviewer' };

const problemsOf = (fn) => {
  try {
    fn();
  } catch (error) {
    return {
      code: error.code,
      fields: error.details?.fields?.map(({ field, code }) => [field, code]),
    };
  }
  throw new Error('expected an error');
};

describe('queueView', () => {
  it('pages reviewers by submission and admins by creation, drafts for admins only (A-10)', () => {
    expect(queueView(reviewer)).toEqual({
      kind: 's',
      sortKey: 'submittedAt',
      includesDrafts: false,
    });
    expect(queueView(admin)).toEqual({ kind: 'c', sortKey: 'createdAt', includesDrafts: true });
  });
});

describe('planQueue', () => {
  it('resolves assigneeId "me" to the caller', () => {
    expect(planQueue(reviewer, { assigneeId: 'me' }, null).assigneeId).toBe('reviewer-1');
  });

  it('turns an inclusive date range into a half-open UTC range (A-13)', () => {
    const plan = planQueue(
      reviewer,
      { submittedFrom: '2026-12-01', submittedTo: '2026-12-31' },
      null,
    );
    expect(plan.submittedFrom).toBe('2026-12-01T00:00:00.000Z');
    expect(plan.submittedBefore).toBe('2027-01-01T00:00:00.000Z');
  });

  it('accepts a single-day range', () => {
    const plan = planQueue(admin, { submittedFrom: '2026-02-28', submittedTo: '2026-02-28' }, null);
    expect(plan.submittedBefore).toBe('2026-03-01T00:00:00.000Z');
  });

  it('lets an admin ask for drafts but not a reviewer (A-10, EC-REV-10)', () => {
    expect(planQueue(admin, { status: 'draft' }, null).status).toBe('draft');
    expect(problemsOf(() => planQueue(reviewer, { status: 'draft' }, null))).toEqual({
      code: 'INVALID_FILTER',
      fields: [['status', 'INVALID_OPTION']],
    });
  });

  it('lists every date problem at once (EC-REV-10)', () => {
    expect(
      problemsOf(() =>
        planQueue(reviewer, { submittedFrom: '2026-02-30', submittedTo: '2026-13-01' }, null),
      ),
    ).toEqual({
      code: 'INVALID_FILTER',
      fields: [
        ['submittedFrom', 'INVALID_DATE'],
        ['submittedTo', 'INVALID_DATE'],
      ],
    });
  });

  it('refuses a "from" date after the "to" date (EC-REV-10)', () => {
    expect(
      problemsOf(() =>
        planQueue(reviewer, { submittedFrom: '2026-12-02', submittedTo: '2026-12-01' }, null),
      ),
    ).toEqual({ code: 'INVALID_FILTER', fields: [['submittedTo', 'BELOW_MIN']] });
  });

  it('refuses a cursor issued for the other view with INVALID_CURSOR', () => {
    const cursor = { kind: 'c', sortKey: '2026-12-01T00:00:00.000Z', id: 'x' };
    expect(problemsOf(() => planQueue(reviewer, {}, cursor)).code).toBe('INVALID_CURSOR');
    expect(planQueue(admin, {}, cursor).after).toBe(cursor);
  });
});
