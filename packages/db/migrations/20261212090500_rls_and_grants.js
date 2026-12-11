// Tenant isolation and the app role's grants (docs/DATA_MODEL.md §2, §3).
// FORCE makes the policies apply to the owner too, so migrations and seeds also need tenant context.

const TENANT_TABLES = [
  'users',
  'templates',
  'template_versions',
  'imports',
  'import_files',
  'reports',
  'import_row_results',
  'audit_log',
];

export async function up(knex) {
  for (const table of TENANT_TABLES) {
    await knex.raw(`
      ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;
      ALTER TABLE ${table} FORCE ROW LEVEL SECURITY;
      CREATE POLICY tenant_isolation ON ${table}
        USING      (tenant_id = app_current_tenant())
        WITH CHECK (tenant_id = app_current_tenant());
    `);
  }

  await knex.raw(`
    GRANT SELECT                         ON tenants            TO inspecthub_app;
    GRANT SELECT, INSERT, UPDATE         ON users              TO inspecthub_app;
    GRANT SELECT, INSERT, UPDATE         ON templates          TO inspecthub_app;
    GRANT SELECT, INSERT                 ON template_versions  TO inspecthub_app;
    GRANT SELECT, INSERT, UPDATE         ON reports            TO inspecthub_app;
    GRANT SELECT, INSERT, UPDATE         ON imports            TO inspecthub_app;
    GRANT SELECT, INSERT                 ON import_files       TO inspecthub_app;
    GRANT SELECT, INSERT                 ON import_row_results TO inspecthub_app;
    GRANT SELECT, INSERT                 ON audit_log          TO inspecthub_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON "session"          TO inspecthub_app;
  `);
}

export async function down(knex) {
  await knex.raw(`
    REVOKE ALL ON tenants, users, templates, template_versions, reports, imports, import_files,
      import_row_results, audit_log, "session" FROM inspecthub_app;
  `);
  for (const table of TENANT_TABLES) {
    await knex.raw(`
      DROP POLICY tenant_isolation ON ${table};
      ALTER TABLE ${table} NO FORCE ROW LEVEL SECURITY;
      ALTER TABLE ${table} DISABLE ROW LEVEL SECURITY;
    `);
  }
}
