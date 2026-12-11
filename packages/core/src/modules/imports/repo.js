import { assertTenant } from '../../db/assertTenant.js';

// An import with what its response needs: the template's name and the uploader's name.
const IMPORT_COLUMNS = [
  'i.id',
  'i.fileName',
  'i.status',
  'i.templateId',
  't.name as templateName',
  'i.templateVersionId',
  'tv.version as templateVersion',
  'i.uploadedBy',
  'u.displayName as uploadedByName',
  'i.totalRows',
  'i.processedRows',
  'i.createdCount',
  'i.failedCount',
  'i.skippedCount',
  'i.error',
  'i.createdAt',
  'i.startedAt',
  'i.finishedAt',
];

function imports(ctx) {
  return ctx
    .trx('imports as i')
    .join('templates as t', 't.id', 'i.templateId')
    .join('templateVersions as tv', 'tv.id', 'i.templateVersionId')
    .join('users as u', 'u.id', 'i.uploadedBy')
    .where('i.tenantId', ctx.tenantId);
}

export function findById(ctx, id) {
  assertTenant(ctx);
  return imports(ctx).where('i.id', id).first(IMPORT_COLUMNS);
}

/**
 * Inserts a queued import unless this tenant already has one for the same template and file that
 * didn't fail (index imports_file_once_idx, A-17). A concurrent upload of the same file waits on
 * the index and then inserts nothing. → the new import's ID, or null when one already exists
 */
export async function insertIfNew(ctx, row) {
  assertTenant(ctx);
  const result = await ctx.trx.raw(
    `INSERT INTO imports (tenant_id, template_id, template_version_id, uploaded_by, file_name,
                          total_rows, file_sha256)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (tenant_id, template_id, file_sha256) WHERE status <> 'failed' DO NOTHING
     RETURNING id`,
    [
      ctx.tenantId,
      row.templateId,
      row.templateVersionId,
      row.uploadedBy,
      row.fileName,
      row.totalRows,
      row.fileSha256,
    ],
  );
  return result.rows[0]?.id ?? null;
}

/** The import that holds this file for this template, the one insertIfNew deferred to. */
export async function findByFile(ctx, templateId, fileSha256) {
  assertTenant(ctx);
  const row = await ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, templateId, fileSha256 })
    .whereNot('status', 'failed')
    .first('id');
  return findById(ctx, row.id);
}

export function insertFile(ctx, { importId, content, fileSha256 }) {
  assertTenant(ctx);
  return ctx.trx('importFiles').insert({
    importId,
    tenantId: ctx.tenantId,
    content,
    byteSize: content.length,
    sha256: fileSha256,
  });
}

/**
 * Imports newest first, as a keyset page of `limit + 1` rows.
 * @param scope from domain's importListScope: { all } or { uploadedBy }
 * @param after { createdAt, id } of the previous page's last import, or null
 */
export function list(ctx, scope, { after, limit }) {
  assertTenant(ctx);
  const query = imports(ctx);
  if (scope.uploadedBy) query.andWhere('i.uploadedBy', scope.uploadedBy);
  if (after) {
    query.andWhereRaw('(i.created_at, i.id) < (?::timestamptz, ?::uuid)', [
      after.createdAt,
      after.id,
    ]);
  }
  return query
    .orderBy([
      { column: 'i.createdAt', order: 'desc' },
      { column: 'i.id', order: 'desc' },
    ])
    .limit(limit + 1)
    .select(IMPORT_COLUMNS);
}

/** One import's row results in file order, as a keyset page of `limit + 1` rows. */
export function rows(ctx, importId, { outcome, afterRow, limit }) {
  assertTenant(ctx);
  const query = ctx.trx('importRowResults').where({ tenantId: ctx.tenantId, importId });
  if (outcome) query.andWhere({ outcome });
  if (afterRow !== null) query.andWhere('rowNumber', '>', afterRow);
  return query
    .orderBy('rowNumber')
    .limit(limit + 1)
    .select(['rowNumber', 'outcome', 'reference', 'reportId', 'errors']);
}
