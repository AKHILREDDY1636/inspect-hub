import { assertTenant } from '../../db/assertTenant.js';
import { mapPgErrors } from '../../db/pgErrors.js';

const TEMPLATE_COLUMNS = ['id', 'key', 'name', 'latestVersion', 'createdAt', 'updatedAt'];

export function findById(ctx, id) {
  assertTenant(ctx);
  return ctx.trx('templates').where({ tenantId: ctx.tenantId, id }).first(TEMPLATE_COLUMNS);
}

/** A new template, already at version 1. A duplicate key is TEMPLATE_KEY_TAKEN. */
export async function insertTemplate(ctx, { key, name, createdBy }) {
  assertTenant(ctx);
  const [template] = await mapPgErrors(
    ctx
      .trx('templates')
      .insert({ tenantId: ctx.tenantId, key, name, latestVersion: 1, createdBy })
      .returning(TEMPLATE_COLUMNS),
  );
  return template;
}

export async function insertVersion(ctx, { templateId, version, definition, createdBy }) {
  assertTenant(ctx);
  const [row] = await mapPgErrors(
    ctx
      .trx('templateVersions')
      .insert({
        tenantId: ctx.tenantId,
        templateId,
        version,
        definition: JSON.stringify(definition),
        createdBy,
      })
      .returning(['id', 'version', 'createdAt']),
  );
  return row;
}

/**
 * Moves latest_version from `basedOnVersion` to the next number, only if nobody published in
 * between (EC-TPL-2). → the new version number, or null when the condition failed.
 */
export async function advanceLatestVersion(ctx, id, basedOnVersion) {
  assertTenant(ctx);
  const [row] = await ctx
    .trx('templates')
    .where({ tenantId: ctx.tenantId, id, latestVersion: basedOnVersion })
    .update({ latestVersion: basedOnVersion + 1, updatedAt: ctx.trx.fn.now() })
    .returning('latestVersion');
  return row ? row.latestVersion : null;
}

/** Every template in the tenant, by name. */
export function list(ctx) {
  assertTenant(ctx);
  return ctx
    .trx('templates')
    .where({ tenantId: ctx.tenantId })
    .orderBy([{ column: 'name' }, { column: 'id' }])
    .select(['id', 'key', 'name', 'latestVersion', 'updatedAt']);
}

/** A template's versions, oldest first, with who published each. */
export function listVersions(ctx, templateId) {
  assertTenant(ctx);
  return ctx
    .trx('templateVersions as tv')
    .join('users as u', 'u.id', 'tv.createdBy')
    .where({ 'tv.tenantId': ctx.tenantId, 'tv.templateId': templateId })
    .orderBy('tv.version')
    .select([
      'tv.version',
      'tv.createdAt',
      'tv.createdBy as createdById',
      'u.displayName as createdByName',
    ]);
}

/** One version of a template, by number. */
export function findVersion(ctx, templateId, version) {
  assertTenant(ctx);
  return ctx
    .trx('templateVersions')
    .where({ tenantId: ctx.tenantId, templateId, version })
    .first(['id', 'templateId', 'version', 'definition', 'createdAt']);
}

/**
 * The version a new report is pinned to: the template's latest, read in one statement, so a
 * version being published at the same moment is either fully there or not at all (EC-TPL-3).
 */
export function findLatestVersion(ctx, templateId) {
  assertTenant(ctx);
  return ctx
    .trx('templates as t')
    .join('templateVersions as tv', function joinLatest() {
      this.on('tv.templateId', 't.id').andOn('tv.version', 't.latestVersion');
    })
    .where({ 't.tenantId': ctx.tenantId, 't.id': templateId })
    .first(['tv.id', 'tv.version']);
}

/** The definition a report validates against: the version it was created on (A-5, EC-TPL-4). */
export async function getDefinition(ctx, templateVersionId) {
  assertTenant(ctx);
  const row = await ctx
    .trx('templateVersions')
    .where({ tenantId: ctx.tenantId, id: templateVersionId })
    .first('definition');
  return row.definition;
}

/** Every version of a template with its definition, for the field-value filter (EC-TPL-5). */
export function listVersionDefinitions(ctx, templateId) {
  assertTenant(ctx);
  return ctx
    .trx('templateVersions')
    .where({ tenantId: ctx.tenantId, templateId })
    .orderBy('version')
    .select(['id', 'definition']);
}
