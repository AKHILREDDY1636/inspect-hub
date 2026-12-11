import { availableActions } from '@inspecthub/domain';

// Service results → response bodies (docs/API.md "Common objects"). Only the listed fields are
// sent, so a column added later (or a password hash) can never leak by accident.

export function toUserDto(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
}

export function toTenantDto(tenant) {
  return { id: tenant.id, code: tenant.code, name: tenant.name };
}

const userRef = (id, displayName) => (id ? { id, displayName } : null);

export function toTemplateSummaryDto(template) {
  return {
    id: template.id,
    key: template.key,
    name: template.name,
    latestVersion: template.latestVersion,
    updatedAt: template.updatedAt,
  };
}

export function toTemplateDto(template) {
  return {
    id: template.id,
    key: template.key,
    name: template.name,
    latestVersion: template.latestVersion,
    definition: template.definition,
    versions: template.versions.map((version) => ({
      version: version.version,
      createdAt: version.createdAt,
      createdBy: userRef(version.createdById, version.createdByName),
    })),
  };
}

export function toTemplateVersionDto(version) {
  return {
    templateId: version.templateId,
    version: version.version,
    definition: version.definition,
    createdAt: version.createdAt,
  };
}

/** ReportSummary: a report without its answers, for lists (docs/API.md "Common objects"). */
export function toReportSummaryDto(report) {
  return {
    id: report.id,
    reference: report.reference,
    status: report.status,
    version: report.version,
    template: { id: report.templateId, key: report.templateKey, name: report.templateName },
    templateVersion: report.templateVersion,
    inspector: userRef(report.inspectorId, report.inspectorName),
    assignee: userRef(report.assigneeId, report.assigneeName),
    importId: report.importId,
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
    submittedAt: report.submittedAt,
    decidedAt: report.decidedAt,
  };
}

/**
 * Report: the summary plus answers and allowedActions. allowedActions comes from the same
 * permission table and status machine the server enforces, so the UI only offers what will work.
 */
export function toReportDto(report, actor) {
  return {
    ...toReportSummaryDto(report),
    answers: report.answers,
    allowedActions: availableActions(actor, report),
  };
}

/** AuditEntry (docs/API.md §6). The actor is null for entries the system wrote. */
export function toAuditEntryDto(entry) {
  return {
    id: entry.id,
    createdAt: entry.createdAt,
    actor: userRef(entry.actorId, entry.actorName),
    entityType: entry.entityType,
    entityId: entry.entityId,
    action: entry.action,
    changes: entry.changes,
    reason: entry.reason,
    importId: entry.importId,
  };
}

/** Import and ImportSummary (docs/API.md §8): the same object. */
export function toImportDto(found) {
  return {
    id: found.id,
    fileName: found.fileName,
    status: found.status,
    template: { id: found.templateId, name: found.templateName },
    templateVersion: found.templateVersion,
    uploadedBy: userRef(found.uploadedBy, found.uploadedByName),
    totalRows: found.totalRows,
    processedRows: found.processedRows,
    createdCount: found.createdCount,
    failedCount: found.failedCount,
    skippedCount: found.skippedCount,
    error: found.error,
    createdAt: found.createdAt,
    startedAt: found.startedAt,
    finishedAt: found.finishedAt,
  };
}

/** One row's result: its outcome, the report it created, or its errors. */
export function toImportRowDto(row) {
  return {
    rowNumber: row.rowNumber,
    outcome: row.outcome,
    reference: row.reference,
    reportId: row.reportId,
    errors: row.errors,
  };
}
