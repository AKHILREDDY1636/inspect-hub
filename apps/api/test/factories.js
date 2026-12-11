import { randomUUID } from 'node:crypto';
import { createKnex, hashPassword, templates, withTenant } from '@inspecthub/core';
import {
  propertyInspection,
  propertyInspectionV2Definition,
  sampleAnswers,
} from '@inspecthub/domain/fixtures';
import request from 'supertest';
import { testOwnerUrl } from '../../../test/env.js';
import { CSRF } from './helpers.js';
import { createTenant } from '../../../packages/core/test/factories.js';

// The password every factory user gets. Test data only.
export const PASSWORD = 'correct horse battery staple';

/** A new tenant, created as the owner (the app role can only read tenants). → { id, code } */
export async function createTestTenant() {
  const owner = createKnex(testOwnerUrl);
  try {
    return await createTenant(owner);
  } finally {
    await owner.destroy();
  }
}

/** Inserts a user directly, as the app role. → { id, email, role, password } */
export async function createUser(knex, tenantId, { role, active = true, displayName } = {}) {
  const email = `${role}-${randomUUID().slice(0, 8)}@example.test`;
  const passwordHash = await hashPassword(PASSWORD);
  const [user] = await withTenant(knex, { tenantId }, ({ trx }) =>
    trx('users')
      .insert({
        tenantId,
        email,
        displayName: displayName ?? `Test ${role}`,
        passwordHash,
        role,
        active,
        deactivatedAt: active ? null : new Date(),
      })
      .returning(['id', 'email', 'role']),
  );
  return { ...user, password: PASSWORD };
}

/**
 * The 60-field demo template, created through the service as `admin` (any admin in the tenant),
 * with a unique key. `versions: 2` also publishes the v2 definition. → { id, key, name }
 */
export async function createTemplate(knex, tenantId, admin, { versions = 1 } = {}) {
  const actor = { id: admin.id, tenantId, role: 'admin', requestId: null };
  const template = await templates.create({ knex }, actor, {
    ...propertyInspection,
    key: `inspection_${randomUUID().slice(0, 8)}`,
  });
  if (versions === 2) {
    await templates.publishVersion({ knex }, actor, template.id, {
      basedOnVersion: 1,
      definition: propertyInspectionV2Definition,
    });
  }
  return template;
}

/** Signs in and returns a Supertest agent that keeps the session cookie. */
export async function signIn(app, tenant, user) {
  const agent = request.agent(app);
  const res = await agent
    .post('/api/auth/login')
    .set(CSRF)
    .send({ organisation: tenant.code, email: user.email, password: user.password });
  if (res.status !== 200)
    throw new Error(`sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

/** Answers for every required field of the demo template: enough to submit. */
export const completeAnswers = () => sampleAnswers();

/** Creates a draft through the API as the signed-in inspector `agent`. → the Report body */
export async function createDraft(agent, templateId) {
  const res = await agent.post('/api/reports').set(CSRF).send({ templateId });
  if (res.status !== 201)
    throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

/** A submitted report through the API, with complete answers by default. → the Report body */
export async function createSubmitted(agent, templateId, answers = completeAnswers()) {
  const draft = await createDraft(agent, templateId);
  const saved = await agent
    .put(`/api/reports/${draft.id}/answers`)
    .set(CSRF)
    .send({ version: draft.version, answers });
  const submitted = await agent
    .post(`/api/reports/${draft.id}/submit`)
    .set(CSRF)
    .send({ version: saved.body.report.version });
  if (submitted.status !== 200) throw new Error(`submit failed: ${JSON.stringify(submitted.body)}`);
  return submitted.body;
}

/**
 * Moves a report straight to `status` in the database, bumping its version, for the states the
 * Phase 4 endpoints can't reach yet (assign and decide come in Phase 5).
 */
export function setStatus(knex, tenantId, reportId, status, { assigneeId = null } = {}) {
  const decided = status === 'approved' || status === 'rejected';
  return withTenant(knex, { tenantId }, ({ trx }) =>
    trx('reports')
      .where({ id: reportId })
      .update({
        status,
        assigneeId: status === 'draft' || status === 'submitted' ? null : assigneeId,
        submittedAt: status === 'draft' ? null : trx.raw('coalesce(submitted_at, now())'),
        decidedAt: decided ? trx.fn.now() : null,
        version: trx.raw('version + 1'),
      }),
  );
}

/** The audit entries for one entity, oldest first. */
export function auditEntries(knex, tenantId, entityId) {
  return withTenant(knex, { tenantId }, ({ trx }) =>
    trx('auditLog')
      .where({ entityId })
      .orderBy([{ column: 'createdAt' }, { column: 'id' }])
      .select('actorId', 'action', 'changes', 'reason'),
  );
}

/** The required columns of the demo template, after `reference`: a header that passes. */
export const IMPORT_COLUMNS = ['reference', ...Object.keys(sampleAnswers())];

const cell = (value) => {
  if (value === undefined || value === null) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/**
 * A CSV for the demo template: one row per entry, each { reference, …answers }, with complete
 * sample answers underneath. `columns` defaults to IMPORT_COLUMNS. → a Buffer
 */
export function importCsv(rows, { columns = IMPORT_COLUMNS, eol = '\n' } = {}) {
  const lines = [
    columns.join(','),
    ...rows.map((row) => {
      const values = { ...sampleAnswers(), ...row };
      return columns.map((column) => cell(values[column])).join(',');
    }),
  ];
  return Buffer.from(lines.join(eol) + eol);
}

/** Uploads a CSV as the signed-in inspector `agent`. → the Supertest response */
export function upload(agent, templateId, content, fileName = 'reports.csv') {
  return agent
    .post('/api/imports')
    .set(CSRF)
    .field('templateId', templateId)
    .attach('file', content, fileName);
}
