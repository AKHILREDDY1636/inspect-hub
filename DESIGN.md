# InspectHub — Design

A multi-tenant service for inspection reports: inspectors fill in reports from versioned templates, one at a time or by CSV upload; reviewers claim, approve or reject them; every change is audited. This is the summary. The detail is in [`docs/`](docs/): [ARCHITECTURE.md](docs/ARCHITECTURE.md), [DATA_MODEL.md](docs/DATA_MODEL.md), [RULES.md](docs/RULES.md), [API.md](docs/API.md), [STRUCTURE.md](docs/STRUCTURE.md) and [REQUIREMENTS.md](docs/REQUIREMENTS.md), which defines IDs like `A-11` (assumptions), `EC-REV-1` (edge cases) and `DQ-3` (design questions).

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

Docker Compose runs `db`, a one-shot `migrate` (migrations, pg-boss schema and seed, as the owner role), then `api` and `worker` (as the app role), plus `db-test` for the tests.

## 2. Technology choices

Each choice against its simpler alternative; the full comparison is ARCHITECTURE.md §3.

| Choice | Instead of | Why |
|---|---|---|
| **Modular monolith**, API + worker | Microservices | The hard guarantees (a change with its audit entry, conditional status updates, import rows with their audit) need one local transaction. ~0.1 new reports/s and 100 active users don't need separate services; the worker, the part that scales separately, is already its own process. |
| **JavaScript, Node 24** | TypeScript | One language lets one validator run in the browser, API and worker; Zod gives the runtime checks. TypeScript is a file-by-file migration later. |
| **PostgreSQL 17** | MongoDB | JSONB for per-template forms, plus composite foreign keys, transactions, `UPDATE … RETURNING`, triggers and row-level security; it also hosts the job queue. |
| **Knex** | Sequelize, Prisma | The key queries are SQL-shaped (conditional updates, `@>`, keyset, `ON CONFLICT`); Knex keeps them visible, bound and in explicit transactions. |
| **Express 5** | Fastify | Familiar; v5 passes `async` errors to the error middleware. Speed isn't the constraint. |
| **Sessions in Postgres, argon2** | JWT | Removing a user or changing a role applies on the next request (A-22). |
| **pg-boss** | BullMQ/Redis | Jobs live in the same database, so a lost enqueue is caught by a sweep; nothing new to run. |
| **Zod** in `packages/domain` | Ajv, hand-written checks | Builds a validator from a template version; messages map onto form fields. |
| **React, Vite, TanStack Query** | WebSockets | Loading, stale and polling states built in; polling suffices at this load. |
| **Vitest + Supertest on real Postgres** | Mocks | The core rules are transactions and constraints. CI runs lint, the format check and all tests. |

## 3. Data model

Tables: `tenants`, `users`, `session`, `templates`, `template_versions` (immutable `definition` JSONB), `reports`, `imports`, `import_files`, `import_row_results`, `audit_log` (DATA_MODEL.md §5). Every tenant table has `tenant_id NOT NULL`, forced RLS and composite foreign keys on `(tenant_id, id)`, so nothing can reference another tenant's row.

**Reports** have real columns for whatever is filtered, sorted or enforced (`status`, `inspector_id`, `assignee_id`, `template_version_id`, `reference`, `version` and the timestamps) and one **`answers` JSONB** column keyed by field key, normalised by the shared validator. CHECK constraints encode the status machine's invariants. A report stays on its template version (A-5). Templates are created and versioned only by the seed script, through the same services an API would use (admin check, validation, audit); there's no template endpoint or builder in this version (README.md, Templates).

**Storing ~80 values per report at 1M reports (~80M values):**

| | JSONB column (chosen) | Row per field | Column per field |
|---|---|---|---|
| Size | 1M rows, ~3–4 GB (estimate) | ~80M rows plus indexes | 1M rows, mostly empty columns |
| Save / 10k-row import | 1 write / 10k inserts | ~80 writes / ~800k inserts | 1 write / 10k inserts |
| New template version | Nothing | Nothing | `ALTER TABLE`; across 50 tenants, Postgres's 1,600-column limit |
| Filter on a field | One GIN index for all fields | A self-join per field | A B-tree per column, DDL for each |
| Database enforces field types | No: the shared validator does | Partly | Yes |

JSONB wins on writes, size and flexibility; the cost is that per-field rules aren't database constraints, so every write path runs the same validator.

## 4. Main queries and indexes

The SQL is in DATA_MODEL.md §8, the indexes in §6.

| Query | Shape | Index |
|---|---|---|
| Reviewer queue | `WHERE tenant_id AND status <> 'draft' [filters] AND (submitted_at, id) < cursor ORDER BY submitted_at DESC, id DESC LIMIT 51` | R3 `(tenant_id, submitted_at DESC, id DESC)` partial; R4–R7 add `status`, `assignee_id`, `inspector_id` or `template_id` |
| Admin queue | Same on `created_at` | R10 `(tenant_id, created_at DESC, id DESC)` |
| Field filter | `… AND template_version_id IN (…) AND answers @> $json` | R9 `GIN (answers jsonb_path_ops)`, but see the finding below |
| Save / claim / decide | `UPDATE … WHERE id AND version = $v AND status …` (save); `… AND status = 'submitted' AND assignee_id IS NULL` (claim) | Primary key |
| Import chunk | `INSERT … ON CONFLICT (tenant_id, template_id, reference) DO NOTHING` | R2 unique |
| History / audit log | By entity; by a time window of at most 366 days with a `(created_at, seq)` cursor | `audit_log_entity_idx`, `audit_log_tenant_time_idx` |

Every B-tree index the list queries use starts with `tenant_id` and ends with the sort key and `id`, so a page is a range scan that stops after 51 rows, with no Sort node, no `OFFSET` and no `COUNT(*)`. The GIN index R9 and the primary keys (on `id`) don't start with `tenant_id`.

**Measured** ([docs/perf/explain.md](docs/perf/explain.md)) on one tenant with 200,000 reports and ~810,000 audit entries, using the services' own SQL as the app role with RLS on (warm cache, PostgreSQL 17 in Docker on a laptop):

| Query | Time | Index |
|---|---|---|
| Reviewer queue, page 1 / 2 / 500 | 0.10 / 0.13 / 0.11 ms | R3, no Sort node |
| Assignee filter / admin queue | 0.10 / 0.10 ms | R5 / R10 |
| Report history / audit log, last 30 days | 0.03 / 0.08 ms | audit indexes |
| `roof_condition = poor` (15% of reports) | 0.30 ms | R3, checking `answers` row by row |
| A field value no report has | **~190 ms** (191–283 ms across runs) | R3, all 179,920 non-draft rows; R9 not used |

**Finding: the field filter doesn't use R9.** Postgres keeps no statistics for values inside JSONB, so it estimates `answers @> …` at a fixed 1% (1,800 rows here, whatever the value). Under `ORDER BY submitted_at DESC LIMIT 51`, walking R3 and stopping at the 51st match then looks cheaper than scanning R9 and sorting every match. That's right for a common value (it stops after ~280 rows), but a rare or absent value never fills the page and reads the whole tenant. The worst case is under the 500 ms target (NFR-PERF-8) at 200k reports, but it grows with the tenant and with a cold cache, and it's the only query over 100 ms. No fix in the MVP; the next step is the typed side table (§6).

Caveats: the generated answers differ in only two fields, so R9 (11 MB) understates its real size; and only one tenant was loaded.

## 5. The design questions

**DQ-1 · Data model.** Templates are immutable versioned JSON; each report keeps its answers in one JSONB column beside relational columns for what's filtered and enforced. Rejected: a column or a row per field (§3).

**DQ-2 · Queries and indexes.** Tenant-first B-trees in each list's sort order, keyset cursors, no counts; measured at 0.1 ms per page on 200k reports (§4).

**DQ-3 · Field-value filters.** The filter needs a template; the value is converted to the field's type in each version by the CSV rules, and versions without the field match nothing (EC-TPL-5). The SQL binds `JSON.stringify({ [field]: value })` to `answers @> $1`, so the key never enters the SQL text. One GIN index covers every field of every template with no per-field DDL. Equality only (A-11). Measured: fast for common values, ~190 ms for absent ones (§4).

**DQ-4 · Concurrent edits.** Every write increments `version` and is a conditional `UPDATE`; 0 rows is a typed `409`. A second save of the same version gets `VERSION_CONFLICT` and writes no audit entry. A claim during an edit moves the report to `in_review`, so the save gets `REPORT_LOCKED`. Of two reviewers claiming at once, the second re-checks `assignee_id IS NULL` after the first commits and gets `ALREADY_ASSIGNED` (tested on separate connections). An admin's assign also sends who they saw assigned, and is refused if that changed, so it can't silently become a reassignment even when the requests don't overlap. The UI keeps unsaved values and offers Reload. Rejected: last-write-wins, locks held while typing.

**DQ-5 · Sync vs async.** In the request: the upload's checks (20 MiB, encoding, header, ≤ 10,000 rows), then one transaction storing the file and the import, then `202`. In the background: 500-row chunks, each one transaction that locks the import, inserts reports `ON CONFLICT DO NOTHING` with their audit entries and per-row results, and recomputes progress. A crash rolls back the chunk in flight; retries (3, with backoff and a 30 s heartbeat) skip rows that have results, and a dead-letter job marks a final failure. A double run takes turns on the lock and can't duplicate or double-count. A sweep re-queues imports lost before enqueueing; an identical file returns the earlier import. Detail: DATA_MODEL.md §8.4.

**DQ-6 · UI and fresh data.** TanStack Query: fresh for 10 s, refetch on focus, the queue polls every 15 s, a running import every 1.5 s, read from the database so a reload resumes (EC-UI-6). A mutation updates the cache and invalidates related lists; a `409` refetches. Refetches never overwrite unsaved edits; a banner offers Reload. Lists show "Updated … ago" or "Refreshing…". SSE (OPT-2) isn't justified at 100 users.

**DQ-7 · Validation.** Rules live once in `packages/domain`: a schema for template definitions, `validateAnswers(definition, answers, mode)` (draft or submit) and the CSV conversion. The form, the API and the worker call the same functions; the server always re-validates, and a `422` lists errors by field.

**DQ-8 · Security.** Roles: one permission table in `domain`, checked by every service; the API derives `allowedActions` from it, so the UI only hides what the server refuses. The user is reloaded every request. Tenants: each service opens `withTenant` (`SET LOCAL app.tenant_id`); forced RLS filters every tenant table, so a forgotten condition still sees one tenant and a missing tenant sees nothing. The app role can't bypass RLS and owns nothing; composite foreign keys block cross-tenant references. Also argon2, a uniform sign-in error, a CSRF header, `SameSite=Lax` cookies, helmet and bound parameters. Detail: DATA_MODEL.md §2–§4.

**DQ-9 · Structure.** npm workspaces: `apps/api`, `apps/worker`, `apps/web`, `packages/domain` (rules), `packages/core` (services, repositories, `withTenant`, `recordAudit`), `packages/db`. Rules live only in `domain`; each service runs one transaction with an explicit `ctx`; ESLint enforces the import directions (STRUCTURE.md).

**DQ-10 · Audit.** Services call `recordAudit` inside the change's transaction, so no change commits without its entry; failed requests and no-op saves write none. Import chunks audit exactly the reports they insert. The app role can only `SELECT` and `INSERT`, and triggers block `UPDATE`, `DELETE` and `TRUNCATE` for everyone but the superuser. Two indexes keep inserts cheap; history and the time-bounded tenant log are range scans (§4).

## 6. Where the design wouldn't hold at the target scale

- **R9 indexes every answer:** ~80M entries at 1M reports, rewritten on every save, though few fields are filtered on. Next: a typed side table `(tenant_id, template_id, field_key, value_num, value_date, value_text, report_id)` with B-trees, only for fields marked filterable (ARCHITECTURE.md §3.5). It fixes the planner problem, allows range filters, and lets R9 go.
- **The planner can't estimate `@>`** (measured, §4): an absent value costs ~190 ms at 200k reports and grows with the tenant. Running R9 first was rejected because it sorts every match for common values.
- **Filter combinations without a matching index** use one index and filter the rest: slow when no condition is selective.
- **No partitioning:** `audit_log` reaches ~55M rows in 3 years. Queries stay indexed, but retention would mean deleting millions of rows. Monthly partitions are designed (DATA_MODEL.md §5.7), not built.
- **Files in `bytea` and polling** are fine at this load; production wants object storage and SSE.

## 7. Assumptions

All of A-1 to A-28 are in REQUIREMENTS.md, to be confirmed. The ones that shape the design:
- **Workflow:** only the owner edits answers, freely in draft, with a reason once submitted; later statuses lock them (A-1). The owner or an admin sends a rejected report back, clearing the assignee (A-2, A-3). Approved is final; nothing is deleted (A-4, A-6). Only admins reassign; only the assigned reviewer decides (A-8, A-9).
- **Queue:** no drafts for reviewers (A-10); equality filter within one template (A-11); one fixed sort per role and cursor paging without totals (A-13, A-14).
- **Imports:** valid rows become submitted reports owned by the uploader; failed rows create nothing; nothing is updated (A-15, A-16, A-19). Rows need a unique `reference`; an identical file returns the earlier import (A-17); one template per file, pinned at upload (A-18).
- **Users and audit:** emails unique per tenant, sign-in by organisation code (A-20); removal deactivates and revokes sessions, role changes apply next request (A-21, A-22); admins can't demote themselves (A-24); only changes are audited (A-26); concurrent saves are rejected, never merged (A-28).

## 8. What I'd do next

1. **The typed side table** for filterable fields (§6), then repeat the measurements with varied answers, several tenants and a cold cache.
2. **Monthly partitions** for `audit_log`, with archiving.
3. **Security:** sign-in rate limiting, login auditing, password reset, optional OIDC.
4. **Product:** live queue updates via SSE (OPT-2), choosing the sort order, a template builder, reopening approved reports.
5. **Operations:** object storage for files, metrics and alerts, browser tests, TypeScript.
