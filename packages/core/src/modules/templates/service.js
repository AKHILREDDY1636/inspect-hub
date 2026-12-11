import {
  ConflictError,
  ERROR_CODES,
  ForbiddenError,
  NotFoundError,
  assertValidDefinition,
  can,
  validateNewTemplate,
} from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

function assertCanRead(actor) {
  if (!can(actor, 'template.read').allowed) throw new ForbiddenError();
}

function assertCanWrite(actor) {
  if (!can(actor, 'template.write').allowed) throw new ForbiddenError();
}

const versionConflict = (latestVersion) =>
  new ConflictError(
    ERROR_CODES.TEMPLATE_VERSION_CONFLICT,
    'Another version of this template was published first. Start again from the latest version.',
    { latestVersion },
  );

/**
 * Admin creates a template with its version 1 (FR-TPL-1). Not exposed over HTTP in the MVP; the
 * seed calls it (docs/API.md §5). Audit: template.created.
 * → { id, key, name, latestVersion }
 */
export async function create({ knex }, actor, input) {
  assertCanWrite(actor);
  const { key, name, definition } = validateNewTemplate(input);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const template = await repo.insertTemplate(ctx, { key, name, createdBy: actor.id });
    await repo.insertVersion(ctx, {
      templateId: template.id,
      version: 1,
      definition,
      createdBy: actor.id,
    });
    await recordAudit(ctx, {
      entityType: 'template',
      entityId: template.id,
      action: 'template.created',
      changes: {
        key: { old: null, new: key },
        name: { old: null, new: name },
        version: { old: null, new: 1 },
      },
    });
    return template;
  });
}

/**
 * Admin publishes the next version, based on the version they last saw (FR-TPL-4). Reports keep
 * the version they were created on (A-5). A stale `basedOnVersion` is TEMPLATE_VERSION_CONFLICT,
 * whether it was already stale or lost a race (EC-TPL-2); the new version is committed together
 * with latest_version, so nobody sees one without the other (EC-TPL-3).
 * Audit: template.version_created. → { templateId, version }
 */
export async function publishVersion({ knex }, actor, templateId, { basedOnVersion, definition }) {
  assertCanWrite(actor);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const template = await repo.findById(ctx, templateId);
    if (!template) throw new NotFoundError();
    if (template.latestVersion !== basedOnVersion) throw versionConflict(template.latestVersion);
    const validDefinition = assertValidDefinition(definition);

    const version = await repo.advanceLatestVersion(ctx, templateId, basedOnVersion);
    if (version === null) {
      const current = await repo.findById(ctx, templateId);
      throw versionConflict(current.latestVersion);
    }
    await repo.insertVersion(ctx, {
      templateId,
      version,
      definition: validDefinition,
      createdBy: actor.id,
    });
    await recordAudit(ctx, {
      entityType: 'template',
      entityId: templateId,
      action: 'template.version_created',
      changes: { version: { old: basedOnVersion, new: version } },
    });
    return { templateId, version };
  });
}

/** Every template in the tenant, by name. */
export async function list({ knex }, actor) {
  assertCanRead(actor);
  return withTenant(knex, scopeOf(actor), (ctx) => repo.list(ctx));
}

/**
 * A template with its latest definition and the list of its versions.
 * → { id, key, name, latestVersion, definition, versions: [{ version, createdAt, createdBy }] }
 */
export async function get({ knex }, actor, templateId) {
  assertCanRead(actor);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const template = await repo.findById(ctx, templateId);
    if (!template) throw new NotFoundError();
    const latest = await repo.findVersion(ctx, templateId, template.latestVersion);
    const versions = await repo.listVersions(ctx, templateId);
    return { ...template, definition: latest.definition, versions };
  });
}

/** One version, for showing a report created on it (EC-TPL-4). → { templateId, version, … } */
export async function getVersion({ knex }, actor, templateId, version) {
  assertCanRead(actor);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const found = await repo.findVersion(ctx, templateId, version);
    if (!found) throw new NotFoundError();
    return found;
  });
}
