import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  auditEntries,
  createDraft,
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  setStatus,
  signIn,
} from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let template;
let foreignReviewer;
const users = {};
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer', displayName: 'Rui' });
  users.otherReviewer = await createUser(knex, tenant.id, {
    role: 'reviewer',
    displayName: 'Rita',
  });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);

  const foreign = await createTestTenant();
  foreignReviewer = await createUser(knex, foreign.id, { role: 'reviewer' });
});

afterAll(() => harness.close());

const assign = (agent, report, body = {}) =>
  agent.post(`/api/reports/${report.id}/assign`).set(CSRF).send(body);

const assignmentEntries = async (reportId) =>
  (await auditEntries(knex, tenant.id, reportId)).filter((entry) =>
    ['report.assigned', 'report.reassigned'].includes(entry.action),
  );

describe('a reviewer assigning a report to themselves (T6, FR-REV-5)', () => {
  it('moves it to in_review, assigned to them, and records report.assigned (FR-REV-7)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await assign(agents.reviewer, report);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'in_review',
      version: report.version + 1,
      assignee: { id: users.reviewer.id, displayName: 'Rui' },
      allowedActions: ['approve', 'reject'],
    });
    expect(await assignmentEntries(report.id)).toEqual([
      {
        actorId: users.reviewer.id,
        action: 'report.assigned',
        changes: {
          status: { old: 'submitted', new: 'in_review' },
          assignee_id: { old: null, new: users.reviewer.id },
        },
        reason: null,
      },
    ]);
  });

  it('lets exactly one of two reviewers win; the other gets 409 ALREADY_ASSIGNED (EC-REV-1)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const results = await Promise.all([
      assign(agents.reviewer, report),
      assign(agents.otherReviewer, report),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const winner = results.find((res) => res.status === 200);
    const loser = results.find((res) => res.status === 409);
    expect(loser.body.error).toMatchObject({
      code: 'ALREADY_ASSIGNED',
      details: { assigneeId: winner.body.assignee.id },
    });
    expect(await assignmentEntries(report.id)).toHaveLength(1);
  });

  it('refuses a report someone else already took with 409 ALREADY_ASSIGNED', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    await assign(agents.reviewer, report);
    const res = await assign(agents.otherReviewer, report);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ALREADY_ASSIGNED',
      details: { assigneeId: users.reviewer.id },
    });
  });

  it.each(['approved', 'rejected'])(
    'refuses a report that is %s with 409 and its status (EC-REV-3)',
    async (status) => {
      const report = await createSubmitted(agents.inspector, template.id);
      await setStatus(knex, tenant.id, report.id, status, { assigneeId: users.otherReviewer.id });
      const res = await assign(agents.reviewer, report);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_TRANSITION',
        details: { currentStatus: status },
      });
    },
  );

  it('answers 404 for a draft, which reviewers can’t see (EC-REV-3, A-10)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    expect((await assign(agents.reviewer, draft)).status).toBe(404);
  });

  it('refuses a reviewer who names an assignee, even themselves, with 403', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    for (const assigneeId of [users.otherReviewer.id, users.reviewer.id]) {
      const res = await assign(agents.reviewer, report, { assigneeId });
      expect(res.status).toBe(403);
    }
  });
});

describe('an admin assigning and reassigning (T7, T8, FR-REV-6, FR-REV-10)', () => {
  it('assigns a submitted report to a reviewer', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await assign(agents.admin, report, {
      assigneeId: users.otherReviewer.id,
      expectedAssigneeId: null,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'in_review',
      assignee: { id: users.otherReviewer.id },
      allowedActions: ['reassign'],
    });
    expect((await assignmentEntries(report.id))[0]).toMatchObject({
      actorId: users.admin.id,
      action: 'report.assigned',
    });
  });

  it('reassigns an in-review report, recording the old and new reviewer (EC-REV-5)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    await assign(agents.reviewer, report);
    const res = await assign(agents.admin, report, {
      assigneeId: users.otherReviewer.id,
      expectedAssigneeId: users.reviewer.id,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'in_review',
      assignee: { id: users.otherReviewer.id },
    });
    expect((await assignmentEntries(report.id)).at(-1)).toEqual({
      actorId: users.admin.id,
      action: 'report.reassigned',
      changes: { assignee_id: { old: users.reviewer.id, new: users.otherReviewer.id } },
      reason: null,
    });
  });

  it('changes and records nothing when reassigning to the current reviewer', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const assigned = await assign(agents.reviewer, report);
    const res = await assign(agents.admin, report, {
      assigneeId: users.reviewer.id,
      expectedAssigneeId: users.reviewer.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.version).toBe(assigned.body.version);
    expect(await assignmentEntries(report.id)).toHaveLength(1);
  });

  it('can reassign a removed reviewer’s report (EC-USR-7, A-8)', async () => {
    const leaving = await createUser(knex, tenant.id, { role: 'reviewer' });
    const report = await createSubmitted(agents.inspector, template.id);
    await assign(await signIn(app, tenant, leaving), report);
    await agents.admin.delete(`/api/users/${leaving.id}`).set(CSRF);

    const res = await assign(agents.admin, report, {
      assigneeId: users.reviewer.id,
      expectedAssigneeId: leaving.id,
    });
    expect(res.status).toBe(200);
    expect(res.body.assignee.id).toBe(users.reviewer.id);
  });

  it('loses a race with a reviewer with 409, never silently reassigning (EC-REV-2)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const results = await Promise.all([
      assign(agents.reviewer, report),
      assign(agents.admin, report, {
        assigneeId: users.otherReviewer.id,
        expectedAssigneeId: null,
      }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(results.find((res) => res.status === 409).body.error.code).toBe('ALREADY_ASSIGNED');
    expect(await assignmentEntries(report.id)).toHaveLength(1);
  });

  it.each([
    ['an inspector', () => users.inspector.id],
    ['an admin', () => users.admin.id],
    [
      'a removed reviewer',
      async () => (await createUser(knex, tenant.id, { role: 'reviewer', active: false })).id,
    ],
    ['another tenant’s reviewer', () => foreignReviewer.id],
    ['nobody', () => '00000000-0000-4000-8000-000000000000'],
  ])(
    'refuses %s as assignee with 422 INVALID_REFERENCE, writing nothing (EC-REV-4, EC-TEN-2)',
    async (_, target) => {
      const report = await createSubmitted(agents.inspector, template.id);
      const res = await assign(agents.admin, report, {
        assigneeId: await target(),
        expectedAssigneeId: null,
      });
      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_REFERENCE',
        details: { field: 'assigneeId' },
      });
      expect(await assignmentEntries(report.id)).toEqual([]);
      expect((await agents.admin.get(`/api/reports/${report.id}`)).body.status).toBe('submitted');
    },
  );

  it('refuses an admin who saw it unassigned once a reviewer has claimed it, writing nothing (EC-REV-2)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    await assign(agents.reviewer, report);
    const res = await assign(agents.admin, report, {
      assigneeId: users.otherReviewer.id,
      expectedAssigneeId: null,
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'ALREADY_ASSIGNED',
      details: { assigneeId: users.reviewer.id },
    });
    expect(await assignmentEntries(report.id)).toHaveLength(1);
    const after = (await agents.admin.get(`/api/reports/${report.id}`)).body;
    expect(after.assignee.id).toBe(users.reviewer.id);
  });

  it('needs an admin to say who they saw assigned, with 422', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await assign(agents.admin, report, { assigneeId: users.otherReviewer.id });
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'expectedAssigneeId' }),
    ]);
  });

  it('needs an assignee with 422', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await assign(agents.admin, report);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });
});

describe('who may assign', () => {
  it('refuses the inspector who owns the report with 403 (EC-TEN-8)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    expect((await assign(agents.inspector, report)).status).toBe(403);
  });
});
