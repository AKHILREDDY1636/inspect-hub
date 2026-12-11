import { auth } from '@inspecthub/core';

/**
 * Turns the session into the current user, re-read from the database on every request (A-22).
 * Sets req.actor ({ id, tenantId, role, requestId }) and req.me ({ user, tenant }). A session whose
 * user is gone or removed is destroyed, and the request continues signed out (EC-USR-1).
 */
export function loadUser(deps) {
  return async (req, res, next) => {
    const { userId, tenantId } = req.session;
    if (!userId) return next();

    const found = await auth.loadActor(deps, { tenantId, userId, requestId: req.id });
    if (!found) {
      await new Promise((resolve, reject) =>
        req.session.destroy((error) => (error ? reject(error) : resolve())),
      );
      return next();
    }
    req.actor = found.actor;
    req.me = { user: found.user, tenant: found.tenant };
    return next();
  };
}
