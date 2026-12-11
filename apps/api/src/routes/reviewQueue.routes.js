import { review } from '@inspecthub/core';
import { QUEUE_VIEWS } from '@inspecthub/domain';
import { Router } from 'express';
import { decodeCursor, encodeCursor } from '../http/cursor.js';
import { toReportSummaryDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';

const QUEUE_KINDS = Object.values(QUEUE_VIEWS).map((view) => view.kind);

export function reviewQueueRoutes(deps) {
  const router = Router();

  router.get('/', async (req, res) => {
    const { cursor, limit, ...filters } = schemas.parseQuery(schemas.reviewQueueQuery, req.query);
    const after = decodeCursor(cursor, QUEUE_KINDS);
    const page = await review.queue(deps, req.actor, { filters, after, limit });
    const last = page.items.at(-1);
    res.json({
      items: page.items.map(toReportSummaryDto),
      nextCursor: page.hasMore
        ? encodeCursor(page.view.kind, last[page.view.sortKey], last.id)
        : null,
    });
  });

  return router;
}
