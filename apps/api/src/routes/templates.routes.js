import { templates } from '@inspecthub/core';
import { Router } from 'express';
import { toTemplateDto, toTemplateSummaryDto, toTemplateVersionDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';

// Read-only in the MVP: templates are created and versioned by the seed (docs/API.md §5).
export function templatesRoutes(deps) {
  const router = Router();

  router.get('/', async (req, res) => {
    const items = await templates.list(deps, req.actor);
    res.json({ items: items.map(toTemplateSummaryDto) });
  });

  router.get('/:id', async (req, res) => {
    const template = await templates.get(deps, req.actor, schemas.parseId(req.params.id));
    res.json(toTemplateDto(template));
  });

  router.get('/:id/versions/:version', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const version = schemas.parseVersion(req.params.version);
    const found = await templates.getVersion(deps, req.actor, id, version);
    // A version never changes, so the browser may keep it (docs/API.md §5).
    res.set('Cache-Control', 'private, max-age=86400, immutable');
    res.json(toTemplateVersionDto(found));
  });

  return router;
}
