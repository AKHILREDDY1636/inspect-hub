import { recordAuditMany, withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  auditEntries,
  completeAnswers,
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
  users.admin = await createUser(knex, tenant.id, { role: 'admin', displayName: 'Ada Admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, {
    role: 'inspector',
    displayName: 'Ana Inspector',
  });
  users.otherInspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);
});

afterAll(() => harness.close());

const save = (report, body) =>
  agents.inspector.put(`/api/reports/${report.id}/answers`).set(CSRF).send(body);

describe('editing a submitted report (T5)', () => {
  it('saves with a reason, keeps it submitted, and records report.edited with the reason', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await save(report, {
      version: report.version,
      answers: { ...completeAnswers(), roof_age_years: 12 },
      reason: '  Corrected roof age after re-check  ',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      changed: true,
      report: { status: 'submitted', version: report.version + 1 },
    });
    expect((await auditEntries(knex, tenant.id, report.id)).at(-1)).toEqual({
      actorId: users.inspector.id,
      action: 'report.edited',
      changes: { roof_age_years: { old: null, new: 12 } },
      reason: 'Corrected roof age after re-check',
    });
  });

  it.each([
    ['no reason', undefined],
    ['an empty reason', ''],
    ['a whitespace-only reason', '   \n '],
  ])('refuses %s with 422 REASON_REQUIRED and saves nothing (EC-REP-3)', async (_, reason) => {
    const report = await createSubmitted(agents.inspector, template.id);
    const before = await auditEntries(knex, tenant.id, report.id);
    const res = await save(report, {
      version: report.version,
      answers: { ...completeAnswers(), roof_age_years: 30 },
      ...(reason === undefined ? {} : { reason }),
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('REASON_REQUIRED');
    const after = await agents.inspector.get(`/api/reports/${report.id}`);
    expect(after.body.version).toBe(report.version);
    expect(await auditEntries(knex, tenant.id, report.id)).toEqual(before);
  });

  it('reports changed: false and writes nothing when nothing changed (EC-REP-4)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const before = await auditEntries(knex, tenant.id, report.id);
    const res = await save(report, {
      version: report.version,
      answers: completeAnswers(),
      reason: 'Just checking',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: false, report: { version: report.version } });
    expect(await auditEntries(knex, tenant.id, report.id)).toEqual(before);
  });

  it('refuses an edit that leaves the report invalid with 422 (EC-REP-5)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const answers = completeAnswers();
    delete answers.roof_condition;
    const res = await save(report, { version: report.version, answers, reason: 'Cleared it' });
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'roof_condition', code: 'REQUIRED' }),
    ]);
  });

  it('checks the version before the reason (RULES.md §2)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await save(report, { version: report.version - 1, answers: completeAnswers() });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('ignores a reason sent for a draft', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    await save(draft, { version: 1, answers: { postcode: 'X1' }, reason: 'Not needed' });
    expect((await auditEntries(knex, tenant.id, draft.id)).at(-1)).toMatchObject({
      action: 'report.draft_edited',
      reason: null,
    });
  });
});

describe('GET /api/reports/:id/history', () => {
  it('returns every entry newest first, with each actor’s name (A-26)', async () => {
    const report = await createSubmitted(agents.inspector, template.id);
    const res = await agents.inspector.get(`/api/reports/${report.id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.items.map((entry) => entry.action)).toEqual([
      'report.submitted',
      'report.draft_edited',
      'report.created',
    ]);
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      createdAt: expect.any(String),
      actor: { id: users.inspector.id, displayName: 'Ana Inspector' },
      entityType: 'report',
      entityId: report.id,
      action: 'report.submitted',
      changes: { status: { old: 'draft', new: 'submitted' } },
      reason: null,
      importId: null,
    });
  });

  it('orders entries written in one transaction by insertion, the same on every read', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    // Two entries in one transaction share created_at, as an import's created and submitted do.
    await withTenant(knex, { tenantId: tenant.id }, (ctx) =>
      recordAuditMany({ ...ctx, actor: { id: users.inspector.id } }, [
        { entityType: 'report', entityId: draft.id, action: 'report.draft_edited', changes: {} },
        { entityType: 'report', entityId: draft.id, action: 'report.submitted', changes: {} },
      ]),
    );
    for (let read = 0; read < 3; read += 1) {
      const res = await agents.inspector.get(`/api/reports/${draft.id}/history`);
      expect(res.body.items.map((entry) => entry.action)).toEqual([
        'report.submitted',
        'report.draft_edited',
        'report.created',
      ]);
    }
  });

  it('is visible to whoever can see the report, and 404 to anyone else', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    expect((await agents.admin.get(`/api/reports/${draft.id}/history`)).status).toBe(200);
    expect((await agents.reviewer.get(`/api/reports/${draft.id}/history`)).status).toBe(404);
    expect((await agents.otherInspector.get(`/api/reports/${draft.id}/history`)).status).toBe(404);
  });

  it('still names an inspector who has since been removed (EC-AUD-4)', async () => {
    const leaving = await createUser(knex, tenant.id, {
      role: 'inspector',
      displayName: 'Lee Leaving',
    });
    const leavingAgent = await signIn(app, tenant, leaving);
    const report = await createSubmitted(leavingAgent, template.id);
    await agents.admin.delete(`/api/users/${leaving.id}`).set(CSRF);

    const res = await agents.admin.get(`/api/reports/${report.id}/history`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(3);
    expect(res.body.items.every((entry) => entry.actor.displayName === 'Lee Leaving')).toBe(true);
  });
});
