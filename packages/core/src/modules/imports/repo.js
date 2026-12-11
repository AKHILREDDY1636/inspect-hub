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

// Processing (docs/DATA_MODEL.md §8.4). The worker reaches these through the service, inside the
// tenant named by the job (EC-TEN-5).

/** What the worker needs to process an import: its pinned version, owner, file and status. */
export function findForProcessing(ctx, id) {
  assertTenant(ctx);
  return ctx
    .trx('imports as i')
    .join('importFiles as f', 'f.importId', 'i.id')
    .where({ 'i.tenantId': ctx.tenantId, 'i.id': id })
    .first([
      'i.id',
      'i.status',
      'i.templateId',
      'i.templateVersionId',
      'i.uploadedBy',
      'i.totalRows',
      'f.content',
    ]);
}

/** queued → running, recording the first start; a running import stays as it is. */
export function markRunning(ctx, id) {
  assertTenant(ctx);
  return ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, id })
    .whereIn('status', ['queued', 'running'])
    .update({
      status: 'running',
      startedAt: ctx.trx.raw('coalesce(started_at, now())'),
      updatedAt: ctx.trx.fn.now(),
    });
}

/** The row numbers that already have a result: committed in an earlier chunk or run. */
export function processedRowNumbers(ctx, importId) {
  assertTenant(ctx);
  return ctx.trx('importRowResults').where({ tenantId: ctx.tenantId, importId }).pluck('rowNumber');
}

/**
 * Locks the import for one chunk, so two runs of the same import take turns, chunk by chunk.
 * → its status: a run stops when it isn't running any more
 */
export async function lockStatus(ctx, id) {
  assertTenant(ctx);
  const row = await ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, id })
    .forUpdate()
    .first('status');
  return row.status;
}

/**
 * The chunk's valid rows as submitted reports owned by the uploader, on the pinned version
 * (A-15, A-19). A reference already imported for this template inserts nothing (index R2).
 * → [{ id, reference }] for the reports actually created
 */
export function insertReports(ctx, found, rows) {
  assertTenant(ctx);
  if (rows.length === 0) return [];
  return ctx
    .trx('reports')
    .insert(
      rows.map((row) => ({
        tenantId: ctx.tenantId,
        templateId: found.templateId,
        templateVersionId: found.templateVersionId,
        inspectorId: found.uploadedBy,
        importId: found.id,
        reference: row.reference,
        status: 'submitted',
        answers: JSON.stringify(row.answers),
        submittedAt: ctx.trx.fn.now(),
      })),
    )
    .onConflict(['tenant_id', 'template_id', 'reference'])
    .ignore()
    .returning(['id', 'reference']);
}

/** One result per row. A row that already has one (another run got there first) is left alone. */
export function insertRowResults(ctx, importId, results) {
  assertTenant(ctx);
  return ctx
    .trx('importRowResults')
    .insert(
      results.map((result) => ({
        importId,
        tenantId: ctx.tenantId,
        rowNumber: result.rowNumber,
        outcome: result.outcome,
        reference: result.reference,
        reportId: result.reportId ?? null,
        errors: result.errors ? JSON.stringify(result.errors) : null,
      })),
    )
    .onConflict(['import_id', 'row_number'])
    .ignore();
}

/**
 * Recomputes the import's progress from its row results, never by adding to it, so a retried or
 * duplicated chunk can't count a row twice (EC-BLK-11, EC-BLK-12). → the counts
 */
export async function recount(ctx, id) {
  assertTenant(ctx);
  const counts = await ctx
    .trx('importRowResults')
    .where({ tenantId: ctx.tenantId, importId: id })
    .first(
      ctx.trx.raw("count(*) filter (where outcome = 'created')::int as created"),
      ctx.trx.raw("count(*) filter (where outcome = 'failed')::int as failed"),
      ctx.trx.raw("count(*) filter (where outcome = 'skipped')::int as skipped"),
    );
  await ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, id })
    .update({
      processedRows: counts.created + counts.failed + counts.skipped,
      createdCount: counts.created,
      failedCount: counts.failed,
      skippedCount: counts.skipped,
      updatedAt: ctx.trx.fn.now(),
    });
  return counts;
}

/** running → completed, once every row has a result. → true for the run that completed it */
export async function markCompleted(ctx, id) {
  assertTenant(ctx);
  const now = ctx.trx.fn.now();
  const count = await ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, id, status: 'running' })
    .whereRaw('processed_rows = total_rows')
    .update({ status: 'completed', finishedAt: now, updatedAt: now });
  return count === 1;
}

/**
 * queued or running → failed, with the error (EC-BLK-13). Rows already committed stay, and so do
 * their counts. → the uploader's ID for the run that failed it, or null if it had finished
 */
export async function markFailed(ctx, id, error) {
  assertTenant(ctx);
  const now = ctx.trx.fn.now();
  const [row] = await ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, id })
    .whereIn('status', ['queued', 'running'])
    .update({ status: 'failed', error, finishedAt: now, updatedAt: now })
    .returning('uploadedBy');
  return row?.uploadedBy ?? null;
}

/** Imports still queued after `minutes`: their job was lost, or never queued (§8.6). */
export function listStaleQueued(ctx, minutes) {
  assertTenant(ctx);
  return ctx
    .trx('imports')
    .where({ tenantId: ctx.tenantId, status: 'queued' })
    .andWhereRaw('created_at < now() - make_interval(mins => ?)', [minutes])
    .pluck('id');
}
