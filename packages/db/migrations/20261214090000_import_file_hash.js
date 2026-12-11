// "The same file" (A-17, EC-BLK-9): an identical file for the same template returns the earlier
// import instead of starting another, even when both uploads arrive at once. The file's SHA-256 is
// copied onto imports, and a unique index allows one import per tenant, template and file unless
// that import failed, so a failed import's file can be uploaded again (EC-BLK-13).

export async function up(knex) {
  await knex.raw(`
    ALTER TABLE imports ADD COLUMN file_sha256 bytea CHECK (length(file_sha256) = 32);
    UPDATE imports i SET file_sha256 = f.sha256 FROM import_files f WHERE f.import_id = i.id;
    ALTER TABLE imports ALTER COLUMN file_sha256 SET NOT NULL;
    CREATE UNIQUE INDEX imports_file_once_idx
      ON imports (tenant_id, template_id, file_sha256) WHERE status <> 'failed';
  `);
}

export async function down(knex) {
  await knex.raw(`
    DROP INDEX imports_file_once_idx;
    ALTER TABLE imports DROP COLUMN file_sha256;
  `);
}
