# AI corrections log

One line per correction, appended as it happens (see CLAUDE.md). Feeds `ai/AI_NOTES.md`.

- 2026-12-12 · Phase 1 → 4 · What I did: planned for the API and worker to run `boss.start()` as `inspecthub_app`, assuming owning the `pgboss` schema was enough for pg-boss to create its tables · Correction: the app role has no `CREATE` on the database, and pg-boss's `CREATE SCHEMA IF NOT EXISTS pgboss` checks that right before checking whether the schema exists (confirmed: `permission denied for database inspecthub`). The migrate service now creates and upgrades the pg-boss schema and its queues as the owner and grants the app role access; the API and worker start pg-boss with `migrate: false` · Why it matters: the stack would have failed on first start, and the long-running role would otherwise need DDL rights, against least privilege (DATA_MODEL.md §2)
