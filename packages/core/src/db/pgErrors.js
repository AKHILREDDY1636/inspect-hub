import { ConflictError, ERROR_CODES, ValidationError } from '@inspecthub/domain';

// Postgres errors → the typed errors of docs/RULES.md §7. The rules in packages/domain should
// catch these first; the constraints are the backstop that holds under concurrency.

const UNIQUE_CONSTRAINTS = {
  users_tenant_id_email_key: () =>
    new ConflictError(ERROR_CODES.EMAIL_TAKEN, 'A user with this email already exists.'),
  templates_tenant_id_key_key: () =>
    new ConflictError(ERROR_CODES.TEMPLATE_KEY_TAKEN, 'A template with this key already exists.'),
  template_versions_template_id_version_key: () =>
    new ConflictError(
      ERROR_CODES.TEMPLATE_VERSION_CONFLICT,
      'Another version of this template was published first.',
    ),
};

const toCamelCase = (name) => name.replace(/_([a-z0-9])/g, (_, letter) => letter.toUpperCase());

// "Key (tenant_id, template_id)=(…) is not present in table …" → "templateId": the last column
// of the key is the reference that was wrong; tenant_id is only there to scope it.
function referencedField(detail = '') {
  const columns = /^Key \(([^)]+)\)/.exec(detail)?.[1].split(', ') ?? [];
  const column = columns.at(-1);
  return column ? toCamelCase(column) : null;
}

/**
 * Returns the typed error for a Postgres error, or the error itself when it has no typed form.
 * 42501 (permission denied, or a row-level security check) is deliberately left as it is: it
 * means a bug, so it becomes a logged 500. The original error is kept as `cause`.
 */
export function translatePgError(error) {
  switch (error?.code) {
    case '23505': {
      const make = UNIQUE_CONSTRAINTS[error.constraint];
      return make ? Object.assign(make(), { cause: error }) : error;
    }
    case '23503':
      return Object.assign(
        new ValidationError(ERROR_CODES.INVALID_REFERENCE, 'A referenced record does not exist.', {
          field: referencedField(error.detail),
        }),
        { cause: error },
      );
    case '23514':
      return Object.assign(
        new ValidationError(ERROR_CODES.VALIDATION_FAILED, 'This change breaks a data rule.', {
          fields: [],
        }),
        { cause: error },
      );
    default:
      return error;
  }
}

/** Awaits a query and rethrows any Postgres error in its typed form. For repository writes. */
export async function mapPgErrors(query) {
  try {
    return await query;
  } catch (error) {
    throw translatePgError(error);
  }
}
