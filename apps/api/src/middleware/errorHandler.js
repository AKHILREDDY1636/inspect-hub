import { AppError, ERROR_CODES, RequestError } from '@inspecthub/domain';

// The HTTP status for every error code in docs/RULES.md §7.
const STATUS = {
  MALFORMED_REQUEST: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  CSRF_CHECK_FAILED: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  INVALID_TRANSITION: 409,
  REPORT_LOCKED: 409,
  ALREADY_ASSIGNED: 409,
  CANNOT_CHANGE_OWN_ACCOUNT: 409,
  EMAIL_TAKEN: 409,
  TEMPLATE_VERSION_CONFLICT: 409,
  TEMPLATE_KEY_TAKEN: 409,
  USER_INACTIVE: 409,
  PAYLOAD_TOO_LARGE: 413,
  VALIDATION_FAILED: 422,
  REASON_REQUIRED: 422,
  INVALID_REFERENCE: 422,
  INVALID_FILE: 422,
  INVALID_CSV_HEADER: 422,
  TOO_MANY_ROWS: 422,
  INVALID_FILTER: 422,
  INVALID_CURSOR: 422,
};

// express.json() reports problems with the body itself as errors with a `type`.
function fromBodyParser(error) {
  if (error.type === 'entity.too.large') {
    return new RequestError(ERROR_CODES.PAYLOAD_TOO_LARGE, 'The request body is too large.', {
      limitBytes: error.limit,
    });
  }
  return new RequestError(ERROR_CODES.MALFORMED_REQUEST, 'The request body is not valid JSON.');
}

const isBodyParserError = (error) =>
  typeof error?.type === 'string' && error.status >= 400 && error.status < 500;

/** 404 for any /api path no route matched, in the same error shape. */
export function notFound(req, res) {
  res.status(404).json({
    error: { code: ERROR_CODES.NOT_FOUND, message: 'Not found.', requestId: req.id },
  });
}

/**
 * The one place errors become responses (CLAUDE.md, code rule 6). Typed errors keep their code,
 * message and details; anything else is logged with its stack and answered with a bare 500, so no
 * stack trace or SQL reaches the client. A code missing from STATUS is a bug, so it is a 500 too.
 */
// Express recognises error handlers by their four parameters, so `next` stays although unused.
// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  const typed = isBodyParserError(error) ? fromBodyParser(error) : error;

  if (typed instanceof AppError && typed.code in STATUS) {
    // A CHECK constraint firing means the database caught what packages/domain should have.
    if (typed.cause?.code === '23514') {
      req.log.warn({ err: typed.cause }, 'a CHECK constraint rejected a change');
    }
    res.status(STATUS[typed.code]).json({
      error: {
        code: typed.code,
        message: typed.message,
        ...(typed.details === undefined ? {} : { details: typed.details }),
        requestId: req.id,
      },
    });
    return;
  }

  req.log.error({ err: error }, 'unexpected error');
  res.status(500).json({
    error: {
      code: ERROR_CODES.INTERNAL_ERROR,
      message: 'Something went wrong. Please try again.',
      requestId: req.id,
    },
  });
}
