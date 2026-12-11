import { withTenant } from '@inspecthub/core';
import { sampleAnswers } from '@inspecthub/domain/fixtures';
import request from 'supertest';
import { CSRF } from './helpers.js';

export {
  IMPORT_COLUMNS,
  PASSWORD,
  createTemplate,
  createTestTenant,
  createUser,
  importCsv,
} from '../../../test/factories.js';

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

/** Uploads a CSV as the signed-in inspector `agent`. → the Supertest response */
export function upload(agent, templateId, content, fileName = 'reports.csv') {
  return agent
    .post('/api/imports')
    .set(CSRF)
    .field('templateId', templateId)
    .attach('file', content, fileName);
}
