import express, { Router } from 'express';
import { notFound } from '../middleware/errorHandler.js';
import { requireCsrfHeader } from '../middleware/requireCsrfHeader.js';
import { sessionMiddleware } from '../middleware/session.js';
import { healthRoutes } from './health.routes.js';

// JSON bodies up to 2 MiB (docs/API.md §1): a 150-field report at the text limits fits.
const JSON_LIMIT = '2mb';

/** Everything under /api. Health comes first, so it needs neither a session nor a body. */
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
  router.use(notFound);
  return router;
}
