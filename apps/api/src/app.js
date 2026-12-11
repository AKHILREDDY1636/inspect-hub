import express from 'express';
import helmet from 'helmet';
import { errorHandler } from './middleware/errorHandler.js';
import { requestContext } from './middleware/requestContext.js';
import { apiRoutes } from './routes/index.js';

/**
 * Builds the Express app from its dependencies, without listening, so tests drive it with
 * Supertest against the real database.
 * @param deps { knex, sessionStore, config }: knex connects as the app role.
 */
export function createApp(deps) {
  const app = express();
  app.use(requestContext(deps.config));
  app.use(helmet());
  app.use('/api', apiRoutes(deps));
  app.use(errorHandler);
  return app;
}
