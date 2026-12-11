import { randomUUID } from 'node:crypto';
import { recordAuditMany, withTenant } from '@inspecthub/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  signIn,
} from './factories.js';

const harness = createTestApp();
const { app, knex } = harness;

let tenant;
let report;
let oldEntityId;
const users = {};
const agents = {};

const log = (query = {}) => agents.admin.get('/api/audit').query(query);
const actions = (res) => res.body.items.map((entry) => entry.action);

beforeAll(async () => {
  tenant = await createTestTenant();
  users.admin = await createUser(knex, tenant.id, { role: 'admin', displayName: 'Ada' });
  const template = await createTemplate(knex, tenant.id, users.admin);
  users.inspector = await createUser(knex, tenant.id, { role: 'inspector', displayName: 'Ana' });
  users.reviewer = await createUser(knex, tenant.id, { role: 'reviewer', displayName: 'Rui' });
  for (const [name, user] of Object.entries(users)) agents[name] = await signIn(app, tenant, user);

  report = await createSubmitted(agents.inspector, template.id);
  await agents.reviewer.post(`/api/reports/${report.id}/assign`).set(CSRF).send({});
  await agents.reviewer
    .post(`/api/reports/${report.id}/decision`)
    .set(CSRF)
    .send({ decision: 'approve', reason: 'Clear photos.' });

  // An entry from 40 days ago, outside the default window.
  oldEntityId = randomUUID();
  await withTenant(knex, { tenantId: tenant.id }, ({ trx }) =>
    trx('auditLog').insert({
      tenantId: tenant.id,
      entityType: 'report',
      entityId: oldEntityId,
      action: 'report.created',
      createdAt: new Date(Date.now() - 40 * 86_400_000),
    }),
  );
});

afterAll(() => harness.close());

describe('GET /api/audit (FR-AUD-7)', () => {
  it('lists the tenant’s entries newest first, with actor names, in the last 30 days', async () => {
    const res = await log();
    expect(res.status).toBe(200);
    expect(actions(res).slice(0, 5)).toEqual([
      'report.approved',
      'report.assigned',
      'report.submitted',
      'report.draft_edited',
      'report.created',
    ]);
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      createdAt: expect.any(String),
      actor: { id: users.reviewer.id, displayName: 'Rui' },
      entityType: 'report',
      entityId: report.id,
      action: 'report.approved',
      changes: { status: { old: 'in_review', new: 'approved' } },
      reason: 'Clear photos.',
      importId: null,
    });
    expect(res.body.items.map((entry) => entry.entityId)).not.toContain(oldEntityId);
  });

  it('reaches older entries with an explicit window', async () => {
    const from = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
    const res = await log({ from, limit: 100 });
    expect(res.body.items.map((entry) => entry.entityId)).toContain(oldEntityId);
  });

  it.each([
    ['entity', () => ({ entityType: 'report', entityId: report.id }), 5],
    ['action', () => ({ action: 'report.approved' }), 1],
    ['actor', () => ({ actorId: users.inspector.id }), 3],
    ['entity type', () => ({ entityType: 'template' }), 1],
  ])('filters by %s', async (_, query, count) => {
    const res = await log(query());
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(count);
  });

  it('pages by cursor with no repeats, gaps or count', async () => {
    const all = (await log({ limit: 100 })).body.items.map((entry) => entry.id);
    const seen = [];
    let cursor;
    do {
      const res = await log({ limit: 2, ...(cursor ? { cursor } : {}) });
      expect(res.status).toBe(200);
      seen.push(...res.body.items.map((entry) => entry.id));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(all);
  });

  it('keeps entries from one transaction in insertion order across pages', async () => {
    const entityId = randomUUID();
    await withTenant(knex, { tenantId: tenant.id }, (ctx) =>
      recordAuditMany(
        { ...ctx, actor: { id: users.admin.id } },
        ['report.created', 'report.submitted', 'report.assigned'].map((action) => ({
          entityType: 'report',
          entityId,
          action,
        })),
      ),
    );
    const seen = [];
    let cursor;
    do {
      const res = await log({ entityId, limit: 1, ...(cursor ? { cursor } : {}) });
      seen.push(...actions(res));
      cursor = res.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['report.assigned', 'report.submitted', 'report.created']);
  });

  it.each([
    ['"from" after "to"', { from: '2026-12-02', to: '2026-12-01' }, 'INVALID_FILTER'],
    ['a window over 366 days', { from: '2025-01-01', to: '2026-01-03' }, 'INVALID_FILTER'],
    ['a date that isn’t a date', { from: '2026-02-30' }, 'INVALID_FILTER'],
    ['an unknown action', { action: 'report.deleted' }, 'INVALID_FILTER'],
    ['an unknown entity type', { entityType: 'tenant' }, 'INVALID_FILTER'],
    ['an actor that isn’t a UUID', { actorId: 'ana' }, 'INVALID_FILTER'],
    [
      'a cursor whose tie-breaker isn’t a sequence number',
      {
        cursor: Buffer.from(
          JSON.stringify({ k: 'a', s: '2026-12-01T00:00:00.000Z', i: randomUUID() }),
        ).toString('base64url'),
      },
      'INVALID_CURSOR',
    ],
    [
      'a review-queue cursor',
      {
        cursor: Buffer.from(
          JSON.stringify({ k: 's', s: '2026-12-01T00:00:00.000Z', i: randomUUID() }),
        ).toString('base64url'),
      },
      'INVALID_CURSOR',
    ],
  ])('answers 422 for %s', async (_, query, code) => {
    const res = await log(query);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe(code);
  });

  it.each(['inspector', 'reviewer'])('refuses a %s with 403 (EC-TEN-8)', async (role) => {
    const res = await agents[role].get('/api/audit');
    expect(res.status).toBe(403);
  });

  it('never shows another tenant’s entries (EC-TEN-1)', async () => {
    const other = await createTestTenant();
    const otherAdmin = await createUser(knex, other.id, { role: 'admin' });
    const res = await (
      await signIn(app, other, otherAdmin)
    )
      .get('/api/audit')
      .query({ limit: 100 });
    expect(res.status).toBe(200);
    expect(res.body.items.map((entry) => entry.entityId)).not.toContain(report.id);
  });
});
