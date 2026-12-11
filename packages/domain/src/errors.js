// Typed errors raised by the business rules (docs/RULES.md §7). The class says which kind of
// failure it is; the code says exactly what went wrong. HTTP status codes are not decided here:
// the API's error handler maps each class to one.

export const ERROR_CODES = Object.freeze({
  MALFORMED_REQUEST: 'MALFORMED_REQUEST',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  CSRF_CHECK_FAILED: 'CSRF_CHECK_FAILED',
  PAYLOAD_TOO_LARGE: 'PAYLOAD_TOO_LARGE',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  REASON_REQUIRED: 'REASON_REQUIRED',
  INVALID_REFERENCE: 'INVALID_REFERENCE',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  INVALID_TRANSITION: 'INVALID_TRANSITION',
  REPORT_LOCKED: 'REPORT_LOCKED',
  ALREADY_ASSIGNED: 'ALREADY_ASSIGNED',
  CANNOT_CHANGE_OWN_ACCOUNT: 'CANNOT_CHANGE_OWN_ACCOUNT',
  USER_INACTIVE: 'USER_INACTIVE',
  EMAIL_TAKEN: 'EMAIL_TAKEN',
  TEMPLATE_KEY_TAKEN: 'TEMPLATE_KEY_TAKEN',
  TEMPLATE_VERSION_CONFLICT: 'TEMPLATE_VERSION_CONFLICT',
  INVALID_FILTER: 'INVALID_FILTER',
  INVALID_CURSOR: 'INVALID_CURSOR',
  INVALID_FILE: 'INVALID_FILE',
  INVALID_CSV_HEADER: 'INVALID_CSV_HEADER',
  TOO_MANY_ROWS: 'TOO_MANY_ROWS',
});

export class AppError extends Error {
  constructor(code, message, details) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

/** The input breaks a rule. `details.fields` lists each problem as { field, code, message }. */
export class ValidationError extends AppError {
  static fields(fields) {
    const count = fields.length;
    return new ValidationError(
      ERROR_CODES.VALIDATION_FAILED,
      count === 1 ? '1 field needs attention.' : `${count} fields need attention.`,
      { fields },
    );
  }
}

/** No signed-in user (UNAUTHENTICATED), or a sign-in that failed (INVALID_CREDENTIALS). */
export class AuthenticationError extends AppError {}

/** The request itself is unusable: not JSON (MALFORMED_REQUEST), too large (PAYLOAD_TOO_LARGE). */
export class RequestError extends AppError {}

/** The actor can see the record but may not do this. */
export class ForbiddenError extends AppError {
  constructor(message = 'You are not allowed to do this.', code = ERROR_CODES.FORBIDDEN) {
    super(code, message);
  }
}

/** The record does not exist, or the actor may not see it. Both look the same on purpose. */
export class NotFoundError extends AppError {
  constructor(message = 'Not found.') {
    super(ERROR_CODES.NOT_FOUND, message);
  }
}

/** The action conflicts with the record's current state. */
export class ConflictError extends AppError {}
