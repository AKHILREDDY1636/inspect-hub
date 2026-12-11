import {
  ForbiddenError,
  NotFoundError,
  can,
  planRemoval,
  planRoleChange,
  validateNewUser,
} from '@inspecthub/domain';
import { recordAudit } from '../../audit/record.js';
import { withTenant } from '../../db/withTenant.js';
import { hashPassword } from '../auth/password.js';
import * as repo from './repo.js';

const scopeOf = (actor) => ({ tenantId: actor.tenantId, actor, requestId: actor.requestId });

function assertAllowed(actor, action) {
  if (!can(actor, action).allowed) throw new ForbiddenError();
}

/** Admin: every user in the tenant, optionally by role and active flag. */
export async function list({ knex }, actor, filters) {
  assertAllowed(actor, 'user.list');
  return withTenant(knex, scopeOf(actor), (ctx) => repo.list(ctx, filters));
}

/** Anyone: names and roles only, for filters and pickers (docs/API.md §4). */
export async function directory({ knex }, actor) {
  assertAllowed(actor, 'user.directory');
  return withTenant(knex, scopeOf(actor), (ctx) => repo.directory(ctx));
}

/** Admin adds a user with a temporary password (FR-USR-4, A-23). Audit: user.added. */
export async function add({ knex }, actor, input) {
  assertAllowed(actor, 'user.add');
  const { email, displayName, role, temporaryPassword } = validateNewUser(input);
  // Hashed before the transaction opens, so no connection is held while argon2 works.
  const passwordHash = await hashPassword(temporaryPassword);
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const user = await repo.insert(ctx, { email, displayName, role, passwordHash });
    await recordAudit(ctx, {
      entityType: 'user',
      entityId: user.id,
      action: 'user.added',
      changes: {
        email: { old: null, new: email },
        display_name: { old: null, new: displayName },
        role: { old: null, new: role },
      },
    });
    return user;
  });
}

async function loadTarget(ctx, userId) {
  const target = await repo.findByIdForUpdate(ctx, userId);
  if (!target) throw new NotFoundError();
  return target;
}

/**
 * Admin changes a user's role. It takes effect on the user's next request (A-22).
 * → { changed, user }; a role the user already has changes nothing and writes nothing.
 * Audit: user.role_changed.
 */
export async function changeRole({ knex }, actor, userId, role) {
  assertAllowed(actor, 'user.changeRole');
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const target = await loadTarget(ctx, userId);
    const plan = planRoleChange(actor, target, role);
    if (!plan.changed) return { changed: false, user: target };

    const user = await repo.updateRole(ctx, userId, role);
    await recordAudit(ctx, {
      entityType: 'user',
      entityId: userId,
      action: 'user.role_changed',
      changes: plan.changes,
    });
    return { changed: true, user };
  });
}

/**
 * Admin removes a user by deactivating them (A-21): sign-in stops, and their sessions are deleted
 * in the same transaction. Their reports and audit history keep pointing at them.
 * Audit: user.removed.
 */
export async function remove({ knex }, actor, userId) {
  assertAllowed(actor, 'user.remove');
  return withTenant(knex, scopeOf(actor), async (ctx) => {
    const target = await loadTarget(ctx, userId);
    const plan = planRemoval(actor, target);

    const user = await repo.deactivate(ctx, userId);
    await repo.deleteSessions(ctx, userId);
    await recordAudit(ctx, {
      entityType: 'user',
      entityId: userId,
      action: 'user.removed',
      changes: plan.changes,
    });
    return user;
  });
}
