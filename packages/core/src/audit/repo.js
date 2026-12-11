import { assertTenant } from '../db/assertTenant.js';

/**
 * A report's whole history, newest first, with each actor's name, removed users included
 * (EC-AUD-4). Entries from one transaction share created_at, so seq (insertion order) breaks the
 * tie and the order is the same on every read. Bounded below by the report's creation time, which costs nothing now and lets
 * Postgres skip older months once the log is partitioned (docs/DATA_MODEL.md §8.5).
 */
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
    .select([
      'a.id',
      'a.createdAt',
      'a.actorId',
      'u.displayName as actorName',
      'a.entityType',
      'a.entityId',
      'a.action',
      'a.changes',
      'a.reason',
      'a.importId',
    ]);
}
