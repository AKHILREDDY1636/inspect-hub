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
const users = {};
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.otherInspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);
});

afterAll(() => harness.close());

async function createRejected() {
  const report = await createSubmitted(agents.inspector, template.id);
  await setStatus(knex, tenant.id, report.id, 'rejected', { assigneeId: users.reviewer.id });
  return report;
}

const sendBack = (agent, report, body = {}) =>
  agent.post(`/api/reports/${report.id}/send-back`).set(CSRF).send(body);

describe('POST /api/reports/:id/send-back (T11)', () => {
  it.each(['inspector', 'admin'])(
    'lets the %s move a rejected report back to draft, clearing assignee and decision',
    async (who) => {
      const report = await createRejected();
      const res = await sendBack(agents[who], report, { reason: ' Add the roof photos ' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'draft', assignee: null, decidedAt: null });
      expect((await auditEntries(knex, tenant.id, report.id)).at(-1)).toEqual({
        actorId: users[who].id,
        action: 'report.sent_back',
        changes: {
          status: { old: 'rejected', new: 'draft' },
          assignee_id: { old: users.reviewer.id, new: null },
        },
        reason: 'Add the roof photos',
      });
    },
  );

  it('takes the reason as optional (A-2)', async () => {
    const report = await createRejected();
    const res = await sendBack(agents.inspector, report);
    expect(res.status).toBe(200);
    expect((await auditEntries(knex, tenant.id, report.id)).at(-1).reason).toBeNull();
  });

  it('lets the inspector edit and resubmit afterwards', async () => {
    const report = await createRejected();
    const back = await sendBack(agents.inspector, report);
    expect(back.body.allowedActions).toEqual(['edit', 'submit']);
    const res = await agents.inspector
      .post(`/api/reports/${report.id}/submit`)
      .set(CSRF)
      .send({ version: back.body.version });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('submitted');
  });

  it('answers 403 to a reviewer, even the assigned one (EC-REP-11)', async () => {
    const report = await createRejected();
    const res = await sendBack(agents.reviewer, report);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('answers 404 to another inspector, who can’t see the report (EC-REP-11, EC-TEN-6)', async () => {
    const report = await createRejected();
    expect((await sendBack(agents.otherInspector, report)).status).toBe(404);
  });

  it.each(['draft', 'submitted', 'in_review', 'approved'])(
    'refuses a %s report with 409 INVALID_TRANSITION (EC-REP-10)',
    async (status) => {
      const report =
        status === 'draft'
          ? await createDraft(agents.inspector, template.id)
          : await createSubmitted(agents.inspector, template.id);
      if (status !== 'draft' && status !== 'submitted') {
        await setStatus(knex, tenant.id, report.id, status, { assigneeId: users.reviewer.id });
      }
      const res = await sendBack(agents.inspector, report);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_TRANSITION',
        details: { currentStatus: status },
      });
    },
  );

  it('lets only one of two concurrent send-backs through, with one audit entry', async () => {
    const report = await createRejected();
    const results = await Promise.all([
      sendBack(agents.inspector, report),
      sendBack(agents.admin, report),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const sentBack = (await auditEntries(knex, tenant.id, report.id)).filter(
      (entry) => entry.action === 'report.sent_back',
    );
    expect(sentBack).toHaveLength(1);
  });
});
