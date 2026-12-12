# InspectHub — Design

A multi-tenant service for inspection reports: inspectors fill in reports from versioned templates, one at a time or by CSV upload; reviewers claim, approve or reject them; every change is audited. This document summarises the design and what was built. The full reasoning is in [`docs/`](docs/): [ARCHITECTURE.md](docs/ARCHITECTURE.md), [DATA_MODEL.md](docs/DATA_MODEL.md), [RULES.md](docs/RULES.md), [API.md](docs/API.md), and [REQUIREMENTS.md](docs/REQUIREMENTS.md), where IDs like `A-11` (assumptions), `EC-REV-1` (edge cases) and `DQ-3` (design questions) are defined.

**In one sentence:** a modular monolith in JavaScript. One codebase and one Docker image run as an Express API and a pg-boss worker, sharing one PostgreSQL database and one package of pure business rules that the browser also uses.

## 1. Architecture

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA (Vite)<br/>TanStack Query: polling, refetch on focus"]
  end
  subgraph Domain["packages/domain: pure rules, no I/O"]
    RULES["Template validator (Zod)<br/>CSV value conversion<br/>Status machine · permissions<br/>Audit diff"]
  end
  subgraph Image["One Docker image"]
    API["API (Express 5)<br/>sessions, CSRF header, errors → status codes<br/>serves the built SPA"]
    WORKER["Worker (pg-boss)<br/>import.process · import.sweep"]
    CORE["packages/core: services<br/>one tenant transaction per use case:<br/>change + audit entry together"]
  end
  DB[("PostgreSQL 17<br/>row-level security on every tenant table<br/>reports.answers JSONB · audit_log append-only<br/>pgboss schema")]

  SPA -- "JSON, same-origin session cookie" --> API
  SPA -. "same validator, instant feedback" .-> RULES
  API --> CORE
  WORKER --> CORE
  CORE -. uses .-> RULES
  CORE -- "Knex, withTenant: SET LOCAL app.tenant_id" --> DB
  API -- "enqueue import (same database)" --> DB
  WORKER -- "claim job, commit 500-row chunks" --> DB
```

Imports flow `web → domain` and `api | worker → core → domain`; an ESLint rule fails the build if `domain` imports Express, Knex, `pg`, pg-boss or React, or if `core` imports HTTP code. Docker Compose runs `db`, a one-shot `migrate` (migrations, pg-boss schema, seed, as the owner role), `api` and `worker` (as the app role), plus `db-test` for the test suite.

## 2. Technology choices

| Choice | Simple alternative | Why this one |
|---|---|---|
| **Modular monolith**, API + worker processes | Microservices | The hard guarantees (a change and its audit entry together, conditional status updates, import rows with their audit) need one local transaction. ~0.1 new reports/s and 100 active users don't need independent services; the one part that scales separately, the worker, is already its own process. |
| **JavaScript (ES modules), Node 24** | TypeScript | One language lets one validator run in the browser, API and worker. Zod gives runtime checks, which matter more here than compile-time types; TypeScript is a file-by-file migration later. |
| **PostgreSQL 17** | MongoDB | JSONB for per-template forms, *plus* composite foreign keys, multi-table transactions, `UPDATE … RETURNING`, triggers and row-level security. It also hosts the job queue: one stateful service. |
| **Knex** | Sequelize, Prisma | The important queries are SQL-shaped (conditional updates, `@>`, keyset, `ON CONFLICT`); Knex writes them with bindings and keeps transactions explicit (`ctx.trx`). Includes migrations. |
| **Express 5** | Express 4, Fastify | Familiar; v5 sends `async` errors to the error middleware. Speed isn't the constraint. |
| **express-session + connect-pg-simple, argon2** | JWT | Removing a user or changing a role must apply on the next request (A-22): delete session rows and reload the user every request. Same-origin cookies need no CORS. |
| **pg-boss** | BullMQ/Redis | The job lives in the same database, so "import committed but never enqueued" is covered by a sweep instead of lost; no extra infrastructure. |
| **Zod** in `packages/domain` | JSON Schema/Ajv, hand-written checks | Builds a validator from a template version; error messages map onto form fields. |
| **React + Vite + TanStack Query**, plain CSS | Redux, WebSockets | Loading, stale, polling and invalidation come built in; polling is enough at this load (DQ-6). |
| **Vitest + Supertest against real Postgres**, ESLint, Prettier, GitHub Actions | Mocks | The core rules are transactions and constraints, so tests run against the database. CI runs lint, format check and the full suite. |

## 3. Data model (DQ-1)

Tables: `tenants`, `users`, `session`, `templates`, `template_versions` (immutable `definition` JSONB), `reports`, `imports`, `import_files` (`bytea`), `import_row_results`, `audit_log`. Every tenant table has `tenant_id NOT NULL`, forced RLS, and composite foreign keys on `(tenant_id, id)`, so a reference to another tenant's row is impossible (DATA_MODEL.md §5).

**Reports** have real columns for everything that's filtered, sorted or enforced (`status`, `inspector_id`, `assignee_id`, `template_version_id`, `reference`, `version`, `created_at`, `submitted_at`, `decided_at`) and one **`answers` JSONB** column keyed by field key, with values normalised by the shared validator (numbers as numbers, yes/no as booleans, dates as `YYYY-MM-DD`). CHECK constraints encode the status machine's invariants (e.g. only `in_review`/`approved`/`rejected` have an assignee). A report stays on the template version it was created with (A-5).

**Storing ~80 field values per report at 1M reports (~80M values):**

| | JSONB column (chosen) | Row per field (EAV) | Column per field |
|---|---|---|---|
| Rows | 1M, ~3 KB each; ~3–4 GB with TOAST (estimate) | ~80M rows, plus their indexes: several times larger | 1M, mostly empty columns |
| Save | 1 row write | ~80 row writes (upsert/delete per field) | 1 row write |
| 10k-row import | 10k inserts | ~800k inserts | 10k inserts |
| New template / version | Nothing | Nothing | `ALTER TABLE` per version; templates differ per tenant, so the union of fields across 50 tenants runs into Postgres's 1,600-column limit |
| Filter on one field | GIN `@>` (one index for all fields) | Self-join per filtered field | B-tree per column, but DDL for each |
| Database enforces field types | No: the shared validator does, on every write path | Partly (typed value columns) | Yes |

JSONB wins on writes, size and flexibility; the cost is that per-field rules aren't database constraints, which is why every write path (form, API, worker) runs the same validator.

## 4. Main queries and indexes (DQ-2)

| Query | SQL shape | Index (DATA_MODEL.md §6) |
|---|---|---|
| Review queue, reviewer (newest submitted) | `WHERE tenant_id AND status <> 'draft' [AND status/template/inspector/assignee/date] AND (submitted_at, id) < cursor ORDER BY submitted_at DESC, id DESC LIMIT 51` | R3 `(tenant_id, submitted_at DESC, id DESC) WHERE status <> 'draft'`; R4–R7 the same with `status`, `assignee_id`, `inspector_id` or `template_id` second |
| Queue, admin (all reports, newest created) | Same shape on `created_at` | R10 `(tenant_id, created_at DESC, id DESC)` |
| Field-value filter | `… AND template_version_id IN (…) AND answers @> $json` | R9 `GIN (answers jsonb_path_ops)` is there for it; at scale the planner chose the ordered queue index R3 instead (below) |
| Inspector's own reports | `WHERE tenant_id AND inspector_id ORDER BY created_at DESC, id DESC` | R8 |
| Save answers | `UPDATE … SET answers, version = version + 1 WHERE id AND version = $v AND status IN ('draft','submitted')` | PK |
| Claim / decide | `UPDATE … WHERE id AND status = 'submitted' AND assignee_id IS NULL` (claim); `… status = 'in_review' AND assignee_id = $me` (decide) | PK |
| Import chunk | `INSERT … ON CONFLICT (tenant_id, template_id, reference) DO NOTHING` | R2 unique |
| Report history | `audit_log WHERE tenant_id AND entity_type AND entity_id AND created_at >= report.created_at` | `(tenant_id, entity_type, entity_id, created_at DESC)` |
| Tenant audit log | `WHERE tenant_id AND created_at` in a window of at most 366 days `AND (created_at, seq) < cursor` | `(tenant_id, created_at DESC, seq DESC)` |

**Why the review list stays fast at 1M reports (200k in the largest tenant), by design:** every B-tree index the list queries use starts with `tenant_id` and ends with the sort key and `id`, so a page is an index range scan that stops after 51 rows, with no Sort node. The cursor is a row comparison, so page 500 costs the same as page 1. There is no `OFFSET` and no `COUNT(*)`; the 51st row only says whether a next page exists. Sort keys are `timestamptz(3)` so a cursor round-trips exactly through a JavaScript `Date`. Every query repeats `status <> 'draft'` literally so the planner can use the partial indexes.

**Measured** ([docs/perf/explain.md](docs/perf/explain.md)): one tenant with 200,000 reports and ~810,000 audit entries (`packages/db/scripts/generate-scale-data.sql`), after `VACUUM (ANALYZE)`. Each query is the service's own SQL, run as the app role with RLS on; server execution time, warm cache, PostgreSQL 17 in Docker on a laptop:

| Query | Execution | Index |
|---|---|---|
| Reviewer queue, page 1 / page 2 / page 500 | 0.10 / 0.13 / 0.11 ms | R3 `reports_queue_all_idx`, no Sort node |
| Assignee filter | 0.10 ms | R5 `reports_assignee_idx` |
| Admin queue, page 1 | 0.10 ms | R10 `reports_created_idx` |
| `roof_condition = poor` (15% of reports) | 0.30 ms | R3, checking `answers` row by row; stops after ~280 rows |
| A field value no report has | **~190 ms** (up to ~280 ms) | R3, all ~180,000 non-draft rows filtered; R9 not used |
| Report history | 0.03 ms | `audit_log_entity_idx` |
| Tenant audit log, last 30 days | 0.08 ms | `audit_log_tenant_time_idx` |

Paging, the assignee and admin views, history and the audit log are index range scans that stop after one page, so page 500 costs the same as page 1, far under the 500 ms target (NFR-PERF-8).

**Finding: the field filter doesn't use its index (R9).**
- *Measured:* `roof_condition = poor` (about 27,000 of the ~180,000 non-draft reports) takes 0.30 ms. A value no report has takes **~190 ms** warm (191–283 ms across runs) and reads all 179,920 non-draft rows. Neither plan touches R9.
- *Why the planner skips R9:* Postgres keeps no statistics for values inside a JSONB document, so it estimates `answers @> …` with a fixed selectivity: it expected 1,800 matching rows (1%) whatever the value. With `ORDER BY submitted_at DESC LIMIT 51`, walking R3 in order and stopping at the 51st match then looks far cheaper than a bitmap scan of R9 followed by sorting every match. For a common value that's the right plan, which stops after ~280 rows.
- *Worst case:* a rare or absent value, where the walk never fills a page and reads the whole tenant. Its cost grows linearly with the tenant and rises with a cold cache. At 200k reports it's under the 500 ms target, but it's the only query over 100 ms.
- *Decision:* no fix in the MVP. The next step is the typed side table of filterable values (§6, ARCHITECTURE.md §3.5): ordinary B-tree indexes with real per-value statistics, so the planner picks the right plan for rare and common values alike, and range filters become possible.

Caveats of the measurement: the generated answers are identical apart from two fields, so R9 (11 MB here) is far smaller than real, varied answers would make it; and only one tenant was loaded, so indexes hold one tenant's rows, though every B-tree index the list queries scan starts at `tenant_id`. Not every index does: the GIN index R9 covers `answers` alone, and the primary keys are on `id` (the plans use `users_pkey` to join names).

## 5. The design questions

**DQ-3 · Field-value filters.** The queue takes `templateId`, `field` and `value`. The field must exist in some version of that template (else `422`); the value is converted to the field's JSON type per version by the CSV rules (`"yes"` → `true`, `"Poor"` → `"poor"`, `"12"` → `12`), and versions without the field match nothing (EC-TPL-5). The SQL is `template_version_id IN (…) AND answers @> $1::jsonb`, with `$1 = JSON.stringify({ [field]: value })` bound as a parameter; the key never enters the SQL text. One GIN `jsonb_path_ops` index serves every field of every template with no per-field DDL. Equality only (A-11); ranges are out of the MVP. Measured at 200k reports: 0.3 ms for a common value, ~190 ms for an absent one, because the planner skips R9 (§4). *Simple approach rejected:* scanning `answers->>'key' = $v` across the tenant (a full scan per filter), or an expression index per field (DDL per tenant template).

**DQ-4 · Concurrent edits.** Every write to a report increments `version`, and every write is a conditional `UPDATE … WHERE version = $v AND status = …`; 0 rows is a typed `409`. Two saves of the same version: the second gets `409 VERSION_CONFLICT` and writes no audit entry. A reviewer claiming while the inspector edits a `submitted` report: the claim moves it to `in_review` and bumps `version`, so the inspector's save gets `409 REPORT_LOCKED` or `VERSION_CONFLICT`. Two reviewers claiming at once: under `READ COMMITTED`, the second `UPDATE` waits on the row lock, re-checks `assignee_id IS NULL` against the committed row and updates nothing → `409 ALREADY_ASSIGNED` (tested with `Promise.all` on separate connections, EC-REV-1/2). The UI keeps unsaved values and shows a conflict dialog with Reload. *Rejected:* last-write-wins (silent loss), pessimistic locks held while typing.

**DQ-5 · Sync vs async.** *In the request:* everything a user waits on, plus the cheap checks of an upload: size (20 MiB), encoding, header, row count (≤ 10,000), then one transaction that stores the file, creates the import with the template version pinned and writes `import.created`; then `202`. *In the background:* row processing, in 500-row chunks, each chunk one transaction (lock the import row, insert reports `ON CONFLICT DO NOTHING`, their audit entries, one result per row, progress recomputed from the results). **Halfway failure:** the chunk in flight rolls back; the retry (3, with backoff; heartbeat 30 s, expiry 10 min) skips rows that already have results. When retries run out, a dead-letter job marks the import `failed` with its error. **Runs twice:** the import row lock makes runs take turns, the unique reference makes repeated inserts no-ops, results use `ON CONFLICT DO NOTHING` and progress is recomputed, not incremented, so counts stay exact (tested by throwing after chunk 3, and by two concurrent runs). **Lost enqueue:** a sweep every minute re-queues imports still `queued` after 2 minutes. **Same file again:** a unique index on `(tenant_id, template_id, file_sha256) WHERE status <> 'failed'` returns the earlier import.

**DQ-6 · UI and fresh data.** TanStack Query: data is fresh for 10 s, everything refetches on window focus, the review queue polls every 15 s, an import page polls every 1.5 s while `queued` or `running` and stops when it finishes. Progress is read from the database, so a reload picks it up (EC-UI-6). A mutation writes the returned report into the cache and invalidates the affected lists and history; a `409` refetches the report and the queue. Refetches never overwrite unsaved form edits: a banner offers Reload instead. Each list shows "Updated … ago", "Refreshing…", or "Showing saved data, refresh failed". *Rejected for now:* SSE/WebSockets (OPT-2), which would need `LISTEN/NOTIFY` plumbing that 100 users don't justify.

**DQ-7 · Validation.** Rules live once, in `packages/domain`: a fixed Zod schema validates template definitions; `validateAnswers(definition, answers, mode)` builds a Zod validator from a template version (`draft` checks filled fields, `submit` adds required ones); `coerceRow`/`coerceValue` convert CSV text by fixed rules. The form imports the same function the API and the worker run, so they can't disagree; the server always re-validates, and a `422` lists errors by field, shown under the matching inputs.

**DQ-8 · Security.** *Roles:* one permission table (role × action × status) in `domain`; services check it on every use case, and the API computes each report's `allowedActions` with the same function, so the UI only hides what the server would refuse. The user and role are reloaded from the database on every request. *Tenants:* every service opens `withTenant`, which sets `app.tenant_id` with `SET LOCAL`; forced RLS on every tenant table compares against it, so a query that forgets its `tenant_id` condition still sees only one tenant, and a missing tenant fails closed (no rows). The API and worker connect as `inspecthub_app` (`NOBYPASSRLS`, owns nothing); migrations run as a separate owner role. Composite foreign keys block cross-tenant references; another tenant's IDs are `404`/empty lists. Tests assert RLS is forced on every tenant table and run as the app role. Also: argon2, a generic sign-in error with a dummy hash, a CSRF header on every change, `SameSite=Lax` httpOnly cookies, helmet, bound parameters only.

**DQ-9 · Structure.** npm workspaces: `apps/api` (routes, middleware, HTTP schemas, presenters), `apps/worker` (job handlers, schedules), `apps/web` (React), `packages/domain` (pure rules), `packages/core` (services, repositories, `withTenant`, `recordAudit`), `packages/db` (migrations, seed). Business rules live only in `domain`; services orchestrate one transaction each, passing `ctx = { trx, tenantId, actor, requestId }` explicitly; repositories only query; routes only translate HTTP. ESLint enforces the import directions.

**DQ-10 · Audit.** Services call `recordAudit(ctx, …)` inside the same transaction as the change, so a change can't commit without its entry, and a failed request or a no-op save writes none. The worker writes `report.created` and `report.submitted` for exactly the reports a chunk inserted, in that chunk's transaction, with the `import_id`. Entries hold old/new values per changed field and the reason; a CHECK requires a non-blank reason for edits after submission, approvals and rejections. Append-only: the app role has only `SELECT, INSERT`, and triggers reject `UPDATE`, `DELETE` and `TRUNCATE` for every role but the superuser. *Fast as it grows:* only two indexes (cheap inserts), a report's history is a range scan on `(tenant_id, entity_type, entity_id, created_at)`, and the tenant log requires a bounded time window (default 30 days, max 366) paged by keyset on `(created_at, seq)`; `seq` orders entries written in one transaction.

## 6. Where the design wouldn't hold at the target scale

- **R9 (GIN on all answers) is the main trade-off.** At ~1M reports × ~80 filled fields it holds ~80M entries, though only a few fields are ever filtered on. Every save rewrites a report's entries, slowing saves and growing the GIN pending list between vacuums. It was kept because it needs no per-field setup. Next: a typed side table `(tenant_id, template_id, field_key, value_num, value_date, value_text, report_id)` with B-trees, filled in the same transaction as the report and only for fields a template marks `filterable`. It also fixes the planner problem below and allows range filters, and R9 can then be dropped.
- **The planner can't estimate `@>` (measured, §4).** A field value no report has takes ~190 ms at 200k reports, because the planner walks the ordered queue index instead of using R9, and that grows linearly with the tenant. The planned fix is the typed side table above, whose B-tree statistics give the planner real estimates. Rewriting the query to run R9 first was rejected: it would sort every match for a common value, trading one slow case for another.
- **Filter combinations without a matching index** (e.g. inspector + date range + status) use one index and filter the rest: fine when one condition is selective, slow when none is.
- **No partitioning.** `audit_log` is one table: ~50k events/day is ~55M rows in 3 years. The indexed queries stay fast, but retention doesn't: removing old rows means deleting millions (which the triggers forbid anyway). Monthly range partitions, created ahead by an owner-owned function and detached for archiving, are designed (DATA_MODEL.md §5.7) but not built. `reports` isn't partitioned either; at ~3–4 GB plus indexes it fits one managed instance.
- **Uploaded files in `bytea`:** fine at ~5 imports a day per tenant; they belong in object storage in production.
- **Polling:** ~10 indexed requests/s at 100 active users is fine; thousands of users would want SSE.

## 7. Assumptions

The full list, with risks, is REQUIREMENTS.md A-1 to A-28; all are still to be confirmed. The ones that shape the design most:
- **Workflow:** only the owning inspector edits answers, freely in `draft` and with a reason in `submitted`; `in_review`, `approved` and `rejected` are locked (A-1). A rejected report goes back to `draft` by the owner or an admin, clearing the assignee (A-2, A-3). Approved is final; nothing is deleted (A-4, A-6). Only an admin reassigns; only the assigned reviewer decides (A-8, A-9).
- **Queue:** reviewers never see drafts (A-10). The field filter is equality within one template across its versions (A-11). One fixed sort per role (reviewers by `submitted_at`, admins by `created_at`) and cursor paging with no total count (A-13, A-14).
- **Imports:** valid rows become `submitted` reports owned by the uploader; invalid rows create nothing; imports never update (A-15, A-16, A-19). Each row needs a `reference`, unique per tenant and template; an identical file returns the earlier import (A-17). Headers are field keys; one template per file, pinned at upload (A-18).
- **Users:** emails are unique per tenant; sign-in uses organisation code, email and password (A-20). Removing a user deactivates them and revokes sessions; role changes apply on the next request (A-21, A-22). Admins set temporary passwords and can't demote or remove themselves (A-23, A-24).
- **Audit:** only changes are audited, not reads or logins; nothing is deleted after 3 years (A-26, A-27). Concurrent saves are rejected, never merged (A-28).

## 8. What I'd do next

1. **The typed side table for filterable fields:** it fixes the measured rare-value case of the field filter (§4) and adds range filters. Then repeat the measurements with varied answers, several tenants loaded and a cold cache.
2. **Shrink R9:** `filterable` fields in templates, a `filter_values` column with the GIN index on it, and the typed side table for range filters.
3. **Partition `audit_log` by month,** with an archive path for months past retention.
4. **Security hardening:** sign-in rate limiting and login auditing, forced password change and reset by email, optional OIDC.
5. **Product:** live queue updates via SSE fed by `LISTEN/NOTIFY` (OPT-2), choosing the sort order, a template API and builder, reopening an approved report.
6. **Operations:** files in object storage, metrics and alerts (queue p95, job failures), browser tests for the main flows, and TypeScript.
