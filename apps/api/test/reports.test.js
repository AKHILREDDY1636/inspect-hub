import { templates } from '@inspecthub/core';
import { propertyInspectionV2Definition } from '@inspecthub/domain/fixtures';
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
  setStatus,
  signIn,
} from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let otherTenant;
let template;
let otherTemplate;
const users = {};
const agents = {};

beforeAll(async () => {
  tenant = await createTestTenant();
  otherTenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin, { versions: 2 });
  const otherAdmin = await createUser(knex, otherTenant.id, { role: 'admin' });
  otherTemplate = await createTemplate(knex, otherTenant.id, otherAdmin);

  users.inspector = await createUser(knex, tenant.id, {
    role: 'inspector',
    displayName: 'Ana Inspector',
  });
  users.otherInspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  users.stranger = await createUser(knex, otherTenant.id, { role: 'inspector' });
  for (const [name, user] of Object.entries(users)) {
    agents[name] = await signIn(app, user === users.stranger ? otherTenant : tenant, user);
  }
});

afterAll(() => harness.close());

const save = (agent, report, body) =>
  agent.put(`/api/reports/${report.id}/answers`).set(CSRF).send(body);
const submit = (agent, report, version) =>
  agent.post(`/api/reports/${report.id}/submit`).set(CSRF).send({ version });

describe('POST /api/reports', () => {
  it('creates a draft on the latest version and records report.created (T1)', async () => {
    const res = await agents.inspector
      .post('/api/reports')
      .set(CSRF)
      .send({ templateId: template.id });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      reference: null,
      status: 'draft',
      version: 1,
      template: { id: template.id, key: template.key, name: 'Property inspection' },
      templateVersion: 2,
      inspector: { id: users.inspector.id, displayName: 'Ana Inspector' },
      assignee: null,
      answers: {},
      importId: null,
      submittedAt: null,
      decidedAt: null,
      allowedActions: ['edit', 'submit'],
    });
    expect(await auditEntries(knex, tenant.id, res.body.id)).toEqual([
      {
        actorId: users.inspector.id,
        action: 'report.created',
        changes: { status: { old: null, new: 'draft' } },
        reason: null,
      },
    ]);
  });

  it.each(['admin', 'reviewer'])('refuses a %s with 403 (EC-TEN-8)', async (role) => {
    const res = await agents[role].post('/api/reports').set(CSRF).send({ templateId: template.id });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses another tenant’s template with 422 INVALID_REFERENCE, storing nothing (EC-TEN-2)', async () => {
    const before = await agents.inspector.get('/api/reports/mine');
    const res = await agents.inspector
      .post('/api/reports')
      .set(CSRF)
      .send({ templateId: otherTemplate.id });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_REFERENCE',
      details: { field: 'templateId' },
    });
    const after = await agents.inspector.get('/api/reports/mine');
    expect(after.body.items).toEqual(before.body.items);
  });

  it('answers 422 VALIDATION_FAILED for a templateId that isn’t a UUID', async () => {
    const res = await agents.inspector.post('/api/reports').set(CSRF).send({ templateId: 'x' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('pins a fully committed version while another is being published (EC-TPL-3)', async () => {
    const racing = await createTemplate(knex, tenant.id, users.admin);
    const actor = { id: users.admin.id, tenantId: tenant.id, role: 'admin', requestId: null };
    const [, created] = await Promise.all([
      templates.publishVersion({ knex }, actor, racing.id, {
        basedOnVersion: 1,
        definition: propertyInspectionV2Definition,
      }),
      agents.inspector.post('/api/reports').set(CSRF).send({ templateId: racing.id }),
    ]);
    expect(created.status).toBe(201);
    expect([1, 2]).toContain(created.body.templateVersion);
    const version = await agents.inspector.get(
      `/api/templates/${racing.id}/versions/${created.body.templateVersion}`,
    );
    expect(version.status).toBe(200);
  });
});

describe('GET /api/reports/:id', () => {
  it('shows the owner their draft, with its answers and allowed actions', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await agents.inspector.get(`/api/reports/${draft.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: draft.id,
      answers: {},
      allowedActions: ['edit', 'submit'],
    });
  });

  it('shows an admin a draft, offering nothing they can’t do', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await agents.admin.get(`/api/reports/${draft.id}`);
    expect(res.status).toBe(200);
    expect(res.body.allowedActions).toEqual([]);
  });

  it('answers 404 to another inspector in the same tenant (EC-TEN-6)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    expect((await agents.otherInspector.get(`/api/reports/${draft.id}`)).status).toBe(404);
  });

  it('answers 404 to a reviewer for a draft, and 200 once submitted (EC-TEN-7)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    expect((await agents.reviewer.get(`/api/reports/${draft.id}`)).status).toBe(404);
    const submitted = await createSubmitted(agents.inspector, template.id);
    const res = await agents.reviewer.get(`/api/reports/${submitted.id}`);
    expect(res.status).toBe(200);
    expect(res.body.allowedActions).toEqual(['assign']);
  });

  it('answers 404 to another tenant, exactly as for a missing ID (EC-TEN-1)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const foreign = await agents.stranger.get(`/api/reports/${draft.id}`);
    const missing = await agents.stranger.get('/api/reports/00000000-0000-4000-8000-000000000000');
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe(missing.body.error.code);
    expect(foreign.body.error.message).toBe(missing.body.error.message);
  });
});

describe('PUT /api/reports/:id/answers on a draft (T3)', () => {
  it('saves partial answers, normalised, and records each changed field', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await save(agents.inspector, draft, {
      version: 1,
      answers: { roof_condition: 'Poor', postcode: '  AB1 2CD ', storeys: 2 },
    });
    expect(res.status).toBe(200);
    expect(res.body.changed).toBe(true);
    expect(res.body.report).toMatchObject({
      version: 2,
      answers: { roof_condition: 'poor', postcode: 'AB1 2CD', storeys: 2 },
    });
    const entries = await auditEntries(knex, tenant.id, draft.id);
    expect(entries.at(-1)).toEqual({
      actorId: users.inspector.id,
      action: 'report.draft_edited',
      changes: {
        roof_condition: { old: null, new: 'poor' },
        postcode: { old: null, new: 'AB1 2CD' },
        storeys: { old: null, new: 2 },
      },
      reason: null,
    });
  });

  it('refuses wrong types and out-of-range values with 422, one error per field (EC-REP-7)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await save(agents.inspector, draft, {
      version: 1,
      answers: { storeys: 'two', roof_age_years: 500, roof_condition: 'awful' },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'storeys', code: 'INVALID_TYPE' }),
      expect.objectContaining({ field: 'roof_condition', code: 'INVALID_OPTION' }),
      expect.objectContaining({ field: 'roof_age_years', code: 'ABOVE_MAX' }),
    ]);
    expect((await agents.inspector.get(`/api/reports/${draft.id}`)).body.version).toBe(1);
  });

  it('refuses an unknown field key with 422 rather than dropping it (EC-REP-12)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await save(agents.inspector, draft, {
      version: 1,
      answers: { roof_condition: 'good', roof_colour: 'red' },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.details.fields).toEqual([
      expect.objectContaining({ field: 'roof_colour', code: 'UNKNOWN_FIELD' }),
    ]);
  });

  it('lets exactly one of two saves with the same version win; the other gets 409 (EC-REP-1)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const results = await Promise.all([
      save(agents.inspector, draft, { version: 1, answers: { postcode: 'FIRST' } }),
      save(agents.inspector, draft, { version: 1, answers: { postcode: 'SECOND' } }),
    ]);
    const statuses = results.map((res) => res.status).sort();
    expect(statuses).toEqual([200, 409]);
    const loser = results.find((res) => res.status === 409);
    expect(loser.body.error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });
    const edits = (await auditEntries(knex, tenant.id, draft.id)).filter(
      (entry) => entry.action === 'report.draft_edited',
    );
    expect(edits).toHaveLength(1);
  });

  it('refuses a stale version with 409 VERSION_CONFLICT', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    await save(agents.inspector, draft, { version: 1, answers: { postcode: 'A' } });
    const res = await save(agents.inspector, draft, { version: 1, answers: { postcode: 'B' } });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'VERSION_CONFLICT',
      details: { currentVersion: 2 },
    });
  });

  it('changes nothing and writes nothing when the answers are the same', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    await save(agents.inspector, draft, { version: 1, answers: { postcode: 'A' } });
    const res = await save(agents.inspector, draft, { version: 2, answers: { postcode: ' A ' } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ changed: false, report: { version: 2 } });
    expect(await auditEntries(knex, tenant.id, draft.id)).toHaveLength(2);
  });

  it('answers 403 to a reviewer or an admin, who can see but never edit (EC-TEN-8, A-1)', async () => {
    const submitted = await createSubmitted(agents.inspector, template.id);
    for (const agent of [agents.reviewer, agents.admin]) {
      const res = await save(agent, submitted, {
        version: submitted.version,
        answers: completeAnswers(),
        reason: 'Trying',
      });
      expect(res.status).toBe(403);
    }
  });

  it('answers 404 to another inspector (EC-TEN-6)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await save(agents.otherInspector, draft, { version: 1, answers: {} });
    expect(res.status).toBe(404);
  });

  it.each(['in_review', 'approved', 'rejected'])(
    'refuses an edit in %s with 409 REPORT_LOCKED, before checking the version (EC-REP-6, EC-REP-2)',
    async (status) => {
      const submitted = await createSubmitted(agents.inspector, template.id);
      await setStatus(knex, tenant.id, submitted.id, status, { assigneeId: users.reviewer.id });
      const res = await save(agents.inspector, submitted, {
        version: submitted.version,
        answers: completeAnswers(),
        reason: 'Late correction',
      });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: 'REPORT_LOCKED',
        details: { currentStatus: status },
      });
    },
  );

  it('refuses a body over 2 MiB with 413 (EC-REP-13)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await save(agents.inspector, draft, {
      version: 1,
      answers: { site_notes: 'x'.repeat(2 * 1024 * 1024) },
    });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('POST /api/reports/:id/submit (T4)', () => {
  it('submits complete answers and records report.submitted', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const saved = await save(agents.inspector, draft, { version: 1, answers: completeAnswers() });
    const res = await submit(agents.inspector, draft, saved.body.report.version);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'submitted',
      version: 3,
      submittedAt: expect.any(String),
      allowedActions: ['edit'],
    });
    expect((await auditEntries(knex, tenant.id, draft.id)).at(-1)).toEqual({
      actorId: users.inspector.id,
      action: 'report.submitted',
      changes: { status: { old: 'draft', new: 'submitted' } },
      reason: null,
    });
  });

  it('lists every failing field at once and keeps the draft (EC-REP-8)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const res = await submit(agents.inspector, draft, 1);
    expect(res.status).toBe(422);
    const required = Object.keys(completeAnswers());
    expect(res.body.error.details.fields.map((field) => field.field)).toEqual(required);
    expect(res.body.error.details.fields.every((field) => field.code === 'REQUIRED')).toBe(true);
    expect((await agents.inspector.get(`/api/reports/${draft.id}`)).body.status).toBe('draft');
  });

  it('lets one of two submits win; the other gets 409 INVALID_TRANSITION (EC-REP-9)', async () => {
    const draft = await createDraft(agents.inspector, template.id);
    const saved = await save(agents.inspector, draft, { version: 1, answers: completeAnswers() });
    const version = saved.body.report.version;
    const results = await Promise.all([
      submit(agents.inspector, draft, version),
      submit(agents.inspector, draft, version),
    ]);
    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    const loser = results.find((res) => res.status === 409);
    expect(loser.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { currentStatus: 'submitted' },
    });
    const submits = (await auditEntries(knex, tenant.id, draft.id)).filter(
      (entry) => entry.action === 'report.submitted',
    );
    expect(submits).toHaveLength(1);
  });

  it('refuses to submit an approved report with 409 (EC-REP-10)', async () => {
    const submitted = await createSubmitted(agents.inspector, template.id);
    await setStatus(knex, tenant.id, submitted.id, 'approved', { assigneeId: users.reviewer.id });
    const current = await agents.inspector.get(`/api/reports/${submitted.id}`);
    const res = await submit(agents.inspector, submitted, current.body.version);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: { currentStatus: 'approved' },
    });
  });

  it('answers 403 to a reviewer, who can see a submitted report but not submit it', async () => {
    const submitted = await createSubmitted(agents.inspector, template.id);
    const res = await submit(agents.reviewer, submitted, submitted.version);
    expect(res.status).toBe(403);
  });
});

describe('a report on an older template version (EC-TPL-4)', () => {
  it('keeps validating against its own version after a new one is published', async () => {
    const versioned = await createTemplate(knex, tenant.id, users.admin);
    const draft = await createDraft(agents.inspector, versioned.id);
    expect(draft.templateVersion).toBe(1);

    const actor = { id: users.admin.id, tenantId: tenant.id, role: 'admin', requestId: null };
    await templates.publishVersion({ knex }, actor, versioned.id, {
      basedOnVersion: 1,
      definition: propertyInspectionV2Definition,
    });

    const v2Field = await save(agents.inspector, draft, {
      version: 1,
      answers: { solar_panels: true },
    });
    expect(v2Field.status).toBe(422);
    expect(v2Field.body.error.details.fields[0]).toMatchObject({
      field: 'solar_panels',
      code: 'UNKNOWN_FIELD',
    });

    const saved = await save(agents.inspector, draft, { version: 1, answers: completeAnswers() });
    const res = await submit(agents.inspector, draft, saved.body.report.version);
    expect(res.status).toBe(200);
    expect(res.body.templateVersion).toBe(1);
  });
});

describe('GET /api/reports/mine', () => {
  it('pages through the inspector’s reports, newest first, with no repeats or gaps', async () => {
    const inspector = await createUser(knex, tenant.id, { role: 'inspector' });
    const agent = await signIn(app, tenant, inspector);
    const created = [];
    for (let i = 0; i < 5; i += 1) created.push((await createDraft(agent, template.id)).id);

    const seen = [];
    let cursor;
    do {
      const res = await agent
        .get('/api/reports/mine')
        .query({ limit: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeLessThanOrEqual(2);
      expect(res.body.items[0]).not.toHaveProperty('answers');
      seen.push(...res.body.items.map((item) => item.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual([...created].reverse());
  });

  it('filters by status', async () => {
    const submitted = await createSubmitted(agents.inspector, template.id);
    const res = await agents.inspector.get('/api/reports/mine').query({ status: 'submitted' });
    expect(res.body.items.map((item) => item.id)).toContain(submitted.id);
    expect(res.body.items.every((item) => item.status === 'submitted')).toBe(true);
  });

  it('returns an empty list, not an error, when nothing matches', async () => {
    const inspector = await createUser(knex, tenant.id, { role: 'inspector' });
    const agent = await signIn(app, tenant, inspector);
    const res = await agent.get('/api/reports/mine');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null });
  });

  it.each([
    ['a cursor that isn’t base64 JSON', { cursor: '!!!' }, 'INVALID_CURSOR'],
    [
      'a cursor of the wrong shape',
      { cursor: Buffer.from('{"s":"yesterday","i":1}').toString('base64url') },
      'INVALID_CURSOR',
    ],
    ['an unknown status', { status: 'lost' }, 'INVALID_FILTER'],
    ['a limit over 100', { limit: 101 }, 'INVALID_FILTER'],
  ])('answers 422 for %s', async (_, query, code) => {
    const res = await agents.inspector.get('/api/reports/mine').query(query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(code);
  });

  it.each(['admin', 'reviewer'])('refuses a %s with 403', async (role) => {
    expect((await agents[role].get('/api/reports/mine')).status).toBe(403);
  });
});
