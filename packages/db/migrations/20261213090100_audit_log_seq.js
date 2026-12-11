// A deterministic order for audit entries (docs/DATA_MODEL.md §5.7). created_at is the
// transaction's start time, so every entry one transaction writes (a CSV row's report.created and
// report.submitted, say) has the same created_at, and the random id can't order them. seq follows
// insertion order, so ordering by (created_at, seq) is stable. Adding the column rewrites the
// table without firing the append-only row triggers, which fire only on UPDATE and DELETE.

export async function up(knex) {
  await knex.raw(`
    ALTER TABLE audit_log ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY;
    DROP INDEX audit_log_tenant_time_idx;
    CREATE INDEX audit_log_tenant_time_idx ON audit_log (tenant_id, created_at DESC, seq DESC);
  `);
}

export async function down(knex) {
  await knex.raw(`
    DROP INDEX audit_log_tenant_time_idx;
    CREATE INDEX audit_log_tenant_time_idx ON audit_log (tenant_id, created_at DESC, id DESC);
    ALTER TABLE audit_log DROP COLUMN seq;
  `);
}
