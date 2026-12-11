import { assertTenant } from '../../db/assertTenant.js';
import { mapPgErrors } from '../../db/pgErrors.js';

const COLUMNS = ['id', 'email', 'displayName', 'role', 'active', 'createdAt'];

/** The whole tenant, by name (docs/API.md §4: at most about 1,000 users, so no paging). */
export function list(ctx, { role, active } = {}) {
  assertTenant(ctx);
  const query = ctx.trx('users').where({ tenantId: ctx.tenantId });
  if (role !== undefined) query.andWhere({ role });
  if (active !== undefined) query.andWhere({ active });
  return query.orderBy([{ column: 'displayName' }, { column: 'id' }]).select(COLUMNS);
}

export function directory(ctx) {
  assertTenant(ctx);
  return ctx
    .trx('users')
    .where({ tenantId: ctx.tenantId })
    .orderBy([{ column: 'displayName' }, { column: 'id' }])
    .select(['id', 'displayName', 'role', 'active']);
}

/** Inserts a user. A duplicate email in the tenant is EMAIL_TAKEN (EC-USR-4). */
export async function insert(ctx, { email, displayName, role, passwordHash }) {
  assertTenant(ctx);
  const [user] = await mapPgErrors(
    ctx
      .trx('users')
      .insert({ tenantId: ctx.tenantId, email, displayName, role, passwordHash })
      .returning(COLUMNS),
  );
  return user;
}

/**
 * Reads a user and locks the row until the transaction ends, so a role change and a removal of the
 * same user can't interleave between the rule check and the write.
 */
export function findByIdForUpdate(ctx, id) {
  assertTenant(ctx);
  return ctx.trx('users').where({ tenantId: ctx.tenantId, id }).forUpdate().first(COLUMNS);
}

export async function updateRole(ctx, id, role) {
  assertTenant(ctx);
  const [user] = await ctx
    .trx('users')
    .where({ tenantId: ctx.tenantId, id, active: true })
    .update({ role, updatedAt: ctx.trx.fn.now() })
    .returning(COLUMNS);
  return user;
}

export async function deactivate(ctx, id) {
  assertTenant(ctx);
  const now = ctx.trx.fn.now();
  const [user] = await ctx
    .trx('users')
    .where({ tenantId: ctx.tenantId, id, active: true })
    .update({ active: false, deactivatedAt: now, updatedAt: now })
    .returning(COLUMNS);
  return user;
}

/**
 * Deletes every session of a user (docs/DATA_MODEL.md §5.6). The session table isn't
 * tenant-scoped, but user IDs are UUIDs, so this can only match that one user's sessions.
 */
export function deleteSessions(ctx, userId) {
  assertTenant(ctx);
  return ctx.trx('session').whereRaw("sess->>'userId' = ?", [userId]).delete();
}

/** The user, if they are an active reviewer in the tenant: the only valid assignee (EC-REV-4). */
export function findActiveReviewer(ctx, id) {
  assertTenant(ctx);
  return ctx
    .trx('users')
    .where({ tenantId: ctx.tenantId, id, role: 'reviewer', active: true })
    .first('id');
}
