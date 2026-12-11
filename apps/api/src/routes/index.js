import express, { Router } from 'express';
import { notFound } from '../middleware/errorHandler.js';
import { loadUser } from '../middleware/loadUser.js';
import { requireAuth } from '../middleware/requireAuth.js';
import { requireCsrfHeader } from '../middleware/requireCsrfHeader.js';
import { sessionMiddleware } from '../middleware/session.js';
import { auditRoutes } from './audit.routes.js';
import { authRoutes } from './auth.routes.js';
import { healthRoutes } from './health.routes.js';
import { importsRoutes } from './imports.routes.js';
import { reportsRoutes } from './reports.routes.js';
import { reviewQueueRoutes } from './reviewQueue.routes.js';
import { templatesRoutes } from './templates.routes.js';
import { usersRoutes } from './users.routes.js';

// JSON bodies up to 2 MiB (docs/API.md §1): a 150-field report at the text limits fits.
const JSON_LIMIT = '2mb';

/**
 * Everything under /api. Health comes first, so it needs neither a session nor a body. Every
 * resource router other than health and sign-in is mounted behind requireAuth.
 */
export function apiRoutes(deps) {
  const { config, sessionStore } = deps;
  const router = Router();
  router.use('/health', healthRoutes(deps));
  router.use(requireCsrfHeader);
  router.use(express.json({ limit: JSON_LIMIT }));
  router.use(
    sessionMiddleware({
      store: sessionStore,
      secret: config.sessionSecret,
      cookieSecure: config.cookieSecure,
    }),
  );
  router.use(loadUser(deps));
  router.use('/auth', authRoutes(deps));
  router.use('/users', requireAuth, usersRoutes(deps));
  router.use('/templates', requireAuth, templatesRoutes(deps));
  router.use('/reports', requireAuth, reportsRoutes(deps));
  router.use('/review-queue', requireAuth, reviewQueueRoutes(deps));
  router.use('/audit', requireAuth, auditRoutes(deps));
  router.use('/imports', requireAuth, importsRoutes(deps));
  router.use(notFound);
  return router;
}
