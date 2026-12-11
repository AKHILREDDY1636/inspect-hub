import { expect, it } from 'vitest';
import { availableActions } from './reportActions.js';

const admin = { id: 'admin-1', role: 'admin' };
const inspector = { id: 'inspector-1', role: 'inspector' };
const reviewer = { id: 'reviewer-1', role: 'reviewer' };
const otherReviewer = { id: 'reviewer-2', role: 'reviewer' };

const report = (status, assigneeId = null) => ({ status, inspectorId: inspector.id, assigneeId });

it.each([
  ['the owner, on a draft', inspector, report('draft'), ['edit', 'submit']],
  ['the owner, on a submitted report', inspector, report('submitted'), ['edit']],
  ['the owner, on a report in review', inspector, report('in_review', reviewer.id), []],
  ['the owner, on a rejected report', inspector, report('rejected', reviewer.id), ['sendBack']],
  ['a reviewer, on a submitted report', reviewer, report('submitted'), ['assign']],
  ['the assigned reviewer', reviewer, report('in_review', reviewer.id), ['approve', 'reject']],
  ['another reviewer', otherReviewer, report('in_review', reviewer.id), []],
  ['a reviewer, on a draft', reviewer, report('draft'), []],
  ['an admin, on a submitted report', admin, report('submitted'), ['assign']],
  ['an admin, on a report in review', admin, report('in_review', reviewer.id), ['reassign']],
  ['an admin, on a rejected report', admin, report('rejected', reviewer.id), ['sendBack']],
  ['anyone, on an approved report', admin, report('approved', reviewer.id), []],
])('%s', (_, actor, target, expected) => {
  expect(availableActions(actor, target)).toEqual(expected);
});
