import { auth } from '@inspecthub/core';
import { Router } from 'express';
import { toTenantDto, toUserDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';
import { SESSION_COOKIE } from '../middleware/session.js';
import { requireAuth } from '../middleware/requireAuth.js';

// express-session's callback methods, as promises.
const sessionCall = (session, method) =>
  new Promise((resolve, reject) => session[method]((error) => (error ? reject(error) : resolve())));

export function authRoutes(deps) {
  const router = Router();

  router.post('/login', async (req, res) => {
    const input = schemas.parseInput(schemas.login, req.body);
    const { user, tenant } = await auth.login(deps, { ...input, requestId: req.id });
    // A new session ID on every sign-in, so an ID planted before sign-in is worthless.
    await sessionCall(req.session, 'regenerate');
    req.session.userId = user.id;
    req.session.tenantId = tenant.id;
    await sessionCall(req.session, 'save');
    res.json({ user: toUserDto(user), tenant: toTenantDto(tenant) });
  });

  router.post('/logout', requireAuth, async (req, res) => {
    await sessionCall(req.session, 'destroy');
    res.clearCookie(SESSION_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: deps.config.cookieSecure,
    });
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: toUserDto(req.me.user), tenant: toTenantDto(req.me.tenant) });
  });

  return router;
}
