import { audit } from '@inspecthub/core';
import { Router } from 'express';
import { CURSOR_KINDS, decodeCursor, encodeCursor } from '../http/cursor.js';
import { toAuditEntryDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';

export function auditRoutes(deps) {
  const router = Router();

  router.get('/', async (req, res) => {
    const { cursor, limit, ...filters } = schemas.parseQuery(schemas.auditQuery, req.query);
    const decoded = decodeCursor(cursor, [CURSOR_KINDS.auditLog]);
    const after = decoded && { createdAt: decoded.sortKey, seq: decoded.id };
    const page = await audit.list(deps, req.actor, { filters, after, limit });
    const last = page.items.at(-1);
    res.json({
      items: page.items.map(toAuditEntryDto),
      nextCursor: page.hasMore
        ? encodeCursor(CURSOR_KINDS.auditLog, last.createdAt, last.seq)
        : null,
    });
  });

  return router;
}
