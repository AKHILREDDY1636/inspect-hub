import { users } from '@inspecthub/core';
import { Router } from 'express';
import { toUserDto } from '../http/presenters.js';
import * as schemas from '../http/schemas.js';

export function usersRoutes(deps) {
  const router = Router();

  router.get('/', async (req, res) => {
    const filters = schemas.parseQuery(schemas.userFilters, req.query);
    const items = await users.list(deps, req.actor, filters);
    res.json({ items: items.map(toUserDto), nextCursor: null });
  });

  router.get('/directory', async (req, res) => {
    const items = await users.directory(deps, req.actor);
    res.json({ items });
  });

  // The body's fields are checked by the domain rule (validateNewUser), which lists every problem.
  router.post('/', async (req, res) => {
    const user = await users.add(deps, req.actor, req.body ?? {});
    res.status(201).json(toUserDto(user));
  });

  router.patch('/:id/role', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const { role } = schemas.parseInput(schemas.roleChange, req.body);
    const result = await users.changeRole(deps, req.actor, id, role);
    res.json({ changed: result.changed, user: toUserDto(result.user) });
  });

  router.delete('/:id', async (req, res) => {
    const id = schemas.parseId(req.params.id);
    const user = await users.remove(deps, req.actor, id);
    res.json({ user: toUserDto(user) });
  });

  return router;
}
