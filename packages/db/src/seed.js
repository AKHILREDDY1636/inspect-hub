import { reports, review, templates, tenants, users } from '@inspecthub/core';
import {
  propertyInspection,
  propertyInspectionV2Definition,
  sampleAnswers,
} from '@inspecthub/domain/fixtures';

// Demo data for the local stack: two tenants, each with an admin, an inspector and a reviewer,
// the 60-field template at version 1 then 2, and seven reports in every status. Three submitted
// reports have roof_condition "poor", so the queue's field filter has something to page through.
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
  const actorFor = (user) =>
    Object.freeze({ id: user.id, tenantId: tenant.id, role: user.role, requestId: null });
  const adminActor = actorFor(admin);
  const actors = {};
  for (const user of demo.users) {
    const added = await users.add(deps, adminActor, { ...user, temporaryPassword: DEMO_PASSWORD });
    actors[added.role] = actorFor(added);
  }
  const template = await templates.create(deps, adminActor, propertyInspection);
  await templates.publishVersion(deps, adminActor, template.id, {
    basedOnVersion: 1,
    definition: propertyInspectionV2Definition,
  });
  for (const report of DEMO_REPORTS) {
    await seedReport(deps, actors, template.id, report);
  }
}

/**
 * Seeds the demo data through the core services, so it is validated and audited like real data.
 * One transaction under an advisory lock: two concurrent runs can't interleave, a failure partway
 * leaves nothing, and once the demo tenants exist a run changes nothing.
 * @param knex connected as the owner, with createKnex (the services use camelCase identifiers)
 * @param hooks.afterTenant called after each tenant, so tests can inject a failure
 * → { seeded: boolean }
 */
export function seed(knex, { afterTenant } = {}) {
  return knex.transaction(async (trx) => {
    await trx.raw("select pg_advisory_xact_lock(hashtext('inspecthub.seed'))");
    const codes = DEMO_TENANTS.map((demo) => demo.code);
    const existing = await trx('tenants').whereIn('code', codes).pluck('code');
    if (existing.length > 0) return { seeded: false };

    for (const demo of DEMO_TENANTS) {
      await seedTenant(trx, demo);
      await afterTenant?.(demo.code);
    }
    return { seeded: true };
  });
}
