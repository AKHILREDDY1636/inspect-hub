import { reports, review } from '@inspecthub/core';
import { Router } from 'express';
import { CURSOR_KINDS, decodeCursor, encodeCursor } from '../http/cursor.js';
import { toAuditEntryDto, toReportDto, toReportSummaryDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';

export function reportsRoutes(deps) {
  const router = Router();

  router.post('/', async (req, res) => {
    const { templateId } = schemas.parseInput(schemas.createReport, req.body);
    const report = await reports.create(deps, req.actor, { templateId });
    res.status(201).json(toReportDto(report, req.actor));
  });

  router.get('/mine', async (req, res) => {
    const { status, cursor, limit } = schemas.parseQuery(schemas.myReportsQuery, req.query);
    const after = decodeCursor(cursor, [CURSOR_KINDS.myReports]);
    const page = await reports.listMine(deps, req.actor, {
      status,
      after: after && { createdAt: after.sortKey, id: after.id },
      limit,
    });
    const last = page.items.at(-1);
    res.json({
      items: page.items.map(toReportSummaryDto),
      nextCursor: page.hasMore
        ? encodeCursor(CURSOR_KINDS.myReports, last.createdAt, last.id)
        : null,
    });
  });

  router.get('/:id', async (req, res) => {
    const report = await reports.get(deps, req.actor, schemas.parseId(req.params.id));
    res.json(toReportDto(report, req.actor));
  });

  router.put('/:id/answers', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const body = schemas.parseInput(schemas.saveAnswers, req.body);
    const result = await reports.saveAnswers(deps, req.actor, id, body);
    res.json({ changed: result.changed, report: toReportDto(result.report, req.actor) });
  });

  router.post('/:id/submit', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const { version } = schemas.parseInput(schemas.submitReport, req.body);
    const report = await reports.submit(deps, req.actor, id, { version });
    res.json(toReportDto(report, req.actor));
  });

  router.post('/:id/assign', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const { assigneeId } = schemas.parseInput(schemas.assign, req.body);
    const report = await review.assign(deps, req.actor, id, { assigneeId });
    res.json(toReportDto(report, req.actor));
  });

  router.post('/:id/decision', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const body = schemas.parseInput(schemas.decision, req.body);
    const report = await review.decide(deps, req.actor, id, body);
    res.json(toReportDto(report, req.actor));
  });

  router.post('/:id/send-back', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const { reason } = schemas.parseInput(schemas.sendBack, req.body);
    const report = await reports.sendBack(deps, req.actor, id, { reason });
    res.json(toReportDto(report, req.actor));
  });

  router.get('/:id/history', async (req, res) => {
    const entries = await reports.history(deps, req.actor, schemas.parseId(req.params.id));
    res.json({ items: entries.map(toAuditEntryDto) });
  });

  return router;
}
