import { randomUUID } from 'node:crypto';
import { propertyInspection, propertyInspectionV2Definition } from '@inspecthub/domain/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { templates, withTenant } from '../src/index.js';
import { connectAsApp, connectAsOwner } from './connections.js';
import { createTenant } from './factories.js';

let app;
let owner;
let tenant;
let admin;
let deps;

async function insertUser(tenantId, role) {
  const [user] = await withTenant(app, { tenantId }, ({ trx }) =>
    trx('users')
      .insert({
        tenantId,
        email: `${role}-${randomUUID()}@example.test`,
        displayName: `Test ${role}`,
        passwordHash: 'not-a-real-hash',
        role,
      })
      .returning(['id', 'role']),
  );
  return Object.freeze({ id: user.id, tenantId, role: user.role, requestId: randomUUID() });
}

const uniqueTemplate = () => ({
  ...propertyInspection,
  key: `inspection_${randomUUID().slice(0, 8)}`,
});

function auditFor(tenantId, entityId) {
  return withTenant(app, { tenantId }, ({ trx }) =>
    trx('auditLog')
      .where({ entityId })
      .orderBy('createdAt')
      .select('actorId', 'action', 'changes', 'requestId'),
  );
}

beforeAll(async () => {
  app = connectAsApp();
  owner = connectAsOwner();
  tenant = await createTenant(owner);
  admin = await insertUser(tenant.id, 'admin');
  deps = { knex: app };
});

afterAll(async () => {
  await app?.destroy();
  await owner?.destroy();
});

describe('templates.create', () => {
  it('stores the template at version 1 and records template.created', async () => {
    const input = uniqueTemplate();
    const template = await templates.create(deps, admin, input);
    expect(template).toMatchObject({ key: input.key, name: input.name, latestVersion: 1 });

    const versions = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
      trx('templateVersions').where({ templateId: template.id }).select('version', 'definition'),
    );
    expect(versions).toHaveLength(1);
    expect(versions[0].version).toBe(1);
    // Defaults are stored, and JSONB field keys keep their snake_case.
    expect(versions[0].definition.sections[0].fields[10]).toMatchObject({
      key: 'access_notes',
      rules: { maxLength: 2000 },
    });

    expect(await auditFor(tenant.id, template.id)).toEqual([
      {
        actorId: admin.id,
        action: 'template.created',
        changes: {
          key: { old: null, new: input.key },
          name: { old: null, new: input.name },
          version: { old: null, new: 1 },
        },
        requestId: admin.requestId,
      },
    ]);
  });

  it('refuses a key the tenant already uses with TEMPLATE_KEY_TAKEN', async () => {
    const input = uniqueTemplate();
    await templates.create(deps, admin, input);
    await expect(templates.create(deps, admin, input)).rejects.toMatchObject({
      code: 'TEMPLATE_KEY_TAKEN',
    });
  });

  it('refuses an invalid definition, listing every problem, and stores nothing (EC-TPL-1)', async () => {
    const key = `broken_${randomUUID().slice(0, 8)}`;
    const definition = {
      sections: [
        {
          key: 'main',
          title: 'Main',
          fields: [
            { key: 'a', label: 'A', type: 'number', rules: { min: 5, max: 1 } },
            { key: 'a', label: 'A again', type: 'colour' },
            { key: 'b', label: 'B', type: 'select', rules: { options: [] } },
          ],
        },
      ],
    };
    const error = await templates
      .create(deps, admin, { key, name: 'Broken', definition })
      .catch((caught) => caught);
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details.fields.length).toBeGreaterThanOrEqual(3);

    const stored = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
      trx('templates').where({ key }),
    );
    expect(stored).toEqual([]);
  });

  it.each(['inspector', 'reviewer'])('refuses a %s with FORBIDDEN', async (role) => {
    const actor = await insertUser(tenant.id, role);
    await expect(templates.create(deps, actor, uniqueTemplate())).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('templates.publishVersion', () => {
  it('publishes version 2 and records template.version_created', async () => {
    const template = await templates.create(deps, admin, uniqueTemplate());
    const result = await templates.publishVersion(deps, admin, template.id, {
      basedOnVersion: 1,
      definition: propertyInspectionV2Definition,
    });
    expect(result).toEqual({ templateId: template.id, version: 2 });

    const entries = await auditFor(tenant.id, template.id);
    expect(entries.at(-1)).toMatchObject({
      action: 'template.version_created',
      changes: { version: { old: 1, new: 2 } },
    });
  });

  it('refuses a stale basedOnVersion with TEMPLATE_VERSION_CONFLICT (EC-TPL-2)', async () => {
    const template = await templates.create(deps, admin, uniqueTemplate());
    const input = { basedOnVersion: 1, definition: propertyInspectionV2Definition };
    await templates.publishVersion(deps, admin, template.id, input);
    await expect(templates.publishVersion(deps, admin, template.id, input)).rejects.toMatchObject({
      code: 'TEMPLATE_VERSION_CONFLICT',
      details: { latestVersion: 2 },
    });
  });

  it('lets exactly one of two concurrent publishes win, without skipping a number (EC-TPL-2)', async () => {
    const template = await templates.create(deps, admin, uniqueTemplate());
    const input = { basedOnVersion: 1, definition: propertyInspectionV2Definition };
    const results = await Promise.allSettled([
      templates.publishVersion(deps, admin, template.id, input),
      templates.publishVersion(deps, admin, template.id, input),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const [loser] = results.filter((result) => result.status === 'rejected');
    expect(loser.reason).toMatchObject({ code: 'TEMPLATE_VERSION_CONFLICT' });

    const versions = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
      trx('templateVersions')
        .where({ templateId: template.id })
        .orderBy('version')
        .pluck('version'),
    );
    expect(versions).toEqual([1, 2]);
    const published = (await auditFor(tenant.id, template.id)).filter(
      (entry) => entry.action === 'template.version_created',
    );
    expect(published).toHaveLength(1);
  });

  it('refuses an invalid definition with VALIDATION_FAILED and keeps the latest version', async () => {
    const template = await templates.create(deps, admin, uniqueTemplate());
    await expect(
      templates.publishVersion(deps, admin, template.id, {
        basedOnVersion: 1,
        definition: { sections: [] },
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    const [stored] = await withTenant(app, { tenantId: tenant.id }, ({ trx }) =>
      trx('templates').where({ id: template.id }).select('latestVersion'),
    );
    expect(stored.latestVersion).toBe(1);
  });

  it('answers NOT_FOUND for another tenant’s template (EC-TEN-1)', async () => {
    const other = await createTenant(owner);
    const otherAdmin = await insertUser(other.id, 'admin');
    const template = await templates.create(deps, admin, uniqueTemplate());
    await expect(
      templates.publishVersion(deps, otherAdmin, template.id, {
        basedOnVersion: 1,
        definition: propertyInspectionV2Definition,
      }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
