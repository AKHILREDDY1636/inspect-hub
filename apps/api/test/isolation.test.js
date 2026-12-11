import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CSRF, createTestApp } from './helpers.js';
import {
  completeAnswers,
  createSubmitted,
  createTemplate,
  createTestTenant,
  createUser,
  setStatus,
  signIn,
} from './factories.js';

// Every report endpoint, against every kind of caller that mustn't get through.

const harness = createTestApp();
const { app, knex } = harness;

let report;
let rejected;
const agents = {};

beforeAll(async () => {
  const tenant = await createTestTenant();
  const admin = await createUser(knex, tenant.id, { role: 'admin' });
  const template = await createTemplate(knex, tenant.id, admin);
  const inspector = await createUser(knex, tenant.id, { role: 'inspector' });
  const reviewer = await createUser(knex, tenant.id, { role: 'reviewer' });
  agents.inspector = await signIn(app, tenant, inspector);
  agents.reviewer = await signIn(app, tenant, reviewer);
  agents.admin = await signIn(app, tenant, admin);
  agents.otherInspector = await signIn(
    app,
    tenant,
    await createUser(knex, tenant.id, { role: 'inspector' }),
  );

  const other = await createTestTenant();
  for (const role of ['admin', 'inspector', 'reviewer']) {
    agents[`foreign ${role}`] = await signIn(
      app,
      other,
      await createUser(knex, other.id, { role }),
    );
  }

  report = await createSubmitted(agents.inspector, template.id);
  rejected = await createSubmitted(agents.inspector, template.id);
  await setStatus(knex, tenant.id, rejected.id, 'rejected', { assigneeId: reviewer.id });
});

afterAll(() => harness.close());

const endpoints = [
  ['GET /:id', (agent, id) => agent.get(`/api/reports/${id}`)],
  ['GET /:id/history', (agent, id) => agent.get(`/api/reports/${id}/history`)],
  [
    'PUT /:id/answers',
    (agent, id) =>
      agent
        .put(`/api/reports/${id}/answers`)
        .set(CSRF)
        .send({ version: 3, answers: completeAnswers(), reason: 'Probe' }),
  ],
  [
    'POST /:id/submit',
    (agent, id) => agent.post(`/api/reports/${id}/submit`).set(CSRF).send({ version: 3 }),
  ],
  [
    'POST /:id/send-back',
    (agent, id) => agent.post(`/api/reports/${id}/send-back`).set(CSRF).send({}),
  ],
  ['POST /:id/assign', (agent, id) => agent.post(`/api/reports/${id}/assign`).set(CSRF).send({})],
  [
    'POST /:id/decision',
    (agent, id) =>
      agent
        .post(`/api/reports/${id}/decision`)
        .set(CSRF)
        .send({ decision: 'approve', reason: 'Probe' }),
  ],
];

describe('another tenant’s report ID (EC-TEN-1)', () => {
  it.each(
    endpoints.flatMap(([name, call]) =>
      ['foreign admin', 'foreign inspector', 'foreign reviewer'].map((who) => [name, who, call]),
    ),
  )('%s answers 404 to a %s', async (_, who, call) => {
    const res = await call(agents[who], report.id);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('another inspector in the same tenant (EC-TEN-6)', () => {
  it.each(endpoints)('%s answers 404', async (_, call) => {
    expect((await call(agents.otherInspector, report.id)).status).toBe(404);
  });
});

describe('a role that may see the report but not do this (EC-TEN-8)', () => {
  it.each([
    ['PUT /:id/answers', 'reviewer'],
    ['PUT /:id/answers', 'admin'],
    ['POST /:id/submit', 'reviewer'],
    ['POST /:id/submit', 'admin'],
    ['POST /:id/send-back', 'reviewer'],
    ['POST /:id/assign', 'inspector'],
    ['POST /:id/decision', 'admin'],
    ['POST /:id/decision', 'reviewer'],
  ])('%s answers 403 to a %s', async (name, who) => {
    const [, call] = endpoints.find(([endpoint]) => endpoint === name);
    const target = name === 'POST /:id/send-back' ? rejected : report;
    const res = await call(agents[who], target.id);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('IDs that aren’t UUIDs', () => {
  it.each(endpoints)('%s answers 404, never 500', async (_, call) => {
    expect((await call(agents.inspector, 'not-a-uuid')).status).toBe(404);
  });
});
