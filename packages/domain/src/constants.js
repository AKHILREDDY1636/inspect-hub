// Shared vocabulary for the business rules (docs/RULES.md). Frozen so no caller can change them.

export const ROLES = Object.freeze(['admin', 'inspector', 'reviewer']);

export const STATUSES = Object.freeze(['draft', 'submitted', 'in_review', 'approved', 'rejected']);

export const FIELD_TYPES = Object.freeze(['text', 'number', 'date', 'select', 'yesno']);

// Every audit action the database accepts (docs/RULES.md §6, the CHECK on audit_log.action).
export const AUDIT_ACTIONS = Object.freeze([
  'user.added',
  'user.role_changed',
  'user.removed',
  'template.created',
  'template.version_created',
  'report.created',
  'report.draft_edited',
  'report.edited',
  'report.submitted',
  'report.assigned',
  'report.reassigned',
  'report.approved',
  'report.rejected',
  'report.sent_back',
  'import.created',
  'import.completed',
  'import.failed',
]);

export const LIMITS = Object.freeze({
  MAX_SECTIONS: 20,
  MAX_FIELDS: 150,
  MAX_OPTIONS: 100,
  MAX_LABEL_LENGTH: 200,
  // A full report of 150 text fields at the maximum stays within the API's 2 MiB body limit.
  TEXT_MAX_LENGTH: 5000,
  TEXT_DEFAULT_MAX_LENGTH: 2000,
  REASON_MAX_LENGTH: 1000,
  REFERENCE_MAX_LENGTH: 100,
  MAX_CSV_ROWS: 10000,
});

// Field keys that a template may not use: `reference` is the CSV column for the import's own ID.
export const RESERVED_FIELD_KEYS = Object.freeze(['reference']);

export const KEY_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;
