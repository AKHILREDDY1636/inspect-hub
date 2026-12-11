import { createHash } from 'node:crypto';
import {
  ERROR_CODES,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  can,
  importListScope,
  importNeedsProcessing,
  planImportUpload,
} from '@inspecthub/domain';
import { recordAudit, recordAuditMany } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import { enqueueImport } from '../../jobs/queue.js';
import * as templatesRepo from '../templates/repo.js';
import * as tenantsRepo from '../tenants/repo.js';
import { readCsv } from './csvFile.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

async function loadVisible(ctx, actor, importId) {
  const found = await repo.findById(ctx, importId);
  if (!found || !can(actor, 'import.view', { uploadedBy: found.uploadedBy }).visible) {
    throw new NotFoundError();
  }
  return found;
}

/**
 * An inspector uploads a CSV for a template (FR-BLK-1, FR-BLK-3, docs/API.md §8). The file is
 * read and checked against the template's latest version before anything is stored (EC-BLK-1 to
 * EC-BLK-3, EC-BLK-6). Then, in one transaction: the import is created, pinned to that version
 * (A-18, EC-BLK-14), its file stored and import.created written. After the commit the job is
 * queued; if that fails, the sweep queues it later. Rows are processed by the worker.
 * An identical file for the same template returns the import that already holds it, with no new
 * job or audit entry (A-17, EC-BLK-9).
 * @param deps { knex, boss }
 * @param upload { templateId, fileName, content: Buffer }
 * → { import, existing }
 */
export async function accept({ knex, boss }, actor, { templateId, fileName, content }) {
  if (!can(actor, 'import.create').allowed) throw new ForbiddenError();
  const csv = readCsv(content);
  const fileSha256 = createHash('sha256').update(content).digest();

  const result = await withTenant(knex, scopeOf(actor), async (ctx) => {
    const latest = await templatesRepo.findLatestVersion(ctx, templateId);
    if (!latest) {
      throw new ValidationError(ERROR_CODES.INVALID_REFERENCE, 'This template does not exist.', {
        field: 'templateId',
      });
    }
    const definition = await templatesRepo.getDefinition(ctx, latest.id);
    const plan = planImportUpload(definition, {
      fileName,
      headers: csv.headers,
      rowCount: csv.rows.length,
    });

    const importId = await repo.insertIfNew(ctx, {
      templateId,
      templateVersionId: latest.id,
      uploadedBy: actor.id,
      fileName: plan.fileName,
      totalRows: csv.rows.length,
      fileSha256,
    });
    if (importId === null) {
      return { import: await repo.findByFile(ctx, templateId, fileSha256), existing: true };
    }
    await repo.insertFile(ctx, { importId, content, fileSha256 });
    await recordAudit(ctx, {
      entityType: 'import',
      entityId: importId,
      action: 'import.created',
      changes: {
        file_name: { old: null, new: plan.fileName },
        total_rows: { old: null, new: csv.rows.length },
        template_version: { old: null, new: latest.version },
      },
    });
    return { import: await repo.findById(ctx, importId), existing: false };
  });

  if (!result.existing) {
    await enqueueImport(boss, { tenantId: actor.tenantId, importId: result.import.id });
  }
  return result;
}

/** One import, for its uploader or an admin (EC-BLK-16: progress is always read from here). */
export async function get({ knex }, actor, importId) {
  return withTenant(knex, scopeOf(actor), (ctx) => loadVisible(ctx, actor, importId));
}

/**
 * Imports newest first: an inspector's own, or the whole tenant's for an admin.
 * → { items, hasMore }
 */
export async function list({ knex }, actor, { after, limit }) {
  if (!can(actor, 'import.list').allowed) throw new ForbiddenError();
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const found = await repo.list(ctx, importListScope(actor), { after, limit });
    return { items: found.slice(0, limit), hasMore: found.length > limit };
  });
}

/**
 * One import's per-row results in file order, optionally one outcome (FR-BLK-5).
 * @param page { outcome?, afterRow: row number or null, limit }
 * → { items, hasMore }
 */
export async function rows({ knex }, actor, importId, { outcome, afterRow, limit }) {
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    await loadVisible(ctx, actor, importId);
    const found = await repo.rows(ctx, importId, { outcome, afterRow, limit });
    return { items: found.slice(0, limit), hasMore: found.length > limit };
  });
}

// Processing, called by the worker's import.process handler (docs/STRUCTURE.md §4). The tenant
// comes from the job, never from the file (EC-TEN-5); the uploader's current status isn't checked
// again, so removing them doesn't stop the import (EC-BLK-15). Each function is one transaction.

/**
 * Starts or resumes an import (EC-BLK-11).
 * @param job { tenantId, importId }
 * → null when there's nothing to do: the import isn't in this tenant, or it already finished.
 *   Otherwise { import (with its tenantId), content, definition, processed: Set of the row numbers
 *   that already have a result }.
 */
export async function start({ knex }, { tenantId, importId }) {
  return withTenant(knex, { tenantId }, async (ctx) => {
    const found = await repo.findForProcessing(ctx, importId);
    if (!found || !importNeedsProcessing(found.status)) return null;
    await repo.markRunning(ctx, importId);
    const definition = await templatesRepo.getDefinition(ctx, found.templateVersionId);
    const processed = new Set(await repo.processedRowNumbers(ctx, importId));
    const { content, ...meta } = found;
    return { import: { ...meta, tenantId }, content, definition, processed };
  });
}

/**
 * Commits one chunk of planned rows (docs/DATA_MODEL.md §8.4), in one transaction: the reports
 * for valid rows, their two audit entries each (EC-AUD-3), a result for every row, then the
 * progress recomputed from the results. Rolls back whole on any failure, so a crash mid-chunk
 * leaves nothing behind. The import row is locked first, so two runs of one import take turns.
 * @param chunk rows from domain's planImportRows
 * → { stopped: true } if the import is no longer running, otherwise { stopped: false, counts }
 */
export async function commitChunk({ knex }, found, chunk) {
  const actor = { id: found.uploadedBy };
  return withTenant(knex, { tenantId: found.tenantId, actor }, async (ctx) => {
    if ((await repo.lockStatus(ctx, found.id)) !== 'running') return { stopped: true };

    const valid = chunk.filter((row) => row.ok);
    const created = new Map(
      (await repo.insertReports(ctx, found, valid)).map((report) => [report.reference, report.id]),
    );
    await recordAuditMany(
      ctx,
      [...created.values()].flatMap((reportId) => [
        { entityType: 'report', entityId: reportId, action: 'report.created', importId: found.id },
        {
          entityType: 'report',
          entityId: reportId,
          action: 'report.submitted',
          changes: { status: { old: 'draft', new: 'submitted' } },
          importId: found.id,
        },
      ]),
    );
    await repo.insertRowResults(
      ctx,
      found.id,
      chunk.map((row) => {
        if (!row.ok) return { ...row, outcome: 'failed' };
        const reportId = created.get(row.reference);
        // A valid row that created nothing: its reference was imported before (EC-BLK-8).
        return { ...row, outcome: reportId ? 'created' : 'skipped', reportId };
      }),
    );
    return { stopped: false, counts: await repo.recount(ctx, found.id) };
  });
}

/**
 * Completes an import once every row has a result, writing import.completed with the final
 * counts. Only the run that completes it writes the entry, so a duplicated job can't write it
 * twice. → true if this call completed it
 */
export async function finish({ knex }, found) {
  return withTenant(
    knex,
    { tenantId: found.tenantId, actor: { id: found.uploadedBy } },
    async (ctx) => {
      const counts = await repo.recount(ctx, found.id);
      if (!(await repo.markCompleted(ctx, found.id))) return false;
      await recordAudit(ctx, {
        entityType: 'import',
        entityId: found.id,
        action: 'import.completed',
        changes: {
          created: { old: null, new: counts.created },
          failed: { old: null, new: counts.failed },
          skipped: { old: null, new: counts.skipped },
        },
      });
      return true;
    },
  );
}

// What the uploader sees on a failed import. The underlying error can hold SQL or internal detail,
// so it goes to the worker's log, never to the import or the API (CLAUDE.md, code rule 6).
export const IMPORT_FAILED_MESSAGE =
  'The import stopped after several attempts. Rows already created are kept; upload the file ' +
  'again to process the rest.';

/**
 * Marks an import failed once its job has used up every retry (EC-BLK-13), from the import.fail
 * dead-letter queue, so it also happens when the worker died rather than threw. Rows already
 * created stay created and counted. Writes import.failed as the uploader.
 * → true if this call failed it; false if it had already finished
 */
export async function fail({ knex }, { tenantId, importId }) {
  const message = IMPORT_FAILED_MESSAGE;
  return withTenant(knex, { tenantId }, async (ctx) => {
    const uploadedBy = await repo.markFailed(ctx, importId, message);
    if (!uploadedBy) return false;
    await repo.recount(ctx, importId);
    await recordAudit(
      { ...ctx, actor: { id: uploadedBy } },
      {
        entityType: 'import',
        entityId: importId,
        action: 'import.failed',
        changes: { error: { old: null, new: message } },
      },
    );
    return true;
  });
}

export const SWEEP_AFTER_MINUTES = 2;

/**
 * Queues again every import that has stayed queued for SWEEP_AFTER_MINUTES (docs/DATA_MODEL.md
 * §8.6): the upload committed but its job was never queued, or was lost. Runs every minute in the
 * worker, tenant by tenant. The singleton key stops it queueing a second job for an import that
 * already has one. → how many imports it queued
 */
export async function sweep({ knex, boss }) {
  let queued = 0;
  for (const tenantId of await tenantsRepo.listIds(knex)) {
    const stale = await withTenant(knex, { tenantId }, (ctx) =>
      repo.listStaleQueued(ctx, SWEEP_AFTER_MINUTES),
    );
    for (const importId of stale) {
      if (await enqueueImport(boss, { tenantId, importId })) queued += 1;
    }
  }
  return queued;
}
