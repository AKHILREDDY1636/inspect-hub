# InspectHub — Architecture

This document describes how InspectHub is built and why. What it must do is in [REQUIREMENTS.md](REQUIREMENTS.md). IDs such as `A-11` or `EC-BLK-9` refer to that file.

**In one sentence:** a modular monolith in JavaScript. One codebase runs as two processes, an Express API and a background worker. Both share one PostgreSQL database, and one package of business rules is used by the browser, the API and the worker.

---

## 1. Overview

```mermaid
flowchart LR
  subgraph Browser
    SPA["React SPA (JavaScript, Vite)<br/>TanStack Query: loading, stale, refetch, polling"]
  end

  subgraph Shared["packages/domain: pure JS, no framework"]
    RULES["Template → Zod validator<br/>CSV value coercion<br/>Status machine<br/>Permission table<br/>Audit diff"]
  end

  subgraph Image["One codebase, one Docker image"]
    API["API process (Express 5)<br/>sessions, routing, error → status mapping,<br/>serves the built SPA"]
    WORKER["Worker process (pg-boss)<br/>import job handler"]
    CORE["packages/core: application services<br/>one transaction per use case<br/>change + audit entry together"]
    DATA["Data access (Knex)<br/>tenantId required on every function"]
  end

  DB[("PostgreSQL<br/>tenants, users, sessions<br/>templates, template_versions<br/>reports (answers JSONB)<br/>imports, import_files, import_row_results<br/>audit_log (append-only)<br/>pgboss.* queue tables")]

  SPA -- "JSON over HTTPS, session cookie" --> API
  SPA -. "imports for instant form feedback" .-> RULES
  API --> CORE
  WORKER --> CORE
  CORE -. uses .-> RULES
  CORE --> DATA
  DATA --> DB
  API -- "enqueue import job" --> DB
  WORKER -- "claim job (SKIP LOCKED), commit in chunks, write progress" --> DB
```

### Bulk import flow

```mermaid
sequenceDiagram
  participant UI as React SPA
  participant API as Express API
  participant DB as PostgreSQL
  participant W as Worker

  UI->>API: POST /imports (CSV, templateId)
  API->>API: check size, row count and header (EC-BLK-1 to EC-BLK-3)
  API->>DB: one transaction: store file, create import (status queued), pin template version
  API->>DB: enqueue job (singletonKey = importId)
  API-->>UI: 202 Accepted with importId
  loop every 1–2 s until finished
    UI->>API: GET /imports/:id
    API-->>UI: status, progress, counts
  end
  W->>DB: claim job
  loop each chunk of about 500 rows
    W->>W: coerce and validate rows with the shared validator
    W->>DB: one transaction: insert valid reports (ON CONFLICT on reference: skip),<br/>their audit entries, row results and progress
  end
  W->>DB: mark import completed (or failed after the retry limit)
  UI->>API: GET /imports/:id/results
```

---

## 2. Components

| Component | Where | What it does | What it never does |
|---|---|---|---|
| **domain** | `packages/domain` | Pure business rules, imported by the browser, the API and the worker:<br/>- builds a Zod validator from a template version, in `draft` or `submit` mode<br/>- coerces CSV strings to typed values<br/>- normalises answers to their stored JSON form<br/>- the status transition table<br/>- the permission table (role × action × status)<br/>- computes old and new values for audit entries | Import Express, Knex or `pg` (enforced by an ESLint rule) |
| **core services** | `packages/core/<module>` | One module each for `users`, `templates`, `reports`, `imports`, `review` and `audit`. Each use case runs as one transaction: load the record, apply the domain rules, write the change and its audit entry, commit. Throws typed errors. | Know about HTTP or the job queue |
| **data access** | `packages/core/<module>/repo.js` | Knex queries. Every function takes `tenantId` as a required argument and throws without it. Converts Postgres constraint errors into typed errors. | Make business decisions |
| **API** | `apps/api` | Express 5:<br/>- session middleware<br/>- request parsing and size limits<br/>- `multer` for uploads<br/>- calling core services<br/>- one error-handling middleware that turns typed errors into 401, 403, 404, 409, 413 or 422<br/>- enqueuing imports<br/>- serving the built SPA | Contain business rules |
| **worker** | `apps/worker` | A pg-boss subscriber. Claims import jobs and processes rows in chunks through the **same** report service the API uses. Records progress and the result of each row. A periodic sweep re-enqueues imports stuck in `queued`. Stops cleanly on `SIGTERM`. | Write to the database outside core services |
| **web** | `apps/web` | React SPA built with Vite:<br/>- TanStack Query for server state: loading, error and stale states, polling, refetching on focus<br/>- forms validated with the shared validator for instant feedback<br/>- a dialog for `409` conflicts<br/>- `422` errors shown next to their fields | Act as the only check; the server always validates again |
| **db** | `packages/db` | Knex migrations, the demo seed (two tenants, a template with 50+ fields and its v2, demo reports, one user per role), and the scale-data script used to produce query plans. | Run in request paths |

### Database tables

| Table | Key columns | Notes |
|---|---|---|
| `tenants` | `id`, `code` | `code` is the organisation code used at sign-in (A-20) |
| `users` | `id`, `tenant_id`, `email`, `password_hash`, `role`, `active` | Unique `(tenant_id, email)`. Removing a user sets `active = false` (A-21). |
| `sessions` | `sid`, `sess`, `expire` | Managed by `connect-pg-simple` |
| `templates` | `id`, `tenant_id`, `name` | |
| `template_versions` | `id`, `tenant_id`, `template_id`, `version`, `definition` (JSONB) | Unique `(template_id, version)`. A version is never changed once written (A-25). |
| `reports` | `id`, `tenant_id`, `template_id`, `template_version_id`, `inspector_id`, `assignee_id`, `status`, `answers` (JSONB), `reference`, `version`, `submitted_at`, `updated_at` | Composite foreign keys on `(tenant_id, …)`. Unique `(tenant_id, template_id, reference)`. `version` is used for optimistic locking. |
| `imports` | `id`, `tenant_id`, `template_version_id`, `uploaded_by`, `status`, `total_rows`, `processed_rows`, `created`, `failed`, `skipped`, `error` | Progress is stored here, never in memory |
| `import_files` | `import_id`, `content` (bytea) | At most about 8 MB per file |
| `import_row_results` | `import_id`, `row_number`, `outcome`, `errors` (JSONB) | Unique `(import_id, row_number)`, so a retried chunk can't record a row twice |
| `audit_log` | `id`, `tenant_id`, `actor_id`, `entity_type`, `entity_id`, `action`, `changes` (JSONB, old and new values), `reason`, `created_at` | A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` |

### Main indexes

| Index | Serves |
|---|---|
| `reports (tenant_id, status, submitted_at DESC, id)` | The review queue and keyset pagination |
| `reports (tenant_id, assignee_id, submitted_at DESC, id)` | The assignee filter, and "assigned to me" |
| `reports (tenant_id, inspector_id, submitted_at DESC, id)` | The inspector filter, and "my reports" |
| `reports USING gin (answers jsonb_path_ops)` | The field-value filter `answers @> '{"key": value}'` |
| `audit_log (tenant_id, entity_type, entity_id, created_at)` | A report's history |
| `audit_log (tenant_id, created_at DESC)` | The tenant-wide audit log |

### Code layout

```
apps/
  api/          Express app, routes, middleware, error handler
  worker/       pg-boss subscriber, import job handler, stuck-import sweep
  web/          React SPA (Vite)
packages/
  domain/       pure rules, shared by all three apps
  core/         services and data access, one folder per module
  db/           migrations, seed, scale-data script
docker-compose.yml   db, api, worker
```

These are npm workspaces, so one `npm install` sets up the whole repo. The API and the worker run from the same Docker image with different start commands.

---

## 3. Technology decisions

Each decision lists the options, the choice, why it was made, and when we'd change it.

### 3.1 Architecture style
- **Options:** a modular monolith; microservices.
- **Choice:** a modular monolith with two processes (API and worker) and one database.
- **Why:** the hardest guarantees in this brief need one local transaction:
  - a change and its audit entry committed together;
  - conditional status updates;
  - optimistic locking;
  - import rows committed together with their audit entries.

  Microservices would turn each of those into a distributed problem (outboxes, sagas, eventual consistency) to gain independent scaling, which the brief's load doesn't need: about 0.1 new reports a second and 100 active users. The one part that does scale separately, the import worker, is already its own process.
- **When I'd change it:** when separate teams need to deploy on their own schedules, or when one module's load differs by orders of magnitude from the rest. The audit log is the likeliest candidate to move out. Because the modules are already split along those lines, that would mean extracting a module rather than rewriting it.

### 3.2 Language
- **Options:** JavaScript; TypeScript.
- **Choice:** JavaScript (ES modules) everywhere.
- **Why:** it's the stack I know, and the build window is about 2 hours. Zod checks data at runtime, which matters more here than compile-time types, and it works the same in plain JavaScript. One language is what lets one validator run in the browser, the API and the worker.
- **When I'd change it:** as soon as more than one person works on the code, or after the MVP. Migrating to TypeScript file by file is low-risk, and the Zod schemas can then provide the types directly.

### 3.3 Database
- **Options:** PostgreSQL; MongoDB.
- **Choice:** PostgreSQL.
- **Why:** JSONB handles forms that differ per template. Postgres adds what Mongo lacks or makes harder: foreign keys (including composite ones per tenant), transactions across tables, conditional `UPDATE … RETURNING`, triggers, partitioning and row-level security. It also hosts the job queue, so there's one stateful service to run.
- **When I'd change it:** probably never for this domain. If full-text search became important, I'd add a search engine *next to* Postgres rather than replace it.

### 3.4 Storing answers
- **Options:** a column per field; a row per answer (EAV, entity–attribute–value); a JSONB column.
- **Choice:** one JSONB `answers` column on `reports`. The fields used for filtering and sorting are real columns: `status`, `inspector_id`, `assignee_id`, `submitted_at`, `template_version_id`, `reference` and `version`.
- **Why:**
  - **A column per field** needs DDL for every template version, hits Postgres's limit of 1,600 columns per table, and leaves most columns empty.
  - **A row per answer** turns 1M reports into 80M rows. A save becomes about 80 writes, a 10k-row import becomes 800k inserts, and each extra field filter adds a self-join.
  - **JSONB** keeps one row per report: one write per save, one read per report, about 3 KB per row.

  What we give up is that the database can't enforce rules per field. The shared validator enforces them on every path that writes answers.
- **When I'd change it:** if reports had to be updated field by field at high concurrency, or if analytics across fields became a core feature. Then I'd add an EAV-style projection *for reads*, while keeping JSONB as the source of truth.

### 3.5 Filtering on values inside answers
- **Options:** a GIN index with `@>` (containment); an expression index for each field; a side table of filterable values.
- **Choice:** a GIN index (`jsonb_path_ops`) on `answers`, queried with `answers @> '{"roof_condition":"poor"}'`, together with the B-tree index on tenant, status and date.
- **Why:** one index covers every field of every template, with no per-field DDL. That suits templates defined per tenant. It answers equality questions, which is what the MVP filter needs (A-11). The validator normalises types before every write, so `@>` matches reliably: numbers as JSON numbers, yes/no as booleans, dates as ISO strings.
- **What it costs:** the index covers every answer, about 80M entries at 1M reports, and each save rewrites a report's entries (DATA_MODEL.md §10). The first step to cut that is a `filter_values` column holding only the fields marked filterable, with the GIN index on it instead.
- **When I'd change it:** when range filters on numbers or dates are needed ("score < 3"), or when an equality filter on a very common value becomes slow. Then I'd add a side table, `(tenant_id, template_id, field_key, value_num, value_date, value_text, report_id)`, with B-tree indexes. It would be filled only for fields marked filterable, in the same transaction as the report.

### 3.6 Tenant isolation
- **Options:** `tenant_id` in every query; Postgres row-level security (RLS); a schema or database per tenant.
- **Choice:** **Postgres RLS**, forced on every table holding tenant data, **plus** `tenant_id` in every query and composite foreign keys on `(tenant_id, id)` (DATA_MODEL.md §2–§3).
  - Every transaction sets the tenant with `SET LOCAL` through one helper, `withTenant`.
  - The application connects as a role that can't bypass RLS and owns no tables; migrations run as a separate owner role.
  - Missing tenant context fails closed: queries return no rows.
- **Why:** with `tenant_id` in queries alone, one forgotten `WHERE` leaks another tenant's data. RLS makes the database enforce isolation even when the code has a bug. Its known traps are each handled explicitly:
  - the tenant is set with `SET LOCAL`, so it can't leak to the next request through the connection pool;
  - `FORCE ROW LEVEL SECURITY` stops the table owner bypassing it;
  - migrations use a separate database role;
  - the worker sets the tenant from each job.

  Explicit `tenant_id` conditions stay too, because the indexes start with `tenant_id`. A schema per tenant doesn't scale to managing migrations across 50 tenants.
- **When I'd change it:** a database per tenant only makes sense if a tenant contractually requires physical separation.

### 3.7 Background jobs
- **Options:** pg-boss (a queue in Postgres); BullMQ with Redis; RabbitMQ.
- **Choice:** pg-boss.
- **Why:** all three deliver at least once, so **no duplicates is guaranteed by the data**, not by the queue:
  - the unique `(tenant_id, template_id, reference)` on reports;
  - `ON CONFLICT DO NOTHING`;
  - progress committed with each chunk.

  The difference is the risk of losing a job. BullMQ and RabbitMQ live outside the database, so the commit and the enqueue can split apart: a crash between them loses the job. pg-boss lives in the same Postgres. The import is committed as `queued` and enqueued with `singletonKey = importId`, and a periodic sweep re-enqueues any import that has stayed `queued` too long. pg-boss provides retries, backoff and `SKIP LOCKED` claiming, with no new infrastructure.
- **When I'd change it:** at thousands of jobs a second, or with many job types that need routing between services. That's far beyond about 5 imports a day per tenant.

### 3.8 Database library
- **Options:** Sequelize; Knex; Prisma.
- **Choice:** Knex.
- **Why:** the important queries here are SQL-shaped:
  - conditional `UPDATE … WHERE status = 'submitted' AND assignee_id IS NULL RETURNING *`;
  - JSONB `@>`;
  - keyset pagination;
  - `ON CONFLICT`;
  - explicit transactions.

  Knex expresses those directly with bound parameters, and includes migrations and seeds. Passing transactions around explicitly as `trx` keeps the transaction boundaries visible in the code. Sequelize is familiar, but those queries would end up as `literal()` or raw SQL. Prisma is new to me, has limited JSON filtering, and handles per-transaction settings awkwardly.
- **When I'd change it:** if the team standardised on another library. The data-access layer is the only code that imports Knex, so swapping it stays contained.

### 3.9 API framework
- **Options:** Express 4; Express 5; Fastify.
- **Choice:** Express 5.
- **Why:** it's familiar, and version 5 sends errors from `async` handlers to the error middleware. In Express 4 those hang the request or crash the process. Fastify is faster, but speed isn't the constraint at this load.
- **When I'd change it:** only if request handling ever showed up as the bottleneck in measurements.

### 3.10 Authentication
- **Options:** sessions stored on the server; JWT.
- **Choice:** `express-session` with `connect-pg-simple` (sessions stored in Postgres):
  - an httpOnly, `SameSite=Lax` cookie;
  - a new session ID at sign-in;
  - passwords hashed with argon2;
  - the user and their role reloaded on every request.
- **Why:** removing a user or changing their role has to take effect on their next request (A-22). With sessions, that means deleting the session rows. With JWTs, it needs a denylist or short expiry plus refresh tokens, which rebuilds sessions with more moving parts. The SPA is served from the same origin, so cookies work with no CORS setup.
- **When I'd change it:** when single sign-on is needed (add OIDC and keep the sessions), or when third-party API clients need tokens (issue scoped API keys alongside the sessions).

### 3.11 Frontend data and freshness
- **Options:** polling; server-sent events (SSE); WebSockets.
- **Choice:** React with Vite and TanStack Query, using polling and refetch on window focus:
  - import progress every 1–2 seconds while running, stopping when done;
  - the review queue every 15 seconds and whenever the window regains focus;
  - affected queries invalidated after every change.
- **Why:** it's the simplest choice that meets FR-UI-1 to FR-UI-6. Loading, refreshing and stale states come built in. At 100 active users it's about 10 indexed requests a second. SSE would need the API to hear about worker events (`LISTEN/NOTIFY`) and to handle reconnects. WebSockets add two-way communication, which nothing here needs.
- **When I'd change it:** when users need to see changes immediately (OPT-2), I'd add SSE fed by Postgres `LISTEN/NOTIFY`. TanStack Query would stay, with pushes invalidating its queries.

### 3.12 Validation shared by the form, the API and the import
- **Options:** Zod schemas built from the template; JSON Schema with Ajv; hand-written checks.
- **Choice:** Zod, in `packages/domain`.
  - `buildValidator(templateVersion, mode)` builds the validator. In `draft` mode it checks types and rules on the fields that are filled in; in `submit` mode it also enforces required fields.
  - `coerceRow` turns CSV strings into typed values.
  - `normalize` produces the canonical JSONB shape.
  - A fixed Zod schema validates template definitions themselves.
- **Why:** one function serves the browser (instant feedback), the API and the worker, so they can't disagree (NFR-INT-6). Zod's error messages map cleanly onto form fields. Ajv's are awkward for forms, and Ajv makes converting CSV text clumsy.
- **When I'd change it:** if templates had to be shared with systems not written in JavaScript. Then I'd compile templates to JSON Schema as the shared format.

### 3.13 Recording audit entries
- **Options:** written by the application in the same transaction; database triggers; change data capture from the write-ahead log.
- **Choice:** core services write the audit entry inside the transaction that makes the change. A trigger blocks `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log`.
- **Why:** the application knows the actor, the action and the reason; a trigger only sees changed rows. Being in the same transaction means a change can never exist without its entry (EC-AUD-1). Write cost is one insert into a table with two indexes. Bulk imports write audit rows in the same chunk transaction as the reports.
- **When I'd change it:** when audit volume needs its own storage, or has to feed other systems. Then I'd use an outbox table and stream it, for example by change data capture into a warehouse, keeping the in-transaction write as the source of truth.

### 3.14 Concurrency control
- **Options:** last write wins; optimistic locking; pessimistic row locks.
- **Choice:**
  - **For edits:** optimistic locking with a `version` column, `UPDATE … WHERE id = $1 AND version = $2`. Zero rows updated means `409`.
  - **For status changes:** conditional updates that encode the rule, for example `WHERE status = 'submitted' AND assignee_id IS NULL`. Zero rows means `409`.
- **Why:** last write wins silently loses data. Pessimistic locks held while someone fills in a form block other users and need timeouts. Conditional updates make "two reviewers take the same report" impossible in one statement, with no lock held between requests (EC-REV-1, EC-REP-1).
- **When I'd change it:** if conflicts became frequent. Then I'd merge changes field by field when they touch different fields, rather than rejecting the whole save.

### 3.15 Pagination
- **Options:** `OFFSET` with page numbers; keyset (cursor).
- **Choice:** keyset on `(submitted_at DESC, id)`, with an opaque cursor. Fetch `limit + 1` rows to know whether there's a next page. No total count.
- **Why:** `OFFSET` and `COUNT(*)` both read every skipped or matching row, which breaks the 500 ms target for large tenants. Keyset pagination is constant-time at any depth, and stable while data changes (EC-REV-9).
- **When I'd change it:** if users needed exact totals, I'd show an estimate, or cache counts per status maintained by the services.

### 3.16 Storing uploaded files
- **Options:** a table in Postgres (`bytea`); a shared disk volume; object storage such as S3.
- **Choice:** an `import_files` table in Postgres.
- **Why:** a 10k-row file is at most about 8 MB. Keeping it in Postgres makes "store the file and create the import" one transaction, and keeps the worker stateless: any worker on any host can read it. A shared volume ties the API and the worker to one machine.
- **When I'd change it:** in production, or when files grow large. Then they'd go to S3 behind the same small interface (`putFile` and `getFile`), with only the object key in Postgres.

### 3.17 Testing and tooling
- **Choice:**
  - **Vitest** for unit tests on `domain` (validator, status machine, permissions);
  - **Vitest with Supertest** for API tests against a real Postgres test database (isolation, status changes, edit-with-reason, audit entries, imports);
  - **ESLint and Prettier**;
  - **GitHub Actions** running lint and tests;
  - **pino-http** for structured logs with request IDs;
  - **helmet** for HTTP security headers.
- **Why:** the brief asks for tests of the core rules. Those rules involve transactions and constraints, so the important tests run against Postgres rather than mocks.
- **When I'd change it:** I'd add browser tests (for example Playwright) once the UI flows settle.

---

## 4. Quality attributes

Each entry gives the design choice, the risk it handles, and how it's proven. A **test** runs in CI. A **plan** is an `EXPLAIN (ANALYZE, BUFFERS)` against data from the scale-data script: about 1M reports, 200k of them in the largest tenant, followed by `ANALYZE`. Demo-sized data makes Postgres scan whole tables, so plans on it prove nothing. A **check** is a manual or scripted verification.

### Scalability

| Choice | Risk handled | Proof |
|---|---|---|
| One row per report, with answers in JSONB | 80M answer rows, and 80 writes per save | Check: `pg_total_relation_size('reports')` on generated data, extrapolated to 1M reports |
| A separate worker; pg-boss claims jobs with `SKIP LOCKED` | Imports slowing the API; workers unable to scale independently | Test: two workers on one import create no duplicates (EC-BLK-12) |
| Imports commit in chunks of about 500 rows, with batched inserts | Huge transactions; losing all progress on a failure | Check: a 10k-row import finishes within a stated time, and progress advances after each chunk |
| Sessions in Postgres; the API keeps no state between requests | Being stuck with a single API instance | Check: two `api` containers, and sign-in works through either |
| One `audit_log` table with two indexes; monthly partitioning designed but not built (DATA_MODEL.md §5.7) | History queries slowing as audit grows to about 55M rows | Plan: a report's history and the tenant audit log, on about 5M generated audit rows |

### Performance

| Choice | Risk handled | Proof |
|---|---|---|
| The B-tree on `(tenant_id, status, submitted_at DESC, id)` plus keyset pagination | `OFFSET` slowing with depth; sorting in memory | Plan: an index scan with no Sort node, and page 1 and page 500 equally fast, well under 500 ms |
| GIN `jsonb_path_ops` on `answers` | A full scan of JSON for each field filter | Plan: a Bitmap Index Scan on the GIN index, combined with the B-tree |
| The assignee and inspector B-trees | Those filters scanning the whole tenant | A plan for each |
| No `COUNT(*)`; fetch `limit + 1` | Counting costing as much as reading every row | Check: the list query has no count, and a `Limit` node is at the top of the plan |
| The audit insert shares the change's transaction; the audit table has two indexes | Auditing slowing down saves (NFR-PERF-10) | Check: save latency in the request logs stays in the low milliseconds |

### Security

| Choice | Risk handled | Proof |
|---|---|---|
| Forced RLS on every tenant table, set per transaction by `withTenant`; `tenantId` required by every data-access function; composite foreign keys | Cross-tenant leaks or references, including from a query that forgets its tenant condition | Tests as the app role: a query with no `WHERE` returns only the current tenant's rows; with no tenant set, it returns nothing (EC-TEN-4); a cross-tenant insert fails. Tests EC-TEN-1 to EC-TEN-3 through the API. |
| The permission table in `domain`; services check it on every use case | Role checks living only in the UI or in scattered routes | A test covering every role × action × status, and API tests calling endpoints with the wrong role (EC-TEN-8) |
| Sessions in Postgres, reloaded on every request and deleted when a user is removed | Removed or demoted users keeping access; session fixation | Tests EC-USR-1 and EC-USR-2 |
| Changes require JSON or a custom header; the cookie is `SameSite=Lax` | Cross-site request forgery, including through multipart uploads | Test: a change without the header gets `403` |
| Knex parameter binding; field keys checked against the template | SQL injection through filters | Test EC-REV-10. Check: no `raw()` calls built from template strings. |
| A trigger blocking `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log` | Audit history being quietly rewritten | Test EC-AUD-2 |
| argon2, a generic sign-in error, `helmet`, upload size and row limits | Cracked passwords, discovering which accounts exist, oversized uploads | Tests EC-USR-5 and EC-BLK-3 |
| Secrets in environment variables only; `.env` is gitignored, with a committed `.env.example` | Leaked credentials in the public repository | Check: `git ls-files` has no `.env`, and a scan of the repo and `ai/` finds no secrets |

### Maintainability

| Choice | Risk handled | Proof |
|---|---|---|
| Layers: domain, then services, then data access, then adapters | Business rules tangled into routes and duplicated | Check: an ESLint `no-restricted-imports` rule fails the build if `packages/domain` imports `express`, `knex` or `pg` |
| One status transition table | Status rules drifting between endpoints | A test covering every (from, to, role) combination |
| One validator package | The form, the API and the import accepting different data | Test: the same answers sent through the API and through a CSV row are stored as identical JSONB |
| Knex migrations and an idempotent seed, run by a one-shot `migrate` service; Docker Compose | Setup taking more than one command | Check: from a fresh clone, `cp .env.example .env && docker compose up --build` works and the README.md logins succeed |
| ESLint, Prettier and CI | Inconsistent code; broken tests going unnoticed | Check: CI passes on every push |

### Error handling

| Choice | Risk handled | Proof |
|---|---|---|
| Express 5, which passes `async` errors to the error middleware | Requests hanging, or the process crashing | Test: a route that throws inside `async` code returns a JSON `500`, and the server stays up |
| Typed errors turned into status codes by one middleware. An unknown error becomes a `500` with a request ID and no stack trace. | Inconsistent responses; internal details leaking | Tests of the status and body shape for each error type |
| Postgres constraint errors converted in the data layer: `23505` → `409` (or a "duplicate" row error during import), `23503` → `422`, `23514` → `422` | Constraint violations surfacing as raw `500`s | A test for each constraint |
| One `knex.transaction` per use case, with the audit entry inside it | A partial save, or a change with no audit entry | Test: a failing audit insert leaves the report unchanged (EC-AUD-1) |
| Worker:<br/>- errors on individual rows are recorded per row<br/>- failed jobs are retried with backoff up to a limit, then the import is marked `failed` with a message<br/>- the sweep re-enqueues stuck imports | Silent failures; partial imports with no explanation; lost jobs | Test: throw after chunk 3, then run the job again, and the counts are correct with no duplicates (EC-BLK-11, EC-BLK-13) |
| UI: TanStack Query error states, a `409` dialog, `422` errors next to their fields, a `401` redirect | Errors the user can't see or recover from | A manual checklist in README.md (EC-UI-1 to EC-UI-3) |
| `pino-http` with request IDs | Being unable to trace a `500` to its cause | Check: a `500` response's request ID appears in the API log with the stack trace |

---

## 5. Local vs production

| Concern | Local (this repository) | Production |
|---|---|---|
| Running it | `docker compose up`: `db`, `api` and `worker` | Containers on a managed platform (e.g. ECS, Cloud Run or Kubernetes), several API instances behind a load balancer |
| Frontend | Built by Vite and served by Express. In development, the Vite dev server proxies API calls. | The same build served from a CDN, or still by Express behind the CDN |
| Database | A Postgres container with a named volume | Managed Postgres (e.g. RDS or Cloud SQL) with automated backups, point-in-time recovery and a standby replica; connection pooling through PgBouncer |
| Schema changes | A one-shot `migrate` container runs the Knex migrations, the pg-boss schema setup and the idempotent seed as the owner, before `api` and `worker` start | Migrations run as a separate release step before deploying; changes made backwards-compatible (expand, then contract) |
| Background worker | One `worker` container | Several worker instances, scaled on queue depth |
| Job queue | pg-boss in the same Postgres | The same. If queue load ever competed with application queries, it would move to its own Postgres database. |
| Uploaded files | The `import_files` table (`bytea`) | Object storage (e.g. S3) behind the same `putFile`/`getFile` interface, with a lifecycle rule to delete old files |
| Tenant isolation | Forced row-level security, `tenant_id` in every query, composite foreign keys and tests | The same |
| Audit log | One append-only table with two indexes | Partitioned by month, with old partitions archived to cheaper storage after the retention period (DATA_MODEL.md §5.7) |
| Secrets | A `.env` file (gitignored), with `.env.example` committed | A secrets manager, injected as environment variables |
| HTTPS and cookies | Plain HTTP on localhost; the session cookie isn't `Secure` | HTTPS ends at the load balancer; cookies are `Secure`, plus HSTS |
| Sign-in | Organisation code, email and password; admin-set temporary passwords | The same, plus a forced password change, password reset by email, rate limiting and login auditing. Optionally OIDC single sign-on. |
| Logs | Pino JSON to the console | Gathered into a central log system (e.g. CloudWatch or Datadog), searchable by request ID and tenant |
| Metrics and alerts | None | Request latency (the review list's p95 against the 500 ms target), queue depth, failed jobs and error rate, with alerts |
| Refreshing data | Polling with TanStack Query | Polling, plus server-sent events for the review queue and import progress |
| Data volume | Demo seed; the scale-data script produces the query plans | Real data, with query plans watched over time (e.g. through `pg_stat_statements`) |
