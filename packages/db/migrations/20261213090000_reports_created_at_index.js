// R10 (docs/DATA_MODEL.md §6): the admin's view of the review queue lists every report, drafts
// included, newest created first (docs/API.md §7). R8 needs an inspector, so it can't serve the
// unfiltered view; this index makes its keyset pages a range scan with no sort.

export async function up(knex) {
  await knex.raw(
    'CREATE INDEX reports_created_idx ON reports (tenant_id, created_at DESC, id DESC)',
  );
}

export async function down(knex) {
  await knex.raw('DROP INDEX reports_created_idx');
}
