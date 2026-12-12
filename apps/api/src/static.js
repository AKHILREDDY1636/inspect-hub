import path from 'node:path';
import express, { Router } from 'express';
import { notFound } from './middleware/errorHandler.js';

/**
 * Serves the built SPA (apps/web/dist) from the same origin as the API (docs/API.md §1), so the
 * session cookie and the CSRF header need no CORS. Mounted after /api, so API paths never reach it.
 * - /assets: Vite's hashed files, cached for a year; a missing one is a 404, never the page.
 * - Any other GET: a file from the build if there is one, otherwise index.html, so the app's own
 *   routes (/reports/…, /queue) survive a reload. index.html is never cached, so a new build is
 *   picked up straight away.
 */
export function serveWeb(dir) {
  const router = Router();
  router.use(
    '/assets',
    express.static(path.join(dir, 'assets'), { immutable: true, maxAge: '1y', index: false }),
    notFound,
  );
  router.use(express.static(dir, { index: false }));
  router.get('/{*path}', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(path.join(dir, 'index.html'));
  });
  return router;
}
