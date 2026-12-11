import { templates, tenants, users } from '@inspecthub/core';
import { propertyInspection, propertyInspectionV2Definition } from '@inspecthub/domain/fixtures';

// Demo data for the local stack: two tenants, each with an admin, an inspector and a reviewer,
// and the 60-field template at version 1 then 2. Every user signs in with DEMO_PASSWORD. These are
// local demo accounts, not secrets, and are listed in README.md.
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

async function seedTenant(trx, demo) {
  const deps = { knex: trx };
  const { tenant, admin } = await tenants.provision(deps, {
    code: demo.code,
    name: demo.name,
    admin: { ...demo.admin, temporaryPassword: DEMO_PASSWORD },
  });
  const actor = Object.freeze({
    id: admin.id,
    tenantId: tenant.id,
    role: 'admin',
    requestId: null,
  });
  for (const user of demo.users) {
    await users.add(deps, actor, { ...user, temporaryPassword: DEMO_PASSWORD });
  }
  const template = await templates.create(deps, actor, propertyInspection);
  await templates.publishVersion(deps, actor, template.id, {
    basedOnVersion: 1,
    definition: propertyInspectionV2Definition,
  });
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
