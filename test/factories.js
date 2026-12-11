import { randomUUID } from 'node:crypto';
import { createKnex, hashPassword, templates, withTenant } from '@inspecthub/core';
import {
  propertyInspection,
  propertyInspectionV2Definition,
  sampleAnswers,
} from '@inspecthub/domain/fixtures';
import { createTenant } from '../packages/core/test/factories.js';
import { testOwnerUrl } from './env.js';

// Data factories shared by the API and worker tests. They go through the same tables and services
// the app uses; HTTP helpers stay with the API tests.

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
