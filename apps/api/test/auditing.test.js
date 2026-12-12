import { createKnex, withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testOwnerUrl } from '../../../test/env.js';
import { CSRF, createTestApp } from './helpers.js';
import {
  completeAnswers,
  createDraft,
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  signIn,
} from './factories.js';

// The audit guarantees across report use cases: a failing request writes nothing, and a change
// never exists without its entry (EC-AUD-1).

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let template;
let otherTemplate;
let inspectorId;
let otherReviewerId;
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  const admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, admin);
  const other = await createTestTenant();
  otherTemplate = await createTemplate(
    knex,
    other.id,
    await createUser(knex, other.id, { role: 'admin' }),
  );
  const inspector = await createUser(knex, tenant.id, { role: 'inspector' });
  inspectorId = inspector.id;
  agents.inspector = await signIn(app, tenant, inspector);
  otherReviewerId = (await createUser(knex, tenant.id, { role: 'reviewer' })).id;
  agents.reviewer = await signIn(
    app,
    tenant,
    await createUser(knex, tenant.id, { role: 'reviewer' }),
  );
  agents.admin = await signIn(app, tenant, admin);
});

afterAll(() => harness.close());

async function tenantAuditCount() {
  const [row] = await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
    trx('auditLog').count({ n: '*' }),
  );
  return Number(row.n);
}

describe('a failing request writes no audit entry', () => {
  // Each case prepares its report, then returns the request that must fail.
  const failures = [
    [
      'create by a reviewer (403)',
      403,
      async () => () =>
        agents.reviewer.post('/api/reports').set(CSRF).send({ templateId: template.id }),
    ],
    [
      'create on another tenant’s template (422)',
      422,
      async () => () =>
        agents.inspector.post('/api/reports').set(CSRF).send({ templateId: otherTemplate.id }),
    ],
    [
      'save with an invalid value (422)',
      422,
      async () => {
        const draft = await createDraft(agents.inspector, template.id);
        return () =>
          agents.inspector
            .put(`/api/reports/${draft.id}/answers`)
            .set(CSRF)
            .send({ version: 1, answers: { storeys: -1 } });
      },
    ],
    [
      'save with a stale version (409)',
      409,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        return () =>
          agents.inspector
            .put(`/api/reports/${report.id}/answers`)
            .set(CSRF)
            .send({ version: 1, answers: completeAnswers(), reason: 'Stale' });
      },
    ],
    [
      'submit an incomplete draft (422)',
      422,
      async () => {
        const draft = await createDraft(agents.inspector, template.id);
        return () =>
          agents.inspector.post(`/api/reports/${draft.id}/submit`).set(CSRF).send({ version: 1 });
      },
    ],
    [
      'send back a submitted report (409)',
      409,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        return () => agents.admin.post(`/api/reports/${report.id}/send-back`).set(CSRF).send({});
      },
    ],
    [
      'assign to someone who isn’t a reviewer (422)',
      422,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        return () =>
          agents.admin
            .post(`/api/reports/${report.id}/assign`)
            .set(CSRF)
            .send({ assigneeId: inspectorId, expectedAssigneeId: null });
      },
    ],
    [
      'self-assign a report already taken (409)',
      409,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        await agents.admin
          .post(`/api/reports/${report.id}/assign`)
          .set(CSRF)
          .send({ assigneeId: otherReviewerId, expectedAssigneeId: null });
        return () => agents.reviewer.post(`/api/reports/${report.id}/assign`).set(CSRF).send({});
      },
    ],
    [
      'decide without a reason (422)',
      422,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        await agents.reviewer.post(`/api/reports/${report.id}/assign`).set(CSRF).send({});
        return () =>
          agents.reviewer
            .post(`/api/reports/${report.id}/decision`)
            .set(CSRF)
            .send({ decision: 'approve', reason: ' ' });
      },
    ],
    [
      'decide a report assigned to someone else (403)',
      403,
      async () => {
        const report = await createSubmitted(agents.inspector, template.id);
        await agents.admin
          .post(`/api/reports/${report.id}/assign`)
          .set(CSRF)
          .send({ assigneeId: otherReviewerId, expectedAssigneeId: null });
        return () =>
          agents.reviewer
            .post(`/api/reports/${report.id}/decision`)
            .set(CSRF)
            .send({ decision: 'reject', reason: 'Not mine' });
      },
    ],
  ];

  it.each(failures)('%s', async (_, status, prepare) => {
    const send = await prepare();
    const before = await tenantAuditCount();
    const res = await send();
    expect(res.status).toBe(status);
    expect(await tenantAuditCount()).toBe(before);
  });
});

describe('a failing audit write', () => {
  it('rolls the report change back with it (EC-AUD-1)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const owner = createKnex(testOwnerUrl);
    const trigger = `report_audit_fails_${tenant.id.replaceAll('-', '')}`;
    await owner.raw(
      `create function ${trigger}() returns trigger language plpgsql as
       $$ begin raise exception 'audit insert failed on purpose'; end $$`,
    );
    await owner.raw(
      `create trigger ${trigger} before insert on audit_log for each row
       when (new.tenant_id = '${tenant.id}' and new.action = 'report.draft_edited')
       execute function ${trigger}()`,
    );
    try {
      const res = await agents.inspector
        .put(`/api/reports/${draft.id}/answers`)
        .set(CSRF)
        .send({ version: 1, answers: { postcode: 'LOST' } });
      expect(res.status).toBe(500);
    } finally {
      await owner.raw(`drop trigger ${trigger} on audit_log`);
      await owner.raw(`drop function ${trigger}()`);
      await owner.destroy();
    }
    const after = await agents.inspector.get(`/api/reports/${draft.id}`);
    expect(after.body).toMatchObject({ version: 1, answers: {} });
  });
});
