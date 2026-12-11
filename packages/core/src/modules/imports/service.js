import { createHash } from 'node:crypto';
import {
  ERROR_CODES,
  ForbiddenError,
  NotFoundError,
  ValidationError,
  can,
  importListScope,
  planImportUpload,
} from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import { enqueueImport } from '../../jobs/queue.js';
import * as templatesRepo from '../templates/repo.js';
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
