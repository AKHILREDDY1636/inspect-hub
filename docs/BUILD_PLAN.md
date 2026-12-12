# InspectHub — Build plan

Eight phases, each building on the one before, for about **2 hours** of building with heavy AI assistance. Each phase ends with a "done when" check that must pass before the next phase starts, and with commits. The brief grades commit history, so there are several small commits per phase rather than one large one.

The design this plan builds is in [ARCHITECTURE.md](ARCHITECTURE.md), [DATA_MODEL.md](DATA_MODEL.md), [RULES.md](RULES.md), [API.md](API.md) and [STRUCTURE.md](STRUCTURE.md). Requirement IDs are from [REQUIREMENTS.md](REQUIREMENTS.md). Every MVP item is mapped to a phase in §10.

---

## 0. Before starting (not counted in the 2 hours)

- [ ] **Settle the open consistency fixes** across the documents:
  - RLS is in the MVP; audit partitioning is out and documented as the next step (decided before Phase 2).
  - Check the status **before** the version.
  - Add an admin list of reports. *Settled in Phase 4: the review queue serves admins too, drafts included, sorted by `createdAt` (API.md §7); built in Phase 5.*
  - The other fixes from the consistency review.
- [ ] **Email the hiring team** about A-15 (status of imported rows) and A-17 (the meaning of "same file"). Build on the assumptions as written until they answer.
- [ ] Have Docker, Node 24 LTS and an empty GitHub repository ready.

## Time budget

| # | Phase | Minutes | Ends at |
|---|---|---|---|
| 1 | Setup | 10 | 0:10 |
| 2 | Database and isolation | 15 | 0:25 |
| 3 | Shared business rules | 15 | 0:40 |
| 4 | API core | 20 | 1:00 |
| 5 | Review and audit | 15 | 1:15 |
| 6 | CSV import | 15 | 1:30 |
| 7 | Web screens | 20 | 1:50 |
| 8 | Verify and document | 10 | 2:00 |

**This is tight.** Phase 8's 10 minutes only work because the design documents already exist and DESIGN.md mostly condenses them. If you can give the documentation separate time (README.md, DESIGN.md, AI_NOTES.md), do so.

**Checkpoints:** at **1:00**, Phase 4's "done when" must pass; at **1:30**, Phase 6's must. If either is late, cut in this order before touching anything in the minimum scope (the order from REQUIREMENTS.md, MVP scope, plus one item for the UI):

1. Admin reassignment (FR-REV-10).
2. Review-queue filters beyond status, the date range and the field-value filter.
3. The stale-data indicator.
4. The admin's Users *page*. Keep the API endpoints, and add users with `curl` or the seed script.

---

## Phase 1 — Setup (10 min)

**Goal:** an empty monorepo that installs, lints, tests and starts Postgres with one command, enforcing the import boundaries from day one.

**Tasks**
- npm workspaces: `apps/api`, `apps/worker`, `apps/web`, `packages/domain`, `packages/core`, `packages/db`. ES modules; `"engines": { "node": ">=24" }`.
- `eslint.config.js` with the import-boundary rules (STRUCTURE.md §1.1), plus Prettier.
- `vitest.config.js` with one entry in `test.projects` per workspace that has tests (Vitest 5 has no separate workspace file).
- `docker/postgres/init/01-roles.sh` creates `inspecthub_owner` and `inspecthub_app`, the database and the `pgboss` schema (DATA_MODEL.md §2).
- `docker-compose.yml` with `db` and `db-test` (Postgres 17). Host ports come from `DB_PORT` and `DB_TEST_PORT`, so they can be moved if they clash with other local services. The `Dockerfile` and the `api` service are added in Phase 4, and the `worker` service in Phase 6, when there's something to run.
- `.env.example`: `DATABASE_URL_OWNER`, `DATABASE_URL_APP`, `SESSION_SECRET`, `PORT`. `.env` is already gitignored.
- `.github/workflows/ci.yml`: install, lint, test, with a Postgres service container.

**Tests**
- A placeholder test in `packages/domain`, so the test runner is proven to work.
- A deliberately bad import from `express` in `packages/domain` fails `npm run lint`; remove it afterwards.

**Done when**
- `docker compose up -d db` gives a database where `inspecthub_app` can sign in.
- `npm run lint` and `npm test` pass locally.
- CI is green on the first push.

**Covers:** NFR-MNT-1, NFR-MNT-5, NFR-MNT-7 (partly), NFR-SEC-5, DEL-13

**Commits**
- `chore: set up npm workspaces with eslint, prettier and vitest`
- `chore: enforce package import boundaries with eslint`
- `chore: add docker compose with postgres owner and app roles`
- `ci: run lint and tests against postgres on every push`

---

## Phase 2 — Database and isolation (15 min)

**Goal:** the whole schema, with indexes, row-level security, grants, and the append-only audit log, plus the `withTenant` helper and the test harness. Every later phase builds on this.

**Tasks**
- The six migrations from STRUCTURE.md §6, written from DATA_MODEL.md §2–§6:
  - helper functions;
  - tenants, users and sessions;
  - templates;
  - imports and reports (including `import_row_results`, created after `reports`);
  - `audit_log` as one plain table with its two indexes and the append-only triggers (no partitioning; DATA_MODEL.md §5.7);
  - RLS policies, `FORCE ROW LEVEL SECURITY`, and the grants to the app role.
- `packages/core/src/db`: `createKnex` (camelCase conversion of **top-level** column names only), `withTenant` (gives the work function `ctx = { trx, tenantId, actor, requestId }`), `assertTenant`. The Postgres error mapping waits for Phase 4, because it needs the typed errors from Phase 3.
- `packages/core/src/audit/record.js`: `recordAudit` and `recordAuditMany`.
- Test harness: global setup that recreates `db-test` and runs the migrations as the owner, then `test/factories.js` (`createTenant`, `createUser`, `createTemplate`, `createReport`) connecting as the app role.

**Tests** (`packages/core/test/db/`)
- `inspecthub_app` has neither `rolsuper` nor `rolbypassrls`. Every table with a `tenant_id` column has RLS enabled and forced.
- Outside `withTenant`, a `SELECT` returns 0 rows and an `INSERT` fails with `42501` (EC-TEN-4).
- In tenant B's context, tenant A's rows are invisible. A report with tenant B's template and tenant A's ID fails on its foreign key (`23503`).
- `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log` fail as the app; as the owner, with the tenant set, they fail through the triggers (EC-AUD-2).
- The `CHECK` constraints on `reports` reject impossible states (for example `in_review` with no assignee).

**Done when** `npm run db:migrate` works on an empty database, and every test above passes.

**Covers:** FR-USR-1, FR-TPL-1, FR-TPL-6, FR-AUD-8, NFR-SEC-1, NFR-SEC-2, NFR-INT-4, NFR-PERF-1 to NFR-PERF-7 (the schema is sized for them), NFR-PERF-9, NFR-PERF-10, NFR-PERF-11, A-27, EC-TEN-4, EC-AUD-2

**Commits**
- `feat(db): add tenants, users, sessions and templates tables`
- `feat(db): add reports and imports tables with composite tenant keys and indexes`
- `feat(db): add append-only audit log`
- `feat(db): enforce tenant isolation with forced row-level security and grants`
- `feat(core): add withTenant transaction helper and audit recorder`
- `test(db): prove isolation, grants and audit immutability`

---

## Phase 3 — Shared business rules (15 min)

**Goal:** `packages/domain` holds every rule from RULES.md as pure, unit-tested functions, ready for the API, the worker and the form.

**Tasks** (STRUCTURE.md §2)
- `constants.js`, `errors.js` with codes matching RULES.md §7, and `reason.js`.
- `permissions.js`: `can(user, action, report)` → `{ allowed, visible }` (RULES.md §1).
- `statusMachine.js`: the T1–T11 table and `planTransition()`, which returns the next status, whether a reason is required, the validation mode and the audit action (RULES.md §2).
- `templateDefinition.js`: the strict Zod schema for definitions (RULES.md §3).
- `validation/`: `validateAnswers(definition, answers, mode)`, building its Zod schema from the definition and normalising values, and `csv.js` with `checkCsvHeader`, `coerceValue` and `coerceRow` (RULES.md §4–§5).
- `auditDiff.js`: `diffAnswers(old, new)`.
- A 60-field definition fixture, reused by the tests, the seed and the scale script.

**Tests** (unit; no database)
- Every role × action × status in the permission table (`it.each`).
- Every (from, action) pair in the status machine: allowed pairs give the right result; everything else gives `INVALID_TRANSITION` (EC-REP-10).
- Definitions: each structural rule, the reserved `reference` key, `maxLength` defaulting to 2,000 with 5,000 as the maximum, more than 150 fields rejected (EC-TPL-1).
- `validateAnswers`:
  - draft mode allows missing required fields but rejects wrong types and out-of-range values (EC-REP-7);
  - submit mode lists every error at once (EC-REP-8);
  - an unknown key is rejected (EC-REP-12);
  - normalisation produces the stored JSON shape.
- `coerceRow`: every conversion rule and error in RULES.md §5.
- `normalizeReason`: whitespace counts as missing (EC-REP-3).

**Done when** `npm run test:unit` passes, and `packages/domain` imports nothing outside itself and Zod (checked by lint).

**Covers:** FR-TPL-2, FR-TPL-3, FR-REP-3, FR-REP-4, FR-REP-5, FR-REP-6, NFR-INT-5, NFR-INT-6, NFR-MNT-2, NFR-MNT-6 (partly), A-1, A-2, A-3, A-4, A-7, A-9, A-10, A-18, A-25, EC-TPL-1, EC-REP-3, EC-REP-7, EC-REP-8, EC-REP-10, EC-REP-12

**Commits**
- `feat(domain): add role permission table`
- `feat(domain): add report status machine`
- `feat(domain): validate template definitions`
- `feat(domain): validate answers in draft and submit modes`
- `feat(domain): convert csv cells to typed answers`
- `test(domain): cover permissions, transitions and validation with table-driven tests`

---

## Phase 4 — API core (20 min)

**Goal:** a working Express API for signing in, users, templates and the whole inspector flow. Every change is audited in the same transaction, and the seeds create the demo tenants and the 60-field template with a v2.

**Tasks**
- `packages/core/src/db/pgErrors.js`: Postgres error codes (`23505`, `23503`, `23514`, `42501`) → the typed errors from Phase 3 (RULES.md §7).
- `apps/api`: `createApp(deps)`, `config.js`, and middleware: request context, `helmet`, body limits, session, CSRF header, `loadUser`, `requireAuth`, `errorHandler`. Plus `http/` (schemas, cursor, presenters) and `/api/health` (STRUCTURE.md §3.1).
- **Auth:** login (organisation code → tenant → user, and a dummy hash check when no user is found), logout, me.
- **Users:** list, directory, add, change role, remove (deactivate and delete the user's sessions), refusing changes to the admin's own account.
- **Templates:** the read endpoints, plus the `create` and `publishVersion` services (not exposed over HTTP).
- **Reports:** create, get (with `allowedActions`), the inspector's list, save answers, submit, send back, history.
- **Seed** (`packages/db/src/seed.js`), going through the core services so demo data is validated and audited:
  - two tenants, each with an admin, an inspector and a reviewer;
  - the 60-field template v1, then v2.

  It runs in **one transaction** under a Postgres advisory lock, and is **idempotent**: if the demo tenants' fixed codes already exist, it does nothing. A failure partway leaves no demo data, and running it again changes nothing. The services accept the seed's outer transaction, so their `withTenant` calls become savepoints inside it.
- **Database setup** (`npm run db:setup -w @inspecthub/db`, `packages/db/src/setup.js`), connecting as **the owner**, in this order:
  1. Knex `migrate:latest`;
  2. pg-boss: start once as the owner with its migrations on, which creates or upgrades the `pgboss` schema; create the queues (`import.process`, `import.sweep`); stop;
  3. grant `inspecthub_app` `USAGE` on `pgboss`, `SELECT, INSERT, UPDATE, DELETE` on its tables, `USAGE, SELECT` on its sequences and `EXECUTE` on its functions, plus `ALTER DEFAULT PRIVILEGES` so tables pg-boss adds in a later upgrade are covered too;
  4. the seed.

  The schema is now created and owned by the owner role, so `01-roles.sh` must stop creating it (checklist below).
- **pg-boss in the API** starts with `migrate: false` and only enqueues. The app role has no DDL rights, and pg-boss's own `CREATE SCHEMA IF NOT EXISTS` fails for it.
  - The option name and runtime DDL are confirmed against the installed version (checklist below).
- **Docker:**
  - a `Dockerfile` with one image for every app;
  - Compose tags it `inspecthub:local` and builds it once, through the `migrate` service; `api` (and `worker` in Phase 6) reuse the image with `pull_policy: never`;
  - **`migrate`:** a one-shot service running `db:setup` as the owner. It depends on `db` being healthy, and has `restart: "no"`.
  - **`api`:** depends on `migrate` with `condition: service_completed_successfully`, so it starts only after setup has succeeded. It gets only `DATABASE_URL_APP` and `SESSION_SECRET`, never the owner's password.
  - Inside containers the database host is `db`. Compose builds the URLs from the passwords in `.env`.

**Tests** (`apps/api/test/`, Supertest against `db-test`)
- **Sign-in:**
  - each role signs in;
  - every failure gets the same `INVALID_CREDENTIALS` (EC-USR-5);
  - a missing CSRF header gets `403`;
  - a missing or tampered session gets `401` (EC-USR-6).
- **Removed or changed users:**
  - a removed user gets `401` with their old cookie (EC-USR-1);
  - a demoted user gets `403` on their next request (EC-USR-2);
  - an admin changing their own account gets `409` (EC-USR-3);
  - a duplicate email gets `409`, while the same email in another tenant is fine (EC-USR-4).
- **Isolation:**
  - another tenant's IDs in the URL give `404`, and in the body `422` (EC-TEN-1, EC-TEN-2);
  - another inspector's report gives `404` (EC-TEN-6);
  - a reviewer opening a draft gets `404` (EC-TEN-7);
  - the wrong role calling an endpoint directly gets `403` (EC-TEN-8).
- **Templates:**
  - publishing v2 from a stale version gets `409` (EC-TPL-2);
  - a report keeps validating against v1 after v2 exists (EC-TPL-4).
- **Reports:**
  - two saves with the same version: one wins, the other gets `409`, and there's one audit entry (EC-REP-1);
  - edits after submission: no reason gives `422` (EC-REP-3); no change gives `changed: false` with nothing written (EC-REP-4); leaving the report invalid gives `422` (EC-REP-5);
  - editing while locked gets `409 REPORT_LOCKED` (EC-REP-6);
  - a second submit gets `409 INVALID_TRANSITION` (EC-REP-9);
  - send-back by someone not allowed gets `403` (EC-REP-11);
  - an oversized body gets `413` (EC-REP-13).
- **Audit:**
  - every use case writes exactly the expected entry (action, actor, changes, reason);
  - a failing request writes nothing;
  - a forced failure of the audit insert rolls the change back (EC-AUD-1);
  - entries by a removed user still show who they were (EC-AUD-4).
- **Errors:** an error thrown inside an `async` route returns a JSON `500` without a stack trace.
- **Database setup** (`packages/db/test/`):
  - running `db:setup` twice leaves the same row counts and audit entries;
  - a failure injected partway through the seed leaves no demo data;
  - as the app role, `CREATE TABLE pgboss.x` and `CREATE SCHEMA` both fail, while sending and fetching a job works.

**Checklist** (each item must be ticked before Phase 4 is done)
- [x] Remove `CREATE SCHEMA pgboss AUTHORIZATION inspecthub_app` from `docker/postgres/init/01-roles.sh`, so `db:setup` creates the schema as the owner (DATA_MODEL.md §2). Existing local volumes need `docker compose down -v` once.
- [x] Confirm the name of pg-boss's option for skipping its migrations (`migrate: false` in the docs) against the **installed** pg-boss version, and whether anything besides creating a queue needs DDL at runtime. Update DATA_MODEL.md §2 and this plan if either differs. *Done (pg-boss 12.41): `migrate: false` is right; maintenance's `REINDEX` also needs DDL, so app-role instances add `reindex: false` (DATA_MODEL.md §2).*
- [x] Confirm that `cp .env.example .env && docker compose up --build`, from a fresh clone with no `inspecthub:local` image present, builds the image once and **doesn't try to pull it** for `api` (`pull_policy: never`). Check the Compose output for a pull attempt or a "pull access denied" error. *Done: built once by `migrate`, no pull attempt in the output; a second `up` re-ran `migrate` (exit 0) and changed no row counts.*

**Done when**
- From a fresh clone with empty volumes, `cp .env.example .env && docker compose up --build`: `migrate` exits with code 0, then `api` starts, with seeded data.
- Running `docker compose up` again: `migrate` exits with code 0 again and changes nothing.
- Signing in as the seeded inspector with `curl`, creating a draft, saving, and submitting with the full validation all work.
- `npm test` passes.

**Covers:** FR-USR-2 to FR-USR-8, FR-TPL-4, FR-TPL-5, FR-TPL-7, FR-TPL-8, FR-REP-1 to FR-REP-7, FR-AUD-1, FR-AUD-2, FR-AUD-3, FR-AUD-4 (report creation, edits, submit, send-back), FR-AUD-6, NFR-SEC-1, NFR-SEC-3, NFR-SEC-4, NFR-REL-4, NFR-REL-5, NFR-INT-1, NFR-INT-3, NFR-INT-5, NFR-INT-7, NFR-MNT-6 (partly), OPT-1 (on the server), A-5, A-6, A-20 to A-24, A-26, A-28, EC-USR-1 to EC-USR-6, EC-TEN-1, EC-TEN-2, EC-TEN-6, EC-TEN-7, EC-TEN-8, EC-TPL-2, EC-TPL-3, EC-TPL-4, EC-REP-1 to EC-REP-13, EC-AUD-1, EC-AUD-4, DEL-8 (partly)

**Commits**
- `feat(api): add express app with sessions, csrf header check and error mapping`
- `feat(auth): sign in with organisation code, email and password`
- `feat(users): let admins add users, change roles and deactivate users`
- `feat(templates): create and version templates through services and seed`
- `feat(db): seed demo data idempotently in one transaction`
- `feat(db): set up the pg-boss schema as the owner and grant the app role`
- `build(docker): build one image and run a migrate service before the api`
- `feat(reports): create, edit with version check, and submit reports`
- `feat(reports): require a reason for edits after submission and record audit history`
- `feat(reports): send rejected reports back to draft`
- `test(api): cover auth, isolation, report rules and audit entries`

---

## Phase 5 — Review and audit (15 min)

**Goal:** the reviewer's queue with every filter and keyset paging; assignment that only one reviewer can win; decisions with reasons; and the admin's tenant-wide audit log.

**Tasks**
- **The review-queue repository query** (DATA_MODEL.md §8.1):
  - for reviewers, every status but `draft`, newest submitted first; for admins, every report including drafts, newest created first (API.md §7), with a small migration adding index R10 `(tenant_id, created_at DESC, id DESC)`;
  - filters for status, template, field value, date range, inspector and assignee (`me`);
  - the cursor;
  - fetch `limit + 1` rows, with no count;
  - join `users` for names;
  - field values converted with `coerceRow`.
- **Review services and routes:** `assign` (reviewer self-assign; admin assign and reassign) and `decide`, as conditional updates (DATA_MODEL.md §8.3).
- **Audit order:** a migration adding `audit_log.seq` (`GENERATED ALWAYS AS IDENTITY`), with history and the tenant log ordered by `(created_at, seq)` and the log's index on `(tenant_id, created_at DESC, seq DESC)` (DATA_MODEL.md §5.7). Brought forward from Phase 6, where an import writes two entries per report in one transaction, so the audit cursor is right from the start.
- **`GET /api/audit`:** filters, a required time window of at most 366 days, keyset paging on `(created_at, seq)`.
- **Extend the seed** with a handful of reports in every status, in both tenants, through the services. It stays one transaction and idempotent. *Changed in Phase 7: the reports are now created in transactions of their own, so each gets its own timestamps; see Phase 7.*

**Tests**
- **Two reviewers self-assign at once** (`Promise.all` on separate connections): exactly one gets `200`, the other `409 ALREADY_ASSIGNED`, and there's one audit entry (EC-REV-1). The same race between an admin and a reviewer (EC-REV-2).
- **Assignment:**
  - self-assigning a report that isn't `submitted` gets `409` (EC-REV-3);
  - assigning to someone who isn't a reviewer gets `422` (EC-REV-4);
  - reassigning writes `report.reassigned` with the old and new reviewer (EC-REV-5).
- **Decisions:**
  - one from a reviewer who isn't assigned gets `403` (EC-REV-6);
  - no reason gets `422` (EC-REV-7);
  - two decisions at once: one wins (EC-REV-8).
- **The queue:**
  - paging while rows are inserted gives no repeats or gaps (EC-REV-9);
  - a bad filter or cursor gets `422`, never `500` (EC-REV-10);
  - an empty result is an empty list (EC-REV-11);
  - another tenant's IDs in filters give an empty list (EC-TEN-3);
  - the field filter matches only versions where the field exists (EC-TPL-5);
  - drafts never appear for a reviewer, and `status=draft` from a reviewer gets `422`;
  - an admin sees drafts, newest created first, and an edit during paging doesn't repeat or skip rows (EC-REV-9).
- **A removed reviewer's reports** are still found with `assigneeId` (EC-USR-7).
- **The audit log:** filters work, and inspectors and reviewers get `403`.

**Done when**
- With the seeded data, a reviewer can filter by `roof_condition = poor`, page with the cursor, assign a report to themselves, and approve it with a reason.
- An admin sees each step in `GET /api/audit`.
- `npm test` passes.

**Covers:** FR-USR-9, FR-REV-1 to FR-REV-10 (FR-REV-2 with the fixed sort order), FR-AUD-4 (assignments and decisions), FR-AUD-7, NFR-INT-2, NFR-PERF-8 (by design; proven in Phase 8), A-8, A-11, A-12, A-13, A-14, EC-USR-7, EC-TEN-3, EC-TPL-5, EC-REV-1 to EC-REV-11, DEL-8

**Commits**
- `feat(review): add filtered review queue with keyset pagination`
- `feat(review): filter the queue by a value inside the report`
- `feat(review): let exactly one reviewer claim a report, and let admins assign and reassign`
- `feat(review): approve or reject with a required reason`
- `feat(audit): let admins filter the tenant-wide audit log`
- `feat(db): seed demo reports in every status`
- `test(review): cover concurrent assignment, decisions, filters and paging`

---

## Phase 6 — CSV import (15 min)

**Goal:** the bulk upload. It's accepted in the request, processed by the worker in chunks, and safe to retry or upload again, with per-row results and progress.

**Tasks**
- **`POST /api/imports`** (multer): check the size, the encoding and the header, and the row limit. Then, in one transaction, create the import, store the file, write `import.created` and pin the template version. Enqueue the job with `singletonKey`, and answer `202`.
- **`GET /api/imports`, `/:id` and `/:id/rows`.**
- **Import services:** `start`, `commitChunk` (DATA_MODEL.md §8.4), `finish`, `fail`, `sweep`.
- **`apps/worker`:**
  - the `import.process` handler (STRUCTURE.md §4), with an `afterChunk` hook so tests can inject failures;
  - the `import.sweep` schedule, every minute;
  - stopping cleanly on `SIGTERM`.
- **`worker` service in Docker Compose:** reuses the `inspecthub:local` image, depends on `migrate` with `condition: service_completed_successfully`, and gets only `DATABASE_URL_APP`. It starts pg-boss with `migrate: false`. The queues already exist from `db:setup`; the worker registers its handlers and its schedules (`boss.schedule`, which only writes rows).
- **A demo CSV** in `packages/db/fixtures/`, with good rows, bad rows and a duplicate reference.

**Tests** (`apps/worker/test/`, `apps/api/test/imports.test.js`)
- **Rejected before any import exists:**
  - a bad header (EC-BLK-1);
  - an empty file, header only, or not a CSV (EC-BLK-2);
  - over the size or row limit (EC-BLK-3).
- **Row outcomes:**
  - some bad rows: the valid ones are created, and the failures are listed with row number, field and error (EC-BLK-4);
  - every row bad: the import still completes, with 0 created (EC-BLK-5);
  - a malformed row gives a `PARSE_ERROR` (EC-BLK-6);
  - a duplicate reference in the file: the later row fails (EC-BLK-7).
- **Repeats:**
  - re-uploading the same file creates nothing and reports every row as skipped (EC-BLK-8, EC-BLK-9);
  - a corrected file creates only the previously failed rows (EC-BLK-10).
- **Failures and retries:**
  - throwing after chunk 3, then running again: the counts are exact, with no duplicates and two audit entries per report (EC-BLK-11, EC-AUD-3);
  - two runs at once: no duplicates, and progress isn't double-counted (EC-BLK-12);
  - the final attempt failing marks the import `failed` with its error (EC-BLK-13).
- **Changes during an import:**
  - a template update doesn't affect it (EC-BLK-14);
  - removing the uploader doesn't stop it (EC-BLK-15).
- **The tenant** comes from the job, never from the file (EC-TEN-5).
- **The sweep** re-enqueues an import that has stayed `queued`.

**Done when**
- In `docker compose up`, uploading the demo CSV as the inspector with `curl` returns `202`.
- `GET /api/imports/:id` moves through `queued` → `running` → `completed`, with the right counts and row errors.
- Uploading it again creates nothing.
- `npm test` passes.

**Covers:** FR-BLK-1 to FR-BLK-6, FR-AUD-5, NFR-REL-1, NFR-REL-2, NFR-REL-3, NFR-PERF-5, NFR-PERF-6, NFR-MNT-6, A-15 to A-19, EC-TEN-5, EC-BLK-1 to EC-BLK-15, EC-AUD-3

**Commits**
- `feat(imports): accept csv uploads and queue them for background processing`
- `feat(worker): process imports in idempotent chunks with per-row results`
- `feat(worker): retry failed imports and re-queue stuck ones`
- `test(imports): cover bad files, partial failures, re-uploads, crashes and duplicate runs`

---

## Phase 7 — Web screens (20 min)

**Goal:** a plain, usable SPA for all three roles that shows how it talks to the backend: loading, errors, refreshing, stale data and conflicts.

**Tasks** (STRUCTURE.md §5)
- **The seed's demo reports get their own timestamps.** `now()` is the transaction's start time, so one seed transaction gave every report and audit entry the same time. The seed now runs in two steps under one advisory lock: the tenants, users and template in one transaction (a failure leaves no demo data), then each demo report through the services in transactions of its own, for any demo tenant without reports. A failure partway through the second step keeps the reports made so far, and a later run doesn't add the rest: recreate the local database with `docker compose down -v`.
- **The app shell:** Vite + React + React Router; `api/client.js` (CSRF header, `ApiError`, handling `401` and `403`), `queryClient.js` defaults, `queryKeys.js`, and the hooks.
- **The form:** `TemplateForm` with the five field inputs and `toAnswers`, running `validateAnswers` from `@inspecthub/domain` in the browser.
- **Shared components:** `QueryState`, `ErrorMessage`, `EmptyState`, `StaleIndicator`, `ConflictDialog`, `ReasonDialog`, `StatusBadge`, `LoadMoreButton`.
- **Pages:**
  - Login;
  - Report (shared by every role; buttons from `allowedActions`; history);
  - inspector: My reports, New report, Upload CSV, Imports, Import detail;
  - reviewer and admin: Review queue with filters;
  - admin: Users, Audit log.
- **Freshness:**
  - the queue polls every 15 s;
  - an import polls every 1.5 s while running;
  - everything refetches on focus;
  - a mutation invalidates the queries it affects;
  - refetches never overwrite the form's unsaved edits.
- **Production build:** Express serves `apps/web/dist`, and the Dockerfile builds the web app.

**Tests**
- A unit test for `toAnswers` (input strings to typed answers).
- A manual walkthrough of the checklist (EC-UI-1 to EC-UI-6, plus the UI parts of EC-USR-1, EC-USR-2 and EC-BLK-16), run against `docker compose up`. The checklist goes into README.md.

**Done when** the full story works in the browser, with two windows signed in as different users:
1. The inspector creates a draft, sees a validation error, saves, and submits.
2. The reviewer's queue picks the report up within 15 s. The reviewer filters by a field value, assigns it, and rejects it with a reason.
3. The inspector sends it back, edits it, and resubmits.
4. An admin assigns it to a reviewer, who approves it.
5. The inspector uploads the CSV and watches the progress, then sees the summary and the failed rows.
6. Two windows saving the same report: the second shows the conflict dialog.
7. The admin sees every step in the audit log, and the report page shows its full history.

**Covers:** FR-UI-1 to FR-UI-6, FR-BLK-4 and FR-BLK-5 (in the UI), FR-AUD-6 and FR-AUD-7 (in the UI), NFR-USE-1, NFR-USE-2, NFR-USE-3, NFR-INT-6 (the same validator in the browser), OPT-1 (in the UI), EC-UI-1 to EC-UI-6, EC-BLK-16

**Commits**
- `feat(web): add api client, query defaults and role-based navigation`
- `feat(web): render the report form from the template with shared validation`
- `feat(web): add inspector screens for reports and csv imports`
- `feat(web): add review queue with filters, assignment and decisions`
- `feat(web): add admin user management and audit log screens`
- `feat(web): show loading, error, stale and conflict states`
- `build: serve the built web app from the api container`

---

## Phase 8 — Verify and document (10 min)

**Goal:** proof that the design holds at the target scale, and every deliverable the brief asks for.

**Tasks**
- **Generate scale data** (`generate-scale-data.sql`: 200k reports in one tenant, the largest tenant's size, with their audit entries, about 810k rows), then `ANALYZE`. *Changed in Phase 8: one tenant at the target's largest size instead of 1M reports across tenants; every index starts with `tenant_id`, so other tenants' rows add index size but not rows scanned.* `explain-queries.js` records the plans in `docs/perf/explain.md`. Capture `EXPLAIN (ANALYZE, BUFFERS)` for:
  - the queue's first page and page 500;
  - the queue with the field filter;
  - a report's history;
  - the tenant audit log.
- **A fresh-clone check:** clone into a new folder, run `cp .env.example .env && docker compose up --build`, sign in with each README.md login, and run `npm test`.
- **Secrets check:** `git ls-files | grep -i env` shows only `.env.example`. Search the repository and `ai/` for secrets and personal data.
- **README.md:** one-command setup, loading demo data, test logins for each role, running the tests, the UI checklist from Phase 7.
- **DESIGN.md (2–4 pages):**
  - the architecture diagram;
  - the data model;
  - the main queries and indexes, with the captured plans and timings;
  - answers to DQ-1 to DQ-10, each comparing the simple approach with the chosen one;
  - the assumptions, linked to REQUIREMENTS.md;
  - where the design is weakest at scale (DATA_MODEL.md §10);
  - what's next.
- **`ai/`:** export every conversation, including the planning ones. Write `AI_NOTES.md`: how the tools were used, 3–5 moments where the AI was wrong and how that was caught, and what was written by hand.
- **REQUIREMENTS.md:** tick each item that's done and tested.

**Tests**
- `npm run lint` and `npm test` pass.
- The query plans show index scans and no Sort node for the queue, with page 1 and page 500 both under 500 ms on the largest tenant.

**Done when**
- The fresh clone works.
- CI is green.
- The query plans are in DESIGN.md.
- `ai/` and `AI_NOTES.md` are complete.
- The repository is public.

**Covers:** NFR-PERF-1 to NFR-PERF-11 (evidence), NFR-MNT-3, NFR-MNT-4, NFR-MNT-7, NFR-SEC-5, DEL-1 to DEL-13, DQ-1 to DQ-10, ASM-1 to ASM-5

**Commits**
- `perf(db): add scale-data script and record query plans`
- `docs: add readme with setup, demo logins and test instructions`
- `docs: add design write-up answering the design questions`
- `docs: add ai conversation exports and notes`
- `docs: tick completed requirements`

---

## 10. Coverage: every MVP item has a phase

The **primary** phase is where the item is built and tested. Later phases may also touch it.

| Requirement IDs | Phase |
|---|---|
| FR-USR-1 | 2 |
| FR-USR-2 to FR-USR-8 | 4 |
| FR-USR-9 | 5 |
| FR-TPL-1, FR-TPL-6 | 2 |
| FR-TPL-2, FR-TPL-3 | 3 |
| FR-TPL-4, FR-TPL-5, FR-TPL-7, FR-TPL-8 | 4 |
| FR-REP-1 to FR-REP-7 | 3 (rules), 4 (API) |
| FR-BLK-1 to FR-BLK-6 | 6 (FR-BLK-4 and FR-BLK-5 also 7) |
| FR-REV-1 to FR-REV-10 | 5 |
| FR-AUD-1, FR-AUD-2, FR-AUD-3, FR-AUD-6 | 4 |
| FR-AUD-4 | 4 and 5 |
| FR-AUD-5 | 6 |
| FR-AUD-7 | 5 (also 7) |
| FR-AUD-8 | 2 |
| FR-UI-1 to FR-UI-6 | 7 |
| NFR-SEC-1, NFR-SEC-2 | 2 (also 4) |
| NFR-SEC-3, NFR-SEC-4 | 4 |
| NFR-SEC-5 | 1 and 8 |
| NFR-PERF-1 to NFR-PERF-7, NFR-PERF-9 to NFR-PERF-11 | 2 (design), 8 (evidence) |
| NFR-PERF-8 | 5 (design), 8 (evidence) |
| NFR-REL-1, NFR-REL-2, NFR-REL-3 | 6 |
| NFR-REL-4, NFR-REL-5 | 4 |
| NFR-INT-1, NFR-INT-3, NFR-INT-7 | 4 |
| NFR-INT-2 | 5 |
| NFR-INT-4 | 2 |
| NFR-INT-5 | 3 and 4 |
| NFR-INT-6 | 3 (also 6 and 7) |
| NFR-MNT-1, NFR-MNT-5 | 1 |
| NFR-MNT-2 | 3 |
| NFR-MNT-3, NFR-MNT-4 | 8 (applied throughout) |
| NFR-MNT-6 | 3 to 6 |
| NFR-MNT-7 | 1 and 8 |
| NFR-USE-1, NFR-USE-2, NFR-USE-3 | 7 |
| OPT-1 | 4 (server), 7 (UI) |
| A-1 to A-4, A-7, A-9, A-10, A-18, A-25 | 3 |
| A-5, A-6, A-20 to A-24, A-26, A-28 | 4 |
| A-8, A-11 to A-14 | 5 |
| A-15 to A-19 | 6 |
| A-27 | 2 |
| EC-USR-1 to EC-USR-6 | 4 |
| EC-USR-7 | 5 |
| EC-TEN-1, EC-TEN-2, EC-TEN-6, EC-TEN-7, EC-TEN-8 | 4 |
| EC-TEN-3 | 5 |
| EC-TEN-4 | 2 |
| EC-TEN-5 | 6 |
| EC-TPL-1 | 3 |
| EC-TPL-2, EC-TPL-3, EC-TPL-4 | 4 |
| EC-TPL-5 | 5 |
| EC-REP-1 to EC-REP-13 | 3 (rules), 4 (API) |
| EC-BLK-1 to EC-BLK-15 | 6 |
| EC-BLK-16 | 7 |
| EC-REV-1 to EC-REV-11 | 5 |
| EC-AUD-1, EC-AUD-4 | 4 |
| EC-AUD-2 | 2 |
| EC-AUD-3 | 6 |
| EC-UI-1 to EC-UI-6 | 7 |
| DEL-8 | 4 and 5 |
| DEL-13 | every phase |
| DEL-1 to DEL-7, DEL-9 to DEL-12 | 8 (DEL-9: tests written in 3 to 6) |
| DQ-1 to DQ-10 | 8 |
| ASM-1 to ASM-5 | 8 (applied throughout; checked before submitting) |

**Not in any phase,** because they're out of the MVP (REQUIREMENTS.md, MVP scope, "Out"):
- choosing the sort order of the review queue;
- range filters and full-text search;
- skipping a whole file seen before;
- OPT-2 to OPT-5;
- password reset;
- reactivating removed users;
- auditing sign-ins and rate-limiting them;
- archiving after the retention period;
- end-to-end browser tests.
