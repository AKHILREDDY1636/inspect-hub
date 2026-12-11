import { describe, expect, it } from 'vitest';
import { planFieldFilter, planQueue, queueView } from './queueFilters.js';
import { validateDefinition } from './templateDefinition.js';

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

describe('planQueue and the field-value filter', () => {
  it('needs templateId, field and value together (EC-REV-10)', () => {
    expect(problemsOf(() => planQueue(reviewer, { field: 'roof_condition' }, null))).toEqual({
      code: 'INVALID_FILTER',
      fields: [
        ['templateId', 'REQUIRED'],
        ['value', 'REQUIRED'],
      ],
    });
    expect(
      problemsOf(() => planQueue(reviewer, { value: 'poor', templateId: 't' }, null)).fields,
    ).toEqual([['field', 'REQUIRED']]);
  });
});

describe('planFieldFilter', () => {
  const definition = (fields) =>
    validateDefinition({ sections: [{ key: 'main', title: 'Main', fields }] }).value;
  const condition = {
    key: 'condition',
    label: 'Condition',
    type: 'select',
    rules: { options: ['good', 'poor'] },
  };
  const rating = { key: 'rating', label: 'Rating', type: 'number' };
  const ratingAsSelect = {
    key: 'rating',
    label: 'Rating',
    type: 'select',
    rules: { options: ['low', 'high'] },
  };
  const solar = { key: 'solar', label: 'Solar', type: 'yesno' };

  it('converts the text value to the field’s type, as for a CSV cell (A-11)', () => {
    const versions = [{ id: 'v1', definition: definition([condition, rating, solar]) }];
    expect(planFieldFilter('condition', 'Poor', versions)).toEqual([
      { versionIds: ['v1'], json: '{"condition":"poor"}' },
    ]);
    expect(planFieldFilter('rating', '25', versions)[0].json).toBe('{"rating":25}');
    expect(planFieldFilter('solar', 'yes', versions)[0].json).toBe('{"solar":true}');
  });

  it('matches only the versions that have the field (EC-TPL-5)', () => {
    const versions = [
      { id: 'v1', definition: definition([condition]) },
      { id: 'v2', definition: definition([condition, solar]) },
    ];
    expect(planFieldFilter('solar', 'no', versions)).toEqual([
      { versionIds: ['v2'], json: '{"solar":false}' },
    ]);
    expect(planFieldFilter('condition', 'good', versions)).toEqual([
      { versionIds: ['v1', 'v2'], json: '{"condition":"good"}' },
    ]);
  });

  it('matches only versions where the value converts, when the type changes (EC-TPL-5)', () => {
    const versions = [
      { id: 'v1', definition: definition([rating]) },
      { id: 'v2', definition: definition([ratingAsSelect]) },
    ];
    expect(planFieldFilter('rating', '5', versions)).toEqual([
      { versionIds: ['v1'], json: '{"rating":5}' },
    ]);
    expect(planFieldFilter('rating', 'HIGH', versions)).toEqual([
      { versionIds: ['v2'], json: '{"rating":"high"}' },
    ]);
  });

  it('refuses a field no version has, and a value no version accepts (EC-REV-10)', () => {
    const versions = [{ id: 'v1', definition: definition([condition]) }];
    expect(problemsOf(() => planFieldFilter('colour', 'red', versions))).toEqual({
      code: 'INVALID_FILTER',
      fields: [['field', 'UNKNOWN_FIELD']],
    });
    expect(problemsOf(() => planFieldFilter('condition', 'awful', versions))).toEqual({
      code: 'INVALID_FILTER',
      fields: [['value', 'INVALID_OPTION']],
    });
    expect(problemsOf(() => planFieldFilter('condition', '  ', versions)).fields).toEqual([
      ['value', 'REQUIRED'],
    ]);
  });
});
