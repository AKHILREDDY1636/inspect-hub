# InspectHub — Code structure

Where code lives, what each layer may do, and the conventions for naming and tests. The reasons behind the architecture are in [ARCHITECTURE.md](ARCHITECTURE.md), the rules the code enforces in [RULES.md](RULES.md), the schema and SQL in [DATA_MODEL.md](DATA_MODEL.md), and the endpoints in [API.md](API.md).

> **One addition to the requested layout:** `packages/core`. The services and repositories are used by both the API *and* the worker. If they lived in `apps/api`, the worker would have to import from another app, and the bulk import would be tempted to grow its own code path. `packages/core` is the place both apps share. This matches ARCHITECTURE.md §2.

---

## 1. Repository layout

```
.
├── apps/
│   ├── api/                 Express 5: HTTP in, JSON out; also serves the built SPA
│   ├── worker/              pg-boss: job handlers and schedules
│   └── web/                 React SPA (Vite)
├── packages/
│   ├── domain/              Pure business rules, shared by web, api and worker
│   ├── core/                Services (use cases), repositories, the tenant transaction, audit
│   └── db/                  Knex migrations, seeds, the scale-data script
├── docker/
│   └── postgres/init/       01-roles.sh: creates the owner and app roles (DATA_MODEL.md §2)
├── docs/                    REQUIREMENTS, ARCHITECTURE, DATA_MODEL, RULES, API, STRUCTURE
├── ai/                      AI conversation exports and AI_NOTES.md
├── docker-compose.yml       db, api, worker
├── Dockerfile               One image; the api and worker containers use different start commands
├── package.json             npm workspaces, shared scripts
├── vitest.config.js         One Vitest project per workspace (test.projects)
├── eslint.config.js         Includes the import-boundary rules (§1.1)
├── .env.example
└── README.md
```

These are npm workspaces, using JavaScript ES modules and Node 24 LTS. Packages are referenced by name: `@inspecthub/domain`, `@inspecthub/core`, `@inspecthub/db`.

### 1.1 What may import what

```mermaid
flowchart LR
  web["apps/web"] --> domain["packages/domain"]
  api["apps/api"] --> core["packages/core"]
  worker["apps/worker"] --> core
  db["packages/db (seeds)"] --> core
  core --> domain
```

| Rule | Enforced by |
|---|---|
| `packages/domain` imports nothing from the other packages, and nothing from `express`, `knex`, `pg`, `pg-boss` or `react` | ESLint `no-restricted-imports`, scoped to `packages/domain/**` |
| `packages/core` never imports `express` or `react` | ESLint, scoped to `packages/core/**` |
| No package imports from `apps/*` | ESLint |
| `apps/web` imports only `@inspecthub/domain` from the backend side | ESLint, scoped to `apps/web/**` |

---

## 2. `packages/domain`: the business rules

Pure functions and constants, with no I/O. The same code runs in the browser, the API and the worker.

```
packages/domain/src/
├── index.js                  Public exports
├── constants.js              ROLES, STATUSES, AUDIT_ACTIONS, FIELD_TYPES, limits (MAX_ROWS = 10000, …)
├── errors.js                 AppError, ValidationError, ForbiddenError, NotFoundError, ConflictError, each with a code
├── permissions.js            can(actor, action, resource?) → { visible, allowed }; reportListScope(actor)  RULES.md §1
├── statusMachine.js          TRANSITIONS (T1–T11); planTransition, planAssignment, assertVersion        RULES.md §2
├── reason.js                 normalizeReason(raw, requirement): trim, required check, 1,000-character limit
├── reportActions.js          availableActions(actor, report) → the API's allowedActions
├── userRules.js              planRoleChange, planRemoval: no changes to the admin's own account (A-24)
├── templateDefinition.js     validateDefinition(), listFields()                                         RULES.md §3
├── validation/
│   ├── validateAnswers.js    validateAnswers(definition, answers, mode): Zod built from the definition   RULES.md §4
│   └── csv.js                checkCsvHeader, coerceValue (also used for queue filter values), coerceRow   RULES.md §5
└── auditDiff.js              diffAnswers(before, after) → { field: { old, new } }

packages/domain/fixtures/
└── propertyInspection.js     The 60-field template used by tests, the seed and the scale-data script
```

**What makes something a business rule:** it decides whether something is *allowed*, *valid*, or what its *result* is. For example: can this reviewer approve, is this answer valid, which status comes next, what changed. All of those live here, and nowhere else.

---

## 3. Backend layers

```mermaid
flowchart TB
  subgraph api["apps/api"]
    MW["middleware<br/>requestId, logging, helmet, body limits,<br/>session, CSRF header, loadUser"]
    R["routes<br/>parse request (Zod) → call service → present response"]
    EH["errorHandler<br/>typed error → status code + error body"]
  end
  subgraph worker["apps/worker"]
    H["job handlers<br/>parse job data → call service"]
  end
  subgraph core["packages/core"]
    S["services: one function per use case<br/>opens withTenant · applies domain rules · writes audit"]
    REPO["repositories<br/>SQL only · tenantId required · Postgres errors → typed errors"]
  end
  D["packages/domain"]
  DB[("PostgreSQL")]

  MW --> R --> S
  H --> S
  S --> D
  S --> REPO --> DB
  R -. throws .-> EH
```

| Layer | Does | Never does |
|---|---|---|
| **Middleware** (`apps/api/src/middleware`) | Request ID and logging, `helmet`, body size limits, session, the CSRF header check, loading the current user, error handling | Touch business data, other than loading the current user |
| **Routes** (`apps/api/src/routes`) | Parse and validate the *shape* of the request with Zod; call one service function; turn the result into the response body with a presenter | Open transactions, call repositories, decide permissions or statuses |
| **Services** (`packages/core/src/modules/*/service.js`) | One exported function per use case. Opens the tenant transaction, loads data through repositories, asks `domain` what's allowed, writes the change and its audit entry, returns plain objects. | Know about HTTP (`req`, `res`, status codes) or pg-boss jobs, except for enqueuing through `core/jobs` |
| **Repositories** (`packages/core/src/modules/*/repo.js`) | Knex queries. Every function takes `ctx` first and throws if `ctx.tenantId` is missing. Converts column names between snake_case and camelCase. Turns Postgres errors into typed errors. | Make decisions, open or commit transactions |
| **Job handlers** (`apps/worker/src/handlers`) | Parse job data with Zod; call services; let errors go back to pg-boss to retry | Write SQL, or contain import rules |

### 3.1 `apps/api`

```
apps/api/src/
├── server.js                 Reads config, creates knex and pg-boss, calls createApp(), listens
├── app.js                    createApp(deps) → Express app (tests call it directly with Supertest)
├── config.js                 Environment variables parsed with Zod (PORT, DATABASE_URL_APP, SESSION_SECRET, …)
├── middleware/
│   ├── requestContext.js     Request ID, and the pino-http logger
│   ├── session.js            express-session + connect-pg-simple (httpOnly, SameSite=Lax)
│   ├── requireCsrfHeader.js  POST, PUT, PATCH and DELETE need X-Requested-With: InspectHub
│   ├── loadUser.js           Session → withTenant → reload the user → req.actor = { id, tenantId, role }
│   ├── requireAuth.js        No req.actor → 401 UNAUTHENTICATED
│   └── errorHandler.js       AppError → status code + error body; anything else → 500 INTERNAL_ERROR
├── routes/
│   ├── health.routes.js   auth.routes.js   users.routes.js   templates.routes.js
│   ├── reports.routes.js  reviewQueue.routes.js   imports.routes.js   audit.routes.js
│   └── index.js              Mounts everything under /api
├── http/
│   ├── schemas.js            Zod schemas for bodies and query strings (shapes only, not business rules)
│   ├── cursor.js             encodeCursor / decodeCursor (base64url JSON, validated) → 422 INVALID_CURSOR
│   ├── presenters.js         toUserDto, toReportDto (adds allowedActions using domain.can), toImportDto, …
│   └── upload.js             multer: memory storage, 20 MiB limit, the single "file" field
└── static.js                 Serves apps/web/dist, with index.html as the fallback for SPA routes
```

**A typical route:**

```js
// apps/api/src/routes/reports.routes.js
router.put('/:id/answers', async (req, res) => {
  const body = schemas.saveAnswers.parse(req.body);   // shape only: { version, answers, reason? }
  const result = await reports.saveAnswers(deps, req.actor, req.params.id, body);
  res.json({ changed: result.changed, report: toReportDto(result.report, req.actor) });
});
```

A Zod error from `parse` is a `ZodError`, which `errorHandler` turns into `400 MALFORMED_REQUEST` for a malformed body, or `422 VALIDATION_FAILED`. Express 5 passes errors thrown in `async` handlers to `errorHandler`, so routes have no `try`/`catch`.

### 3.2 `packages/core`

```
packages/core/src/
├── index.js                  Exports the services, createKnex and the job names
├── db/
│   ├── knex.js               createKnex(url): pool settings; camelCase conversion of top-level column names only
│   ├── withTenant.js         withTenant(knex, { tenantId, actor, requestId }, (ctx) => …): a transaction +
│   │                         set_config('app.tenant_id', …, true); ctx = { trx, tenantId, actor, requestId }
│   ├── assertTenant.js       Throws if a repository receives no tenantId
│   └── pgErrors.js           23505, 23503, 23514 and 42501 → typed errors (RULES.md §7); added in Phase 4
├── audit/
│   ├── record.js             recordAudit(ctx, entry) and recordAuditMany(ctx, entries)
│   ├── repo.js               Report history, tenant-wide log query
│   └── service.js            list: the admin's tenant-wide audit log (GET /api/audit)
├── jobs/
│   └── queue.js              JOBS = { importProcess, importSweep }; enqueueImport(boss, ids)
└── modules/
    ├── auth/        service.js  (login, loadActor)        repo.js (tenants by code, users by email)
    ├── users/       service.js  (list, directory, add, changeRole, remove)      repo.js
    ├── templates/   service.js  (list, get, getVersion, create, publishVersion) repo.js
    ├── tenants/     service.js  (provision: a tenant and its first admin, for the seed; A-24) repo.js
    ├── reports/     service.js  (create, get, listMine, saveAnswers, submit, sendBack, history) repo.js
    ├── review/      service.js  (queue, assign, decide)   repo.js (the review-queue query, DATA_MODEL.md §8.1;
    │                                                           also the admin's list of every report)
    └── imports/     service.js  (accept, get, list, rows, start, commitChunk, finish, fail, sweep) repo.js
```

**The camelCase conversion is for top-level column names only.** `answers` and `changes` are JSONB whose keys are template field keys, such as `roof_condition`. A naive recursive converter would rename them to `roofCondition` and silently break validation and the field filter.

### 3.3 Where the tenant transaction and the audit entry happen

**Every service function that touches tenant data has the same shape:**

```js
// packages/core/src/modules/reports/service.js
export function saveAnswers({ knex }, actor, reportId, input) {
  const scope = { tenantId: actor.tenantId, actor, requestId: actor.requestId };
  return withTenant(knex, scope, async (ctx) => {                                // ① one transaction, tenant set
    const report = await repo.findById(ctx, reportId);                           //   ctx = { trx, tenantId, actor, requestId }
    const access = can(actor, 'edit', report);                                   // ② domain: see / act
    if (!access.visible) throw new NotFoundError();
    if (!access.allowed) throw new ForbiddenError();
    const plan = planTransition(report, 'edit', actor);                          // ③ domain: status, then version
    assertVersion(report, input.version);
    const reason = plan.reasonRequired ? normalizeReason(input.reason) : null;
    const definition = await templatesRepo.getDefinition(ctx, report.templateVersionId);
    const result = validateAnswers(definition, input.answers, plan.validationMode);
    if (!result.ok) throw new ValidationError(result.errors);
    const changes = diffAnswers(report.answers, result.value);
    if (isEmpty(changes)) return { changed: false, report };                     // nothing written (EC-REP-4)

    const updated = await repo.updateAnswers(ctx, reportId, input.version, result.value);
    if (!updated) throw new ConflictError('VERSION_CONFLICT', { currentVersion: report.version });
    await recordAudit(ctx, {                                                      // ④ audit, same transaction
      entityType: 'report', entityId: reportId, action: plan.auditAction, changes, reason,
    });                                                                           //   tenant, actor, requestId come from ctx
    return { changed: true, report: updated };
  });                                                                             // ⑤ commit, or roll back on any throw
}
```

| Concern | Where it happens | Why there |
|---|---|---|
| **The transaction boundary** | The service function: exactly one `withTenant` per use case | One use case is one atomic unit (NFR-REL-5). Routes and handlers can't forget to open one, and repositories can't commit early. |
| **Setting the tenant (RLS)** | `withTenant`, using `SET LOCAL` | The setting disappears at commit or rollback, so it can't leak through the connection pool (DATA_MODEL.md §3) |
| **Business rules** | Calls into `packages/domain` | One definition, shared with the browser and unit-tested without a database |
| **Concurrency guards** | Repository `UPDATE … WHERE version = … AND status = …`; 0 rows means a typed conflict | Conditions in one statement can't race (DATA_MODEL.md §8) |
| **The audit entry** | `recordAudit(ctx, …)`, called explicitly by the service, inside the transaction | The service knows the actor, the reason and the old and new values, and the entry commits or rolls back with the change (EC-AUD-1). It isn't hidden in middleware or ORM hooks, so every audited use case visibly records it, and each one has a test asserting its entry. |

**Two exceptions** run outside `withTenant`, and both are deliberate:
- `auth.login` step 1 reads `tenants` by organisation code (DATA_MODEL.md §4).
- The worker's sweep lists `tenants`, then runs `withTenant` once per tenant.

**Services don't call each other's exported functions,** because each would open its own transaction. When two modules take part in one use case, the service uses the other module's *repository* inside its own `trx`. For example, `reports.saveAnswers` reads the definition through `templates/repo.js`.

---

## 4. `apps/worker`: job handlers

```
apps/worker/src/
├── index.js                     Starts pg-boss (migrate: false), registers handlers and schedules, stops cleanly on SIGTERM
├── config.js                    Environment variables parsed with Zod
└── handlers/
    ├── importProcess.js         'import.process'           processes one import, chunk by chunk
    ├── importFail.js            'import.fail'              dead letters of import.process: mark the import failed
    └── importSweep.js           'import.sweep'             every minute: re-enqueue imports stuck in queued
```

| Job | Payload | Triggered by | Retries |
|---|---|---|---|
| `import.process` | `{ tenantId, importId }`, with `singletonKey = importId`; policy `exclusive`, so one job per import waits or runs at a time | `POST /api/imports`, and the sweep | 3, with exponential backoff. A job whose worker stops sending heartbeats for 30 s, or that runs 10 minutes, is failed and retried. When retries run out it moves to `import.fail`. |
| `import.fail` | the dead-lettered job: its `data`, and the last error in `sourceOutput` | pg-boss, when an `import.process` job has used up its retries | 5, with exponential backoff |
| `import.sweep` | none | pg-boss schedule, `* * * * *` (every minute) | none; the next run picks it up |

**`import.process`, step by step.** Each numbered step is a service call; the handler only coordinates them.

1. **`imports.start`.** Load the import (in `withTenant`, in the job's tenant). If it's already `completed` or `failed`, or not in that tenant, stop: running a finished job again is harmless. Otherwise set it to `running` and return the file, the pinned definition, and the row numbers that already have a result (EC-BLK-11).
2. **Read** the whole file with `readCsv` from `core`, the reader the API used at upload. **Plan** every row with `planImportRows` from `domain`: parse errors, later duplicate references (EC-BLK-7), then `coerceRow` and `validateAnswers(…, 'submit')`. Rows that already have a result are left out.
3. **For each chunk of 500 rows,** call **`imports.commitChunk`**. That's one transaction: lock the import, insert the reports with `ON CONFLICT DO NOTHING`, their audit entries through `recordAuditMany`, and the row results, then recompute the progress (DATA_MODEL.md §8.4).
4. **`imports.finish`.** Mark the import `completed` and write `import.completed`, in one transaction.
5. **On an error,** rethrow it, so pg-boss retries with backoff. When the retries run out, pg-boss moves the job to the **`import.fail`** dead-letter queue, whose handler calls **`imports.fail`**: the import becomes `failed` and `import.failed` is written (EC-BLK-13). The dead-letter queue also catches a worker that died, whose job expired or lost its heartbeat, where no code of the failed run could have reacted. The import gets a fixed message fit to show the uploader; the actual error, which can hold SQL, goes only to the worker's log.

Rows that were already committed are never processed again, and the unique `reference` makes even an overlapping run harmless (EC-BLK-12).

**The uploader's current status is not checked again.** The import finishes even if the uploader is removed while it runs (EC-BLK-15).

---

## 5. `apps/web`: the frontend

```
apps/web/src/
├── main.jsx                     React root: QueryClientProvider, RouterProvider
├── routes.jsx                   Routes; a RequireRole wrapper for each role's area
├── api/
│   ├── client.js                fetch wrapper (§5.2)
│   ├── api.js                   the app's client and query client, wired to sign-in and 403 handling
│   ├── queryClient.js           TanStack Query defaults (§5.4)
│   ├── queryKeys.js             Every query key, from one factory
│   └── cursorPages.js           Infinite-query options for cursor lists, and allItems across pages
├── hooks/                       One file per resource: queries and mutations
│   ├── useAuth.js      useUsers.js      useTemplates.js
│   ├── useReports.js   useReviewQueue.js   useImports.js   useAuditLog.js
│   └── useUrlFilters.js         A list's applied filters, kept in the address (queue, audit log)
├── pages/
│   ├── LoginPage.jsx
│   ├── ReportPage.jsx           Shared by every role: the form plus the actions in allowedActions
│   ├── inspector/   MyReportsPage.jsx  NewReportPage.jsx  ImportUploadPage.jsx  ImportsPage.jsx  ImportDetailPage.jsx
│   ├── reviewer/    ReviewQueuePage.jsx
│   └── admin/       UsersPage.jsx  AuditLogPage.jsx   (they also use ReviewQueuePage and ImportsPage)
├── components/
│   ├── layout/      AppShell.jsx (navigation by role), RequireRole.jsx
│   ├── form/        TemplateForm.jsx, FieldInput.jsx, fields/{Text,Number,Date,Select,YesNo}Field.jsx, toAnswers.js
│   ├── state/       QueryState.jsx, ErrorMessage.jsx, StaleIndicator.jsx, EmptyState.jsx
│   ├── dialogs/     ReasonDialog.jsx, ConflictDialog.jsx
│   └── common/      StatusBadge.jsx, LoadMoreButton.jsx, ReportFilters.jsx, HistoryList.jsx,
│                    ReportActions.jsx (assign, decide, send back), AssignControl.jsx (queue rows and report page)
└── styles.css                   Plain CSS; no component library
```

### 5.1 Pages by role

| Role | Pages | Main endpoints |
|---|---|---|
| Everyone | Login; Report (`/reports/:id`) with its history | `auth/*`, `reports/:id`, `reports/:id/history`, `templates/:id/versions/:v` |
| Inspector | My reports; New report (choose a template); Upload CSV; My imports; Import detail (progress, summary, failed rows) | `reports/mine`, `reports`, `reports/:id/answers`, `…/submit`, `…/send-back`, `imports*` |
| Reviewer | Review queue (filters, "Assign to me", "Load more") | `review-queue`, `reports/:id/assign`, `…/decision` |
| Admin | Users (add, change role, remove); Review queue, with "Assign to…"; Audit log; Imports | `users*`, `review-queue`, `audit`, `imports*` |

`RequireRole` and the navigation only hide what a role can't use; the server always decides. The Report page has no per-role logic of its own. It renders the buttons listed in the report's `allowedActions`, which the server computes with the same `can()` it enforces.

### 5.2 The API client

`api/client.js` is about 50 lines around `fetch`:
- It always sends `credentials: 'same-origin'`, `Content-Type: application/json` and `X-Requested-With: InspectHub`.
- It parses JSON. On any non-2xx response it throws `ApiError { status, code, message, details, requestId }`, so components switch on `error.code` (RULES.md §7).
- `upload(path, formData)` does the same for the CSV upload, leaving out the JSON content type.
- **On `401`:** clear the query cache and go to `/login?expired=1`, which shows "Your session has ended" (EC-USR-1).
- **On `403`:** refetch `me`, so the navigation reflects a role change (EC-USR-2), and pass the error on.

### 5.3 Queries and mutations

| Hook | Kind | Key | Refresh |
|---|---|---|---|
| `useMe` | query | `['me']` | When the window regains focus; after any `403` |
| `useReport(id)` | query | `['report', id]` | `staleTime` 10 s; on focus |
| `useTemplateVersion(id, v)` | query | `['templateVersion', id, v]` | `staleTime: Infinity`, because a version never changes |
| `useReportHistory(id)` | query | `['report', id, 'history']` | Invalidated after any change to the report |
| `useMyReports(filters)` | infinite query | `['reports', 'mine', filters]` | On focus |
| `useReviewQueue(filters)` | infinite query | `['reviewQueue', filters]` | `refetchInterval` 15 s, and on focus |
| `useImport(id)` | query | `['import', id]` | `refetchInterval` 1.5 s while `queued` or `running`, then off |
| `useImportRows(id, outcome)` | infinite query | `['import', id, 'rows', outcome]` | Fetched once the import has finished |
| `useAuditLog(filters)` | infinite query | `['audit', filters]` | On focus |
| `useSaveAnswers`, `useSubmit`, `useAssign`, `useDecide`, `useSendBack` | mutations | n/a | **On success:** put the returned report into `['report', id]`, and invalidate `['reviewQueue']`, `['reports','mine']` and `['report', id, 'history']`. **On `409`:** invalidate `['report', id]` |
| `useUpload` | mutation | n/a | On success: navigate to the import's page, where `useImport` starts polling |
| `useAddUser`, `useChangeRole`, `useRemoveUser` | mutations | n/a | Invalidate `['users']` |

Lists that use a cursor use `useInfiniteQuery`, with `getNextPageParam: (page) => page.nextCursor`, and show a "Load more" button. Changing a filter changes the query key, so paging starts over automatically. A cursor is never reused with different filters (API.md §7).

### 5.4 How data stays fresh

`queryClient.js` sets these defaults:
- `staleTime: 10_000`
- `refetchOnWindowFocus: true`
- queries retry once, and never on a `4xx`
- mutations don't retry

| Situation | What happens |
|---|---|
| Another user changes something | Lists poll (the review queue every 15 s) or refetch on focus. The report page refetches on focus. |
| The user's own change | The mutation's response updates the cache straight away; related lists are invalidated |
| A long import | The import page polls every 1.5 s until it finishes, and keeps working through a reload (EC-UI-6) |
| A report that changes while the user is editing it | `TemplateForm` keeps its own state. A refetch never overwrites unsaved edits. If the refetched `version` is newer while the form has unsaved changes, a banner says "This report was changed by someone else" with a **Reload** button. Saving anyway gets `409 VERSION_CONFLICT`, which opens `ConflictDialog` (EC-UI-2). |

### 5.5 The shared form, built from the template

`TemplateForm` takes `{ definition, value, mode, readOnly, serverErrors, onChange }`. It renders each section as a fieldset, and each field with `FieldInput`, which chooses the input for the field's type:

| Type | Input | Converted to an answer by `toAnswers.js` |
|---|---|---|
| `text` | `<textarea>` with `maxLength` | trimmed string; empty means no value |
| `number` | `<input type="number">` with `min` and `max` | `Number(value)`; empty means no value. Something that isn't a number stays a string, so validation reports `INVALID_TYPE`. |
| `date` | `<input type="date">` with `min` and `max` | `YYYY-MM-DD` string |
| `select` | `<select>`, with an empty first option | option string |
| `yesno` | two radio buttons, plus a "Clear" link | `true`, `false`, or no value |

- **Validation in the browser:** on blur and before saving, the form runs `validateAnswers(definition, toAnswers(state), mode)` from `@inspecthub/domain`. That's the exact function the API runs. Draft mode applies while editing; submit mode applies before Submit is enabled.
- **Errors from the server:** `serverErrors` from a `422` are shown under their fields with the same messages, and the first invalid field gets focus (EC-UI-3).
- **Old reports:** a report on an older template version is rendered from *its* version's definition (EC-TPL-4).
- **Read-only:** for reviewers and admins, and for locked statuses, it renders the same fields as text.
- **Reasons:** `ReasonDialog` asks for a reason when one is required: saving a `submitted` report, approving, rejecting. The send-back dialog makes it optional.

### 5.6 Loading, error, empty and stale components

| Component | Shows |
|---|---|
| `QueryState` | Wraps any query: a loading state on first load, `ErrorMessage` on error, `EmptyState` when the list is empty (EC-REV-11), otherwise its children |
| `ErrorMessage` | The error's `message`, a **Retry** button (`refetch`), and the request ID in small text, for support (EC-UI-1) |
| `StaleIndicator` | "Updated 20 s ago", from `dataUpdatedAt`; "Refreshing…" while `isFetching`; "Showing saved data, refresh failed" when a background refetch fails (FR-UI-3) |
| Buttons for mutations | Disabled, with a spinner, while `isPending`. Stops double submits (EC-UI-4). |
| `ConflictDialog` | For `409`s: what happened, and a **Reload** button. Unsaved values stay visible until the user chooses. |

---

## 6. `packages/db`

```
packages/db/
├── knexfile.js                  Uses DATABASE_URL_OWNER: everything in this package runs as the owner role
├── migrations/
│   ├── 20261212090000_helpers.js                  app_current_tenant(), the audit trigger function
│   ├── 20261212090100_tenants_users_sessions.js
│   ├── 20261212090200_templates.js
│   ├── 20261212090300_imports_and_reports.js       imports, import_files, reports, import_row_results
│   ├── 20261212090400_audit_log.js                 append-only table, two indexes, triggers (not partitioned)
│   ├── 20261212090500_rls_and_grants.js            policies, FORCE RLS, grants to inspecthub_app
│   ├── 20261213090000_reports_created_at_index.js  R10, for the admin's queue view
│   ├── 20261213090100_audit_log_seq.js             audit_log.seq: a stable order within a transaction
│   └── 20261214090000_import_file_hash.js          imports.file_sha256: one import per identical file
├── src/
│   ├── setup.js                                   npm run db:setup: migrate:latest → pg-boss schema and queues → grants → seed
│   ├── pgboss.js                                  Starts pg-boss as the owner, creates the queues, grants inspecthub_app
│   └── seed.js                                    Under an advisory lock, in two steps. 1: one transaction, no-op if the demo
│                                                  tenants exist: 2 tenants × (admin, inspector, reviewer); the 60-field
│                                                  template v1 and v2. 2: seven reports per tenant in every status, each in
│                                                  transactions of its own (distinct timestamps), only for a tenant with no
│                                                  reports. A failure in step 2 needs docker compose down -v to reseed.
│                                                  Passwords in README.md.
└── scripts/
    ├── generate-scale-data.sql                    200k reports in one tenant and their audit entries, for EXPLAIN only; never in seeds
    └── explain-queries.js                         EXPLAIN (ANALYZE, BUFFERS) of the services' own SQL → docs/perf/explain.md
```

**The seed uses the `core` services, not raw inserts.** Demo data then goes through the same validation and audit as real data, and the seed doubles as a smoke test of the services.

**`db:setup` is what the one-shot `migrate` container runs,** before the `api` and `worker` containers start (`depends_on` with `condition: service_completed_successfully`). Every step can be run again safely: Knex skips migrations already applied, pg-boss skips its own, the grants are idempotent, and the seed does nothing if the demo tenants exist.

---

## 7. Naming conventions

| Thing | Convention | Example |
|---|---|---|
| JavaScript modules | camelCase file names; one module's service and repository in its folder | `modules/reports/service.js` |
| React components | PascalCase `.jsx`, one component per file | `TemplateForm.jsx` |
| Hooks | `use` + resource | `useReviewQueue.js` |
| Route files | `<resource>.routes.js` | `reviewQueue.routes.js` |
| HTTP paths | Plural nouns in kebab-case; actions as sub-resources | `/api/review-queue`, `/api/reports/:id/send-back` |
| JSON and JavaScript | camelCase | `submittedAt`, `templateVersion` |
| Database | snake_case tables (plural) and columns | `import_row_results.row_number` |
| Template keys | snake_case, `^[a-z][a-z0-9_]*$` | `roof_condition` |
| Audit actions | `entity.past_tense` in snake_case | `report.sent_back` |
| Error codes | UPPER_SNAKE | `VERSION_CONFLICT` |
| Job names | `entity.verb`, in kebab-case | `import.process`, `import.sweep` |
| Environment variables | UPPER_SNAKE | `DATABASE_URL_APP`, `DATABASE_URL_OWNER`, `SESSION_SECRET` |
| Migrations | Knex timestamp prefix + what they do | `20261212090300_imports_and_reports.js` |
| Commits | Conventional Commits | `feat(reports): save answers with version check` |

---

## 8. Testing conventions

| Level | Where | What | Database |
|---|---|---|---|
| **Unit** | `packages/domain/src/**/*.test.js`, next to the code | Permissions (every role × action × status), the status machine (every transition), definition validation, `validateAnswers` in both modes, `coerceRow`, `diffAnswers`. Mostly tests driven by tables of cases (`it.each`). | none |
| **Service / integration** | `packages/core/test/**/*.test.js` | Transactions, the audit entry each use case writes, conditional updates, RLS and grants, idempotent imports, concurrency | real Postgres |
| **API** | `apps/api/test/**/*.test.js` | Status codes and response bodies, authentication and sessions, the CSRF header, tenant isolation over HTTP, uploads | real Postgres, through `createApp(deps)` and Supertest |
| **Worker** | `apps/worker/test/**/*.test.js` | `import.process` end to end: a crash after chunk N followed by a retry, two runs at once, a re-upload | real Postgres |

**The rules:**

- **No mocking the database.** The rules that matter live in transactions, constraints and RLS, so tests run against a real Postgres: the `db-test` service in Docker Compose, and a service container in CI.
- **A fresh database per run.** Global setup drops and recreates the test database, then runs the migrations as the owner, so tests start from a known schema. Tests then connect as `inspecthub_app`, as production does.
- **Each test makes its own tenant,** through `test/factories.js` (`createTenant`, `createUser(tenant, role)`, `createTemplate(tenant, { fields: 60 })`, `createReport(tenant, { status })`). Tests never share or clean up rows. The audit log can't be deleted from anyway, and separate tenants also prove that isolation works.
- **Test names cite IDs** from REQUIREMENTS.md, so the checklist there can be traced to tests:

  ```js
  it('rejects an edit after submission without a reason (EC-REP-3)', …)
  it('lets exactly one of two concurrent self-assigns win (EC-REV-1)', …)
  ```

- **Concurrency tests** start both operations on separate pooled connections, release them together with `Promise.all`, then assert on the database: one winner, one audit entry.
- **Every audited use case has a test** that checks the action, actor, changes and reason, and that a failing request wrote nothing.
- **Failures are injected through dependencies,** not by patching modules. For example, `importProcess` takes `{ afterChunk }` so a test can throw after chunk 3.

**Commands:**

| Command | Runs |
|---|---|
| `npm test` | Everything (Vitest workspace) |
| `npm run test:unit` | `packages/domain` and the web app's plain modules; no database needed |
| `npm run lint` | ESLint, including the import boundaries |

CI (GitHub Actions) runs `npm run lint` and `npm test` against a Postgres service container on every push.
