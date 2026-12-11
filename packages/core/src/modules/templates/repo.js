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
