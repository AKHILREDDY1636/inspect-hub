import { withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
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
let otherTemplate;
let foreign;
const users = {};
const agents = {};
const reports = {};

function setSubmittedAt(reportId, iso) {
  return withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
    trx('reports').where({ id: reportId }).update({ submittedAt: iso }),
  );
}

const ids = (res) => res.body.items.map((item) => item.id);

async function allPages(agent, query = {}, limit = 2) {
  const seen = [];
  let cursor;
  do {
    const res = await agent
      .get('/api/review-queue')
      .query({ ...query, limit, ...(cursor ? { cursor } : {}) });
    expect(res.status).toBe(200);
    seen.push(...ids(res));
    cursor = res.body.nextCursor;
  } while (cursor);
  return seen;
}

beforeAll(async () => {
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin' });
  template = await createTemplate(knex, tenant.id, users.admin);
  otherTemplate = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector', displayName: 'Ana' });
  users.otherInspector = await createUser(knex, tenant.id, { role: 'inspector' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer', displayName: 'Rui' });
  users.otherReviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);

  reports.draft = await createDraft(agents.inspector, template.id);
  reports.december = await createSubmitted(agents.inspector, template.id);
  reports.november = await createSubmitted(agents.otherInspector, template.id);
  reports.otherTemplate = await createSubmitted(agents.inspector, otherTemplate.id);
  reports.inReview = await createSubmitted(agents.inspector, template.id);
  await setSubmittedAt(reports.december.id, '2026-12-01T09:00:00.000Z');
  await setSubmittedAt(reports.november.id, '2026-11-30T23:59:59.999Z');
  await setStatus(knex, tenant.id, reports.inReview.id, 'in_review', {
    assigneeId: users.reviewer.id,
  });

  foreign = await createTestTenant();
  const foreignAdmin = await createUser(knex, foreign.id, { role: 'admin' });
  foreign.template = await createTemplate(knex, foreign.id, foreignAdmin);
  foreign.reviewer = await createUser(knex, foreign.id, { role: 'reviewer' });
});

afterAll(() => harness.close());

describe('the reviewer’s view', () => {
  it('lists every non-draft report, newest submitted first, as summaries (FR-REV-1, A-10)', async () => {
    const res = await agents.reviewer.get('/api/review-queue');
    expect(res.status).toBe(200);
    expect(ids(res)).not.toContain(reports.draft.id);
    expect(ids(res)).toHaveLength(4);
    const submitted = res.body.items.map((item) => item.submittedAt);
    expect(submitted).toEqual([...submitted].sort().reverse());
    expect(res.body.items[0]).not.toHaveProperty('answers');
    expect(res.body.items.find((item) => item.id === reports.inReview.id)).toMatchObject({
      status: 'in_review',
      assignee: { id: users.reviewer.id, displayName: 'Rui' },
    });
    expect(res.body.nextCursor).toBeNull();
  });

  it('refuses status=draft with 422 INVALID_FILTER (A-10, EC-REV-10)', async () => {
    const res = await agents.reviewer.get('/api/review-queue').query({ status: 'draft' });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({
      code: 'INVALID_FILTER',
      details: { fields: [expect.objectContaining({ field: 'status' })] },
    });
  });
});

describe('the admin’s view', () => {
  it('lists every report, drafts included, newest created first', async () => {
    const res = await agents.admin.get('/api/review-queue');
    expect(res.status).toBe(200);
    expect(ids(res)).toContain(reports.draft.id);
    expect(ids(res)).toHaveLength(5);
    const created = res.body.items.map((item) => item.createdAt);
    expect(created).toEqual([...created].sort().reverse());
  });

  it('filters to drafts', async () => {
    const res = await agents.admin.get('/api/review-queue').query({ status: 'draft' });
    expect(ids(res)).toEqual([reports.draft.id]);
  });
});

describe('filters (FR-REV-2, A-13)', () => {
  it.each([
    ['status', () => ({ status: 'in_review' }), () => [reports.inReview.id]],
    ['template', () => ({ templateId: otherTemplate.id }), () => [reports.otherTemplate.id]],
    ['inspector', () => ({ inspectorId: users.otherInspector.id }), () => [reports.november.id]],
    ['assignee', () => ({ assigneeId: users.reviewer.id }), () => [reports.inReview.id]],
    [
      'an inclusive date range, in UTC',
      () => ({ submittedFrom: '2026-11-30', submittedTo: '2026-12-01' }),
      () => [reports.december.id, reports.november.id],
    ],
    [
      'a single day',
      () => ({ submittedFrom: '2026-12-01', submittedTo: '2026-12-01' }),
      () => [reports.december.id],
    ],
  ])('by %s', async (_, query, expected) => {
    const res = await agents.reviewer.get('/api/review-queue').query(query());
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual(expected());
  });

  it('resolves assigneeId=me to the caller', async () => {
    const mine = await agents.reviewer.get('/api/review-queue').query({ assigneeId: 'me' });
    expect(ids(mine)).toEqual([reports.inReview.id]);
    const others = await agents.otherReviewer.get('/api/review-queue').query({ assigneeId: 'me' });
    expect(ids(others)).toEqual([]);
  });

  it('combines filters with AND', async () => {
    const res = await agents.reviewer
      .get('/api/review-queue')
      .query({ templateId: template.id, inspectorId: users.inspector.id, status: 'submitted' });
    expect(ids(res)).toEqual([reports.december.id]);
  });

  it('still finds a removed reviewer’s reports by assignee (EC-USR-7)', async () => {
    const leaving = await createUser(knex, tenant.id, { role: 'reviewer' });
    const report = await createSubmitted(agents.otherInspector, otherTemplate.id);
    await setStatus(knex, tenant.id, report.id, 'in_review', { assigneeId: leaving.id });
    await agents.admin.delete(`/api/users/${leaving.id}`).set(CSRF);

    const res = await agents.admin.get('/api/review-queue').query({ assigneeId: leaving.id });
    expect(ids(res)).toEqual([report.id]);
  });

  it.each([
    ['template', () => ({ templateId: foreign.template.id })],
    ['inspector', () => ({ inspectorId: foreign.reviewer.id })],
    ['assignee', () => ({ assigneeId: foreign.reviewer.id })],
  ])('answers an empty list for another tenant’s %s ID (EC-TEN-3)', async (_, query) => {
    const res = await agents.admin.get('/api/review-queue').query(query());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null });
  });

  it('answers an empty list, not an error, when nothing matches (EC-REV-11)', async () => {
    const res = await agents.reviewer.get('/api/review-queue').query({ status: 'approved' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], nextCursor: null });
  });
});

describe('invalid filters and cursors (EC-REV-10)', () => {
  it.each([
    ['an unknown status', { status: 'lost' }, 'INVALID_FILTER'],
    ['an ID that isn’t a UUID', { inspectorId: '42' }, 'INVALID_FILTER'],
    ['an assignee that is neither a UUID nor "me"', { assigneeId: 'you' }, 'INVALID_FILTER'],
    ['a date that isn’t a date', { submittedFrom: '2026-02-30' }, 'INVALID_FILTER'],
    ['a date in another format', { submittedFrom: '01/12/2026' }, 'INVALID_FILTER'],
    [
      '"from" after "to"',
      { submittedFrom: '2026-12-02', submittedTo: '2026-12-01' },
      'INVALID_FILTER',
    ],
    ['a limit of 0', { limit: 0 }, 'INVALID_FILTER'],
    ['a tampered cursor', { cursor: 'eyJrIjoicyJ9' }, 'INVALID_CURSOR'],
    ['a cursor that isn’t base64 JSON', { cursor: '%%%' }, 'INVALID_CURSOR'],
  ])('answers 422 for %s, never 500', async (_, query, code) => {
    const res = await agents.reviewer.get('/api/review-queue').query(query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(code);
  });

  it('refuses a cursor from the other view, or from another list, with INVALID_CURSOR', async () => {
    const adminPage = await agents.admin.get('/api/review-queue').query({ limit: 1 });
    const reviewerTry = await agents.reviewer
      .get('/api/review-queue')
      .query({ cursor: adminPage.body.nextCursor });
    expect(reviewerTry.status).toBe(422);
    expect(reviewerTry.body.error.code).toBe('INVALID_CURSOR');

    const minePage = await agents.inspector.get('/api/reports/mine').query({ limit: 1 });
    const queueTry = await agents.admin
      .get('/api/review-queue')
      .query({ cursor: minePage.body.nextCursor });
    expect(queueTry.body.error.code).toBe('INVALID_CURSOR');
  });
});

describe('paging while data changes (EC-REV-9)', () => {
  it('shows no row twice and skips none, in the reviewer’s view', async () => {
    const pagingTenant = await createTestTenant();
    const admin = await createUser(knex, pagingTenant.id, { role: 'admin' });
    const pagingTemplate = await createTemplate(knex, pagingTenant.id, admin);
    const inspector = await signIn(
      app,
      pagingTenant,
      await createUser(knex, pagingTenant.id, { role: 'inspector' }),
    );
    const reviewerUser = await createUser(knex, pagingTenant.id, { role: 'reviewer' });
    const reviewer = await signIn(app, pagingTenant, reviewerUser);
    for (let i = 0; i < 6; i += 1) await createSubmitted(inspector, pagingTemplate.id);

    const expected = ids(await reviewer.get('/api/review-queue'));
    const seen = [];
    let cursor;
    let page = 0;
    do {
      const res = await reviewer
        .get('/api/review-queue')
        .query({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...ids(res));
      cursor = res.body.nextCursor;
      page += 1;
      if (page === 1) {
        // Between pages: a newer report arrives, and a report on a later page changes status.
        await createSubmitted(inspector, pagingTemplate.id);
        await setStatus(knex, pagingTenant.id, expected[4], 'in_review', {
          assigneeId: reviewerUser.id,
        });
      }
    } while (cursor);

    expect(seen).toEqual(expected);
  });

  it('shows no row twice and skips none in the admin’s view, while reports are edited', async () => {
    const pagingTenant = await createTestTenant();
    const adminUser = await createUser(knex, pagingTenant.id, { role: 'admin' });
    const pagingTemplate = await createTemplate(knex, pagingTenant.id, adminUser);
    const inspector = await signIn(
      app,
      pagingTenant,
      await createUser(knex, pagingTenant.id, { role: 'inspector' }),
    );
    const admin = await signIn(app, pagingTenant, adminUser);
    const drafts = [];
    for (let i = 0; i < 5; i += 1) drafts.push(await createDraft(inspector, pagingTemplate.id));

    const expected = ids(await admin.get('/api/review-queue'));
    const seen = [];
    let cursor;
    let page = 0;
    do {
      const res = await admin
        .get('/api/review-queue')
        .query({ limit: 2, ...(cursor ? { cursor } : {}) });
      seen.push(...ids(res));
      cursor = res.body.nextCursor;
      page += 1;
      if (page === 1) {
        // An edit moves updated_at but not created_at, so the order holds.
        const last = drafts.find((draft) => draft.id === expected[4]);
        await inspector
          .put(`/api/reports/${last.id}/answers`)
          .set(CSRF)
          .send({ version: 1, answers: { postcode: 'EDIT' } });
      }
    } while (cursor);

    expect(seen).toEqual(expected);
    expect(await allPages(admin)).toEqual(expected);
  });
});

describe('who may see the queue', () => {
  it('refuses an inspector with 403 (EC-TEN-8)', async () => {
    const res = await agents.inspector.get('/api/review-queue');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});
