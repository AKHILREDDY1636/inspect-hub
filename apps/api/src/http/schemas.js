import {
  AUDIT_ACTIONS,
  ERROR_CODES,
  KEY_PATTERN,
  NotFoundError,
  ROLES,
  STATUSES,
  ValidationError,
} from '@inspecthub/domain';
import { z } from 'zod';

// Request shapes only (docs/STRUCTURE.md §3). Whether a value is allowed is packages/domain's
// job; these check that the request has the fields a service needs, of the right JSON type.

const requiredText = z.string().trim().min(1);

export const login = z.object({
  organisation: requiredText,
  email: requiredText,
  password: z.string().min(1),
});

export const userFilters = z.object({
  role: z.enum(ROLES).optional(),
  active: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const roleChange = z.object({ role: z.string() });

export const createReport = z.object({ templateId: z.uuid() });

// The answers' values are checked against the report's template version by validateAnswers.
export const saveAnswers = z.object({
  version: z.int().positive(),
  answers: z.record(z.string(), z.unknown()),
  reason: z.string().nullable().optional(),
});

export const submitReport = z.object({ version: z.int().positive() });

export const sendBack = z.object({ reason: z.string().nullable().optional() });

// A reviewer sends {} (themselves); an admin names the reviewer. Who may send what is domain's.
// An admin also sends who was assigned when they chose (null for nobody); a reviewer sends neither.
export const assign = z.object({
  assigneeId: z.uuid().optional(),
  expectedAssigneeId: z.uuid().nullable().optional(),
});

export const decision = z.object({
  decision: z.enum(['approve', 'reject']),
  reason: z.string().nullable().optional(),
});

export const listPage = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const myReportsQuery = listPage.extend({ status: z.enum(STATUSES).optional() });

// Dates are checked as real calendar dates by the domain; here only their shape.
const isoDateShape = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Must be a date written YYYY-MM-DD.');

export const reviewQueueQuery = listPage.extend({
  status: z.enum(STATUSES).optional(),
  templateId: z.uuid().optional(),
  inspectorId: z.uuid().optional(),
  assigneeId: z.union([z.literal('me'), z.uuid()]).optional(),
  submittedFrom: isoDateShape.optional(),
  submittedTo: isoDateShape.optional(),
  field: z.string().regex(KEY_PATTERN, 'Must be a field key such as roof_condition.').optional(),
  value: z.string().optional(),
});

export const importUpload = z.object({ templateId: z.uuid() });

export const importsQuery = listPage;

export const importRowsQuery = listPage.extend({
  outcome: z.enum(['created', 'failed', 'skipped']).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(50),
});

export const auditQuery = listPage.extend({
  from: isoDateShape.optional(),
  to: isoDateShape.optional(),
  entityType: z.enum(['user', 'template', 'report', 'import']).optional(),
  entityId: z.uuid().optional(),
  action: z.enum(AUDIT_ACTIONS).optional(),
  actorId: z.uuid().optional(),
});

// The field-level code for a Zod issue, from the codes in docs/RULES.md §7.
function fieldCode(issue) {
  if (issue.code === 'invalid_type' && issue.input === undefined) return 'REQUIRED';
  if (issue.code === 'too_small') return issue.minimum === 1 ? 'REQUIRED' : 'BELOW_MIN';
  if (issue.code === 'too_big') return issue.origin === 'string' ? 'TOO_LONG' : 'ABOVE_MAX';
  if (issue.code === 'invalid_value') return 'INVALID_OPTION';
  return 'INVALID_TYPE';
}

function fieldsOf(error) {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    code: fieldCode(issue),
    message: issue.message,
  }));
}

/** Parses a body with `schema`; a mismatch is 422 VALIDATION_FAILED listing each field. */
export function parseInput(schema, input) {
  const parsed = schema.safeParse(input ?? {}, { reportInput: true });
  if (parsed.success) return parsed.data;
  throw ValidationError.fields(fieldsOf(parsed.error));
}

/** Parses a query string with `schema`; a mismatch is 422 INVALID_FILTER listing each field. */
export function parseQuery(schema, query) {
  const parsed = schema.safeParse(query, { reportInput: true });
  if (parsed.success) return parsed.data;
  throw new ValidationError(ERROR_CODES.INVALID_FILTER, 'Some filters are not valid.', {
    fields: fieldsOf(parsed.error),
  });
}

/** A version number from the URL; anything but a positive integer names nothing, so 404. */
export function parseVersion(raw) {
  const parsed = z.coerce.number().int().positive().safeParse(raw);
  if (!parsed.success || String(parsed.data) !== raw) throw new NotFoundError();
  return parsed.data;
}

/**
 * An ID from the URL. One that isn't a UUID can't name anything, so it is 404 like any other
 * missing record, rather than reaching Postgres as a cast error.
 */
export function parseId(raw) {
  if (!z.uuid().safeParse(raw).success) throw new NotFoundError();
  return raw;
}
