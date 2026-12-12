import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { apiRoutes } from './routes/index.js';
import { serveWeb } from './static.js';

/**
 * Builds the Express app from its dependencies, without listening, so tests drive it with
 * Supertest against the real database.
 * @param deps { knex, sessionStore, boss, config, webDir }: knex and boss connect as the app role;
 *        boss only enqueues (the CSV upload). webDir, the built SPA, is served when given.
 */
export function createApp(deps) {
  const app = express();
  app.use(requestContext(deps.config));
  app.use(helmet());
  app.use('/api', apiRoutes(deps));
  if (deps.webDir) app.use(serveWeb(deps.webDir));
  app.use(errorHandler);
  return app;
}
