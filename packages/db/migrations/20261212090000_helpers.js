// Functions used by the row-level security policies and the audit log (docs/DATA_MODEL.md §3, §5.7).

export async function up(knex) {
  // The tenant of the current transaction, set by withTenant with SET LOCAL. NULLIF turns the empty
  // string a pooled connection reports after an earlier SET LOCAL into NULL, so missing tenant
  // context matches no rows instead of raising an error: it fails closed.
  await knex.raw(`
    CREATE FUNCTION app_current_tenant() RETURNS uuid
      LANGUAGE sql STABLE PARALLEL SAFE
      AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
  `);

  await knex.raw(`
    CREATE FUNCTION audit_log_reject_change() RETURNS trigger
      LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
    END
    $$;
  `);
}

export async function down(knex) {
  await knex.raw('DROP FUNCTION audit_log_reject_change()');
  await knex.raw('DROP FUNCTION app_current_tenant()');
}
