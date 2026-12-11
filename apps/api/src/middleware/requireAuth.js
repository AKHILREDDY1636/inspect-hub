import { AuthenticationError, ERROR_CODES } from '@inspecthub/domain';

/** 401 for a request without a signed-in, active user (EC-USR-1, EC-USR-6). */
export function requireAuth(req, res, next) {
  if (!req.actor) {
    throw new AuthenticationError(ERROR_CODES.UNAUTHENTICATED, 'Please sign in.');
  }
  next();
}
