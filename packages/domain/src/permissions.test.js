import { describe, expect, it } from 'vitest';
import { can, importListScope, reportListScope } from './permissions.js';

const admin = { id: 'admin-1', role: 'admin' };
const inspector = { id: 'inspector-1', role: 'inspector' };
const otherInspector = { id: 'inspector-2', role: 'inspector' };
const reviewer = { id: 'reviewer-1', role: 'reviewer' };
const otherReviewer = { id: 'reviewer-2', role: 'reviewer' };

const report = (status, assigneeId = null) => ({ inspectorId: inspector.id, assigneeId, status });
const ALLOWED = { visible: true, allowed: true };
const FORBIDDEN = { visible: true, allowed: false };
const HIDDEN = { visible: false, allowed: false };

describe('actions that depend only on the role', () => {
  it.each([
    ['user.list', admin, ALLOWED],
    ['user.list', inspector, FORBIDDEN],
    ['user.add', reviewer, FORBIDDEN],
    ['user.changeRole', admin, ALLOWED],
    ['user.remove', inspector, FORBIDDEN],
    ['user.directory', reviewer, ALLOWED],
    ['template.read', inspector, ALLOWED],
    ['template.write', admin, ALLOWED],
    ['template.write', reviewer, FORBIDDEN],
    ['report.create', inspector, ALLOWED],
    ['report.create', admin, FORBIDDEN],
    ['report.listMine', inspector, ALLOWED],
    ['report.listMine', admin, FORBIDDEN],
    ['report.listMine', reviewer, FORBIDDEN],
    ['queue.view', reviewer, ALLOWED],
    ['queue.view', admin, ALLOWED],
    ['queue.view', inspector, FORBIDDEN],
    ['import.create', inspector, ALLOWED],
    ['import.create', reviewer, FORBIDDEN],
    ['import.list', admin, ALLOWED],
    ['import.list', inspector, ALLOWED],
    ['import.list', reviewer, FORBIDDEN],
    ['audit.view', admin, ALLOWED],
    ['audit.view', reviewer, FORBIDDEN],
  ])('%s by %o', (action, actor, expected) => {
    expect(can(actor, action)).toEqual(expected);
  });
});

describe('seeing a report', () => {
  it.each([
    ['admin sees a draft', admin, report('draft'), ALLOWED],
    ['the owner sees their draft', inspector, report('draft'), ALLOWED],
    ["another inspector doesn't see it (EC-TEN-6)", otherInspector, report('submitted'), HIDDEN],
    ["a reviewer doesn't see a draft (EC-TEN-7, A-10)", reviewer, report('draft'), HIDDEN],
    ['a reviewer sees a submitted report', reviewer, report('submitted'), ALLOWED],
    ['a reviewer sees an approved report', reviewer, report('approved', reviewer.id), ALLOWED],
  ])('%s', (_, actor, target, expected) => {
    expect(can(actor, 'report.view', target)).toEqual(expected);
    expect(can(actor, 'report.history', target)).toEqual(expected);
  });
});

describe('acting on a report', () => {
  it.each([
    // edit and submit: only the owning inspector (A-1)
    ['report.edit', inspector, report('draft'), ALLOWED],
    ['report.edit', admin, report('draft'), FORBIDDEN],
    ['report.edit', reviewer, report('submitted'), FORBIDDEN],
    ['report.edit', otherInspector, report('draft'), HIDDEN],
    ['report.submit', inspector, report('draft'), ALLOWED],
    ['report.submit', admin, report('draft'), FORBIDDEN],
    // send back: the owner or an admin (A-2, EC-REP-11)
    ['report.sendBack', inspector, report('rejected', reviewer.id), ALLOWED],
    ['report.sendBack', admin, report('rejected', reviewer.id), ALLOWED],
    ['report.sendBack', reviewer, report('rejected', reviewer.id), FORBIDDEN],
    // reassign: admins only (A-8)
    ['report.reassign', admin, report('in_review', reviewer.id), ALLOWED],
    ['report.reassign', reviewer, report('in_review', reviewer.id), FORBIDDEN],
    // decide: only the assigned reviewer, never an admin (A-9, EC-REV-6)
    ['report.decide', reviewer, report('in_review', reviewer.id), ALLOWED],
    ['report.decide', otherReviewer, report('in_review', reviewer.id), FORBIDDEN],
    ['report.decide', admin, report('in_review', reviewer.id), FORBIDDEN],
    ['report.decide', inspector, report('in_review', reviewer.id), FORBIDDEN],
  ])('%s by %o on %o', (action, actor, target, expected) => {
    expect(can(actor, action, target)).toEqual(expected);
  });

  it.each([
    ['a reviewer assigns to themselves', reviewer, reviewer.id, ALLOWED],
    ['a reviewer assigns to someone else', reviewer, otherReviewer.id, FORBIDDEN],
    ['an admin assigns to a reviewer', admin, reviewer.id, ALLOWED],
    ['an inspector assigns their own report (EC-TEN-8)', inspector, reviewer.id, FORBIDDEN],
  ])('%s', (_, actor, assigneeId, expected) => {
    expect(can(actor, 'report.assign', report('submitted'), { assigneeId })).toEqual(expected);
  });
});

describe('seeing an import', () => {
  const upload = { uploadedBy: inspector.id };

  it.each([
    ['the uploader', inspector, ALLOWED],
    ['an admin', admin, ALLOWED],
    ['another inspector', otherInspector, HIDDEN],
    ['a reviewer', reviewer, HIDDEN],
  ])('%s', (_, actor, expected) => {
    expect(can(actor, 'import.view', upload)).toEqual(expected);
  });
});

it('rejects an unknown action, so a typo cannot silently deny or allow', () => {
  expect(() => can(admin, 'report.delete', report('draft'))).toThrow(/Unknown permission action/);
});

it.each([
  [admin, { all: true }],
  [inspector, { inspectorId: inspector.id }],
  [reviewer, { excludeDrafts: true }],
])('list scope for %o', (actor, expected) => {
  expect(reportListScope(actor)).toEqual(expected);
});

describe('importListScope', () => {
  it('gives an admin the whole tenant and an inspector their own uploads', () => {
    expect(importListScope(admin)).toEqual({ all: true });
    expect(importListScope(inspector)).toEqual({ uploadedBy: 'inspector-1' });
  });
});
