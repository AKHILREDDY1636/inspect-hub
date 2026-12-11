import { imports } from '@inspecthub/core';
import { ValidationError } from '@inspecthub/domain';
import { Router } from 'express';
import { CURSOR_KINDS, decodeCursor, encodeCursor } from '../http/cursor.js';
import { toImportDto, toImportRowDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';
import { uploadFile } from '../http/upload.js';

export function importsRoutes(deps) {
  const router = Router();

  // 202 for a new import, queued for the worker; 200 with existingImport for a file this template
  // already has an import for (A-17, EC-BLK-9).
  router.post('/', uploadFile, async (req, res) => {
    const { templateId } = schemas.parseInput(schemas.importUpload, req.body);
    if (!req.file) {
      throw ValidationError.fields([
        { field: 'file', code: 'REQUIRED', message: 'Choose a CSV file to upload.' },
      ]);
    }
    const result = await imports.accept(deps, req.actor, {
      templateId,
      fileName: req.file.originalname,
      content: req.file.buffer,
    });
    const body = {
      importId: result.import.id,
      status: result.import.status,
      totalRows: result.import.totalRows,
    };
    if (result.existing) res.status(200).json({ ...body, existingImport: true });
    else res.status(202).json(body);
  });

  router.get('/', async (req, res) => {
    const { cursor, limit } = schemas.parseQuery(schemas.importsQuery, req.query);
    const decoded = decodeCursor(cursor, [CURSOR_KINDS.imports]);
    const after = decoded && { createdAt: decoded.sortKey, id: decoded.id };
    const page = await imports.list(deps, req.actor, { after, limit });
    const last = page.items.at(-1);
    res.json({
      items: page.items.map(toImportDto),
      nextCursor: page.hasMore ? encodeCursor(CURSOR_KINDS.imports, last.createdAt, last.id) : null,
    });
  });

  router.get('/:id', async (req, res) => {
    const found = await imports.get(deps, req.actor, schemas.parseId(req.params.id));
    res.json(toImportDto(found));
  });

  router.get('/:id/rows', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const { cursor, limit, outcome } = schemas.parseQuery(schemas.importRowsQuery, req.query);
    const decoded = decodeCursor(cursor, [CURSOR_KINDS.importRows]);
    const page = await imports.rows(deps, req.actor, id, {
      outcome,
      afterRow: decoded ? Number(decoded.id) : null,
      limit,
    });
    const last = page.items.at(-1);
    res.json({
      items: page.items.map(toImportRowDto),
      nextCursor: page.hasMore ? encodeCursor(CURSOR_KINDS.importRows, null, last.rowNumber) : null,
    });
  });

  return router;
}
