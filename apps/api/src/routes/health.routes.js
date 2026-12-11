import { Router } from 'express';

/** GET /api/health: 200 when the database answers, 503 when it doesn't (docs/API.md §2). */
export function healthRoutes({ knex }) {
  const router = Router();
  router.get('/', async (req, res) => {
    try {
      await knex.raw('select 1');
    } catch (error) {
      req.log.warn({ err: error }, 'health check: database unavailable');
      res.status(503).json({ status: 'unavailable' });
      return;
    }
    res.json({ status: 'ok' });
  });
  return router;
}
