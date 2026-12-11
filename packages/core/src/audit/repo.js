import { assertTenant } from '../db/assertTenant.js';

/**
 * A report's whole history, newest first, with each actor's name, removed users included
 * (EC-AUD-4). Entries from one transaction share created_at, so seq (insertion order) breaks the
 * tie and the order is the same on every read. Bounded below by the report's creation time, which costs nothing now and lets
 * Postgres skip older months once the log is partitioned (docs/DATA_MODEL.md §8.5).
 */
const ENTRY_COLUMNS = [
  'a.id',
  'a.seq',
  'a.createdAt',
  'a.actorId',
  'u.displayName as actorName',
  'a.entityType',
  'a.entityId',
  'a.action',
  'a.changes',
  'a.reason',
  'a.importId',
];

export function reportHistory(ctx, reportId, since) {
  assertTenant(ctx);
  return ctx
    .trx('auditLog as a')
    .leftJoin('users as u', 'u.id', 'a.actorId')
    .where({
      'a.tenantId': ctx.tenantId,
      'a.entityType': 'report',
      'a.entityId': reportId,
    })
    .andWhere('a.createdAt', '>=', since)
    .orderBy([
      { column: 'a.createdAt', order: 'desc' },
      { column: 'a.seq', order: 'desc' },
    ])
    .select(ENTRY_COLUMNS);
}

/**
 * One keyset page of the tenant's audit log, newest first, within a time window (docs/DATA_MODEL.md
 * §8.5): a range scan on (tenant_id, created_at DESC, seq DESC), `limit + 1` rows, no count.
 * @param query { start, before, entityType?, entityId?, action?, actorId?,
 *                after?: { createdAt, seq } of the previous page's last entry }
 */
export function tenantLog(ctx, query, limit) {
  assertTenant(ctx);
  const { start, before, entityType, entityId, action, actorId, after } = query;
  const log = ctx
    .trx('auditLog as a')
    .leftJoin('users as u', 'u.id', 'a.actorId')
    .where('a.tenantId', ctx.tenantId)
    .andWhere('a.createdAt', '>=', start)
    .andWhere('a.createdAt', '<', before);
  if (entityType) log.andWhere('a.entityType', entityType);
  if (entityId) log.andWhere('a.entityId', entityId);
  if (action) log.andWhere('a.action', action);
  if (actorId) log.andWhere('a.actorId', actorId);
  if (after) {
    log.andWhereRaw('(a.created_at, a.seq) < (?::timestamptz, ?::bigint)', [
      after.createdAt,
      after.seq,
    ]);
  }
  return log
    .orderBy([
      { column: 'a.createdAt', order: 'desc' },
      { column: 'a.seq', order: 'desc' },
    ])
    .limit(limit + 1)
    .select(ENTRY_COLUMNS);
}
