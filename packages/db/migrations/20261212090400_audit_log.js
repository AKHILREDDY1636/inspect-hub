// The append-only audit log (docs/DATA_MODEL.md §5.7). One plain table in the MVP: monthly
// partitioning is the documented next step. Append-only is enforced three ways: the app role is
// granted only SELECT and INSERT (migration 20261212090500), these triggers reject UPDATE, DELETE
// and TRUNCATE for every role but the superuser, and RLS scopes reads and inserts to one tenant.

export async function up(knex) {
  await knex.raw(`
    CREATE TABLE audit_log (
      id           uuid NOT NULL DEFAULT gen_random_uuid(),
      created_at   timestamptz(3) NOT NULL DEFAULT now(),
      tenant_id    uuid NOT NULL,
      actor_id     uuid,
      entity_type  text NOT NULL CHECK (entity_type IN ('user', 'template', 'report', 'import')),
      entity_id    uuid NOT NULL,
      action       text NOT NULL CHECK (action IN (
                     'user.added', 'user.role_changed', 'user.removed',
                     'template.created', 'template.version_created',
                     'report.created', 'report.draft_edited', 'report.edited', 'report.submitted',
                     'report.assigned', 'report.reassigned', 'report.approved', 'report.rejected',
                     'report.sent_back',
                     'import.created', 'import.completed', 'import.failed')),
      changes      jsonb,
      reason       text,
      import_id    uuid,
      request_id   text,
      PRIMARY KEY (id),
      FOREIGN KEY (tenant_id) REFERENCES tenants (id),
      FOREIGN KEY (tenant_id, actor_id) REFERENCES users (tenant_id, id),
      CHECK (action NOT IN ('report.edited', 'report.approved', 'report.rejected')
             OR length(btrim(coalesce(reason, ''))) > 0)
    );

    CREATE INDEX audit_log_entity_idx
      ON audit_log (tenant_id, entity_type, entity_id, created_at DESC);
    CREATE INDEX audit_log_tenant_time_idx
      ON audit_log (tenant_id, created_at DESC, id DESC);

    CREATE TRIGGER audit_log_append_only
      BEFORE UPDATE OR DELETE ON audit_log
      FOR EACH ROW EXECUTE FUNCTION audit_log_reject_change();

    CREATE TRIGGER audit_log_no_truncate
      BEFORE TRUNCATE ON audit_log
      FOR EACH STATEMENT EXECUTE FUNCTION audit_log_reject_change();
  `);
}

export async function down(knex) {
  await knex.raw('DROP TABLE audit_log');
}
