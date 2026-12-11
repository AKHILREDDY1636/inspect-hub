import { reports, review, templates, tenants, users, withTenant } from '@inspecthub/core';
import {
  propertyInspection,
  propertyInspectionV2Definition,
  sampleAnswers,
} from '@inspecthub/domain/fixtures';

// Demo data for the local stack: two tenants, each with an admin, an inspector and a reviewer,
// the 60-field template at version 1 then 2, and seven reports in every status. Three submitted
// reports have roof_condition "poor", so the queue's field filter has something to page through.
// The reports are created in transactions of their own, so each gets its own timestamps.
// Every user signs in with DEMO_PASSWORD. These are local demo accounts, not secrets, and are
// listed in README.md.
export const DEMO_PASSWORD = 'inspecthub-demo';

export const DEMO_TENANTS = Object.freeze([
  {
    code: 'acme',
    name: 'Acme Inspections',
    admin: { email: 'admin@acme.test', displayName: 'Ada Admin' },
    users: [
      { email: 'inspector@acme.test', displayName: 'Ana Inspector', role: 'inspector' },
      { email: 'reviewer@acme.test', displayName: 'Rui Reviewer', role: 'reviewer' },
    ],
  },
  {
    code: 'globex',
    name: 'Globex Surveys',
    admin: { email: 'admin@globex.test', displayName: 'Gil Admin' },
    users: [
      { email: 'inspector@globex.test', displayName: 'Ivo Inspector', role: 'inspector' },
      { email: 'reviewer@globex.test', displayName: 'Rita Reviewer', role: 'reviewer' },
    ],
  },
]);

// The demo reports, by the status they end in. Each goes through the same services as real use.
const DEMO_REPORTS = Object.freeze([
  { status: 'draft', answers: { property_address: '12 Mill Lane', roof_condition: 'fair' } },
  { status: 'submitted', answers: sampleAnswers({ roof_condition: 'poor', roof_age_years: 42 }) },
  { status: 'submitted', answers: sampleAnswers({ roof_condition: 'poor', roof_age_years: 31 }) },
  { status: 'submitted', answers: sampleAnswers({ roof_condition: 'poor', roof_age_years: 18 }) },
  { status: 'in_review', answers: sampleAnswers({ roof_condition: 'fair' }) },
  {
    status: 'approved',
    answers: sampleAnswers(),
    decision: { decision: 'approve', reason: 'All sections complete and consistent.' },
  },
  {
    status: 'rejected',
    answers: sampleAnswers({ roof_condition: 'fair' }),
    decision: { decision: 'reject', reason: 'Photos of the roof are missing.' },
  },
]);

async function seedReport(deps, { inspector, reviewer }, templateId, demo) {
  const draft = await reports.create(deps, inspector, { templateId });
  const saved = await reports.saveAnswers(deps, inspector, draft.id, {
    version: draft.version,
    answers: demo.answers,
  });
  if (demo.status === 'draft') return;
  await reports.submit(deps, inspector, draft.id, { version: saved.report.version });
  if (demo.status === 'submitted') return;
  await review.assign(deps, reviewer, draft.id, {});
  if (demo.decision) await review.decide(deps, reviewer, draft.id, demo.decision);
}

async function seedTenant(trx, demo) {
  const deps = { knex: trx };
  const { tenant, admin } = await tenants.provision(deps, {
    code: demo.code,
    name: demo.name,
    admin: { ...demo.admin, temporaryPassword: DEMO_PASSWORD },
  });
  const adminActor = Object.freeze({
    id: admin.id,
    tenantId: tenant.id,
    role: 'admin',
    requestId: null,
  });
  for (const user of demo.users) {
    await users.add(deps, adminActor, { ...user, temporaryPassword: DEMO_PASSWORD });
  }
  const template = await templates.create(deps, adminActor, propertyInspection);
  await templates.publishVersion(deps, adminActor, template.id, {
    basedOnVersion: 1,
    definition: propertyInspectionV2Definition,
  });
}

/** Step 1, one transaction: the tenants, their users and the template. → true if it seeded */
function seedTenants(knex, { afterTenant }) {
  return knex.transaction(async (trx) => {
    const codes = DEMO_TENANTS.map((demo) => demo.code);
    const existing = await trx('tenants').whereIn('code', codes).pluck('code');
    if (existing.length > 0) return false;
    for (const demo of DEMO_TENANTS) {
      await seedTenant(trx, demo);
      await afterTenant?.(demo.code);
    }
    return true;
  });
}

/** The demo tenant's inspector, reviewer and template, as step 1 created them. */
async function loadDemoTenant(knex, demo) {
  const tenant = await knex('tenants').where({ code: demo.code }).first('id');
  return withTenant(knex, { tenantId: tenant.id }, async ({ trx }) => {
    const emails = demo.users.map((user) => user.email);
    const found = await trx('users').whereIn('email', emails).select('id', 'role');
    const actors = Object.fromEntries(
      found.map((user) => [
        user.role,
        Object.freeze({ id: user.id, tenantId: tenant.id, role: user.role, requestId: null }),
      ]),
    );
    const template = await trx('templates').where({ key: propertyInspection.key }).first('id');
    const reportCount = Number((await trx('reports').count({ n: '*' }).first()).n);
    return { actors, templateId: template.id, reportCount };
  });
}

/**
 * Step 2: each demo report through the services, outside any outer transaction, so every create,
 * save, submit, assignment and decision has its own time. Only for a tenant with no reports yet.
 * → true if it seeded any
 */
async function seedReports(knex, { afterReport }) {
  let seeded = false;
  for (const demo of DEMO_TENANTS) {
    const { actors, templateId, reportCount } = await loadDemoTenant(knex, demo);
    if (reportCount > 0) continue;
    for (const report of DEMO_REPORTS) {
      await seedReport({ knex }, actors, templateId, report);
      await afterReport?.(demo.code);
    }
    seeded = true;
  }
  return seeded;
}

// One session-level lock for the whole run, on a connection of its own, so two runs at once can't
// interleave across the separate transactions.
const SEED_LOCK = "hashtext('inspecthub.seed')";

/**
 * Seeds the demo data through the core services, so it is validated and audited like real data,
 * under an advisory lock that two concurrent runs share. Two steps:
 *   1. In one transaction, the tenants, users and template. A failure here leaves no demo data.
 *   2. The reports, each in transactions of its own so they get distinct timestamps, for any demo
 *      tenant that has no reports yet.
 * Run again, it changes nothing. A failure partway through step 2 keeps the reports made so far,
 * each complete and audited, and a later run won't add the rest: recreate the local database
 * (docker compose down -v) to seed again.
 * @param knex connected as the owner, with createKnex (the services use camelCase identifiers)
 * @param hooks.afterTenant, hooks.afterReport called after each, so tests can inject a failure
 * → { seeded: boolean }
 */
export async function seed(knex, hooks = {}) {
  const connection = await knex.client.acquireConnection();
  try {
    await connection.query(`select pg_advisory_lock(${SEED_LOCK})`);
    try {
      const tenantsSeeded = await seedTenants(knex, hooks);
      const reportsSeeded = await seedReports(knex, hooks);
      return { seeded: tenantsSeeded || reportsSeeded };
    } finally {
      await connection.query(`select pg_advisory_unlock(${SEED_LOCK})`);
    }
  } finally {
    await knex.client.releaseConnection(connection);
  }
}
