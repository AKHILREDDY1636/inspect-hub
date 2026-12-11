import { ERROR_CODES, ForbiddenError } from '@inspecthub/domain';

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Every change request, sign-in included, must carry X-Requested-With: InspectHub (docs/API.md §1).
 * A cross-site form can't set a custom header, and a cross-site fetch that sets one needs a CORS
 * preflight, which this API never grants. Together with SameSite=Lax cookies, that stops CSRF.
 */
export function requireCsrfHeader(req, res, next) {
  if (CHANGES.has(req.method) && req.get('X-Requested-With') !== 'InspectHub') {
    throw new ForbiddenError(
      'This request is missing the X-Requested-With: InspectHub header.',
      ERROR_CODES.CSRF_CHECK_FAILED,
    );
  }
  next();
}
