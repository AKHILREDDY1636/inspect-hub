import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  auditEntries,
  createDraft,
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  signIn,
} from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let template;
const users = {};
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  users.otherReviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);
});

afterAll(() => harness.close());

async function createInReview(reviewer = agents.reviewer) {
  const report = await createSubmitted(agents.inspector, template.id);
  const res = await reviewer.post(`/api/reports/${report.id}/assign`).set(CSRF).send({});
  return res.body;
}

const decide = (agent, report, body) =>
  agent.post(`/api/reports/${report.id}/decision`).set(CSRF).send(body);

const decisionEntries = async (reportId) =>
  (await auditEntries(knex, tenant.id, reportId)).filter((entry) =>
    ['report.approved', 'report.rejected'].includes(entry.action),
  );

describe('POST /api/reports/:id/decision (T9, T10, FR-REV-8, FR-REV-9)', () => {
  it.each([
    ['approve', 'approved', 'report.approved'],
    ['reject', 'rejected', 'report.rejected'],
  ])('lets the assigned reviewer %s with a reason', async (decision, status, action) => {
    const report = await createInReview();
    const res = await decide(agents.reviewer, report, {
      decision,
      reason: ' Roof photos are clear. ',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status,
      version: report.version + 1,
      decidedAt: expect.any(String),
      allowedActions: [],
    });
    expect(await decisionEntries(report.id)).toEqual([
      {
        actorId: users.reviewer.id,
        action,
        changes: { status: { old: 'in_review', new: status } },
        reason: 'Roof photos are clear.',
      },
    ]);
  });

  it.each([
    ['no reason', {}],
    ['an empty reason', { reason: '' }],
    ['a whitespace-only reason', { reason: ' \t ' }],
  ])('refuses %s with 422 REASON_REQUIRED, writing nothing (EC-REV-7)', async (_, body) => {
    const report = await createInReview();
    const res = await decide(agents.reviewer, report, { decision: 'approve', ...body });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('REASON_REQUIRED');
    expect(await decisionEntries(report.id)).toEqual([]);
    expect((await agents.reviewer.get(`/api/reports/${report.id}`)).body.status).toBe('in_review');
  });

  it('refuses an unknown decision with 422 VALIDATION_FAILED', async () => {
    const report = await createInReview();
    const res = await decide(agents.reviewer, report, { decision: 'maybe', reason: 'Unsure' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses a reviewer who isn’t assigned with 403 (EC-REV-6)', async () => {
    const report = await createInReview();
    const res = await decide(agents.otherReviewer, report, { decision: 'approve', reason: 'Fine' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses a reviewer who was just reassigned away with 403 (EC-REV-6)', async () => {
    const report = await createInReview();
    await agents.admin
      .post(`/api/reports/${report.id}/assign`)
      .set(CSRF)
      .send({ assigneeId: users.otherReviewer.id, expectedAssigneeId: report.assignee.id });
    const res = await decide(agents.reviewer, report, { decision: 'reject', reason: 'Late' });
    expect(res.status).toBe(403);
    const ok = await decide(agents.otherReviewer, report, { decision: 'approve', reason: 'Fine' });
    expect(ok.status).toBe(200);
  });

  it('refuses an admin, who never decides, with 403 (A-9)', async () => {
    const report = await createInReview();
    const res = await decide(agents.admin, report, { decision: 'approve', reason: 'Fine' });
    expect(res.status).toBe(403);
  });

  it('answers 403 for a submitted report nobody is assigned to (permission before status)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await decide(agents.reviewer, report, { decision: 'approve', reason: 'Fine' });
    expect(res.status).toBe(403);
  });

  it('answers 404 for a draft, which a reviewer can’t see', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await decide(agents.reviewer, draft, { decision: 'approve', reason: 'Fine' });
    expect(res.status).toBe(404);
  });

  it('refuses a second decision with 409 INVALID_TRANSITION (EC-REV-8, EC-REP-10)', async () => {
    const report = await createInReview();
    await decide(agents.reviewer, report, { decision: 'approve', reason: 'Fine' });
    const res = await decide(agents.reviewer, report, {
      decision: 'reject',
      reason: 'Changed my mind',
    });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { currentStatus: 'approved' },
    });
  });

  it('applies exactly one of two racing decisions, with one audit entry (EC-REV-8)', async () => {
    const report = await createInReview();
    const results = await Promise.all([
      decide(agents.reviewer, report, { decision: 'approve', reason: 'Fine' }),
      decide(agents.reviewer, report, { decision: 'reject', reason: 'Not fine' }),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await decisionEntries(report.id)).toHaveLength(1);
  });

  it('leads, after a rejection, to send-back and resubmission', async () => {
    const report = await createInReview();
    await decide(agents.reviewer, report, { decision: 'reject', reason: 'Add photos' });
    const back = await agents.inspector
      .post(`/api/reports/${report.id}/send-back`)
      .set(CSRF)
      .send({});
    expect(back.body.status).toBe('draft');
    const res = await agents.inspector
      .post(`/api/reports/${report.id}/submit`)
      .set(CSRF)
      .send({ version: back.body.version });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('submitted');
  });
});
