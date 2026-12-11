# CLAUDE.md — InspectHub

Rules for every session in this repository. The design documents in `docs/` are the specification. When this file and a document disagree, stop and ask.

| Read before | Document |
|---|---|
| Any work | `docs/BUILD_PLAN.md` (which phase we're in, its tasks, tests, "done when" check and commit messages) |
| Scope questions | `docs/REQUIREMENTS.md` (MVP scope, assumptions A-*, edge cases EC-*) |
| Schema, SQL, RLS | `docs/DATA_MODEL.md` |
| Permissions, statuses, validation, CSV, audit events, error codes | `docs/RULES.md` |
| Endpoints | `docs/API.md` |
| Where code goes, naming, tests | `docs/STRUCTURE.md` |

## Stack

These are fixed. Don't add, swap or upgrade libraries without asking.

- **Language:** JavaScript (ES modules), Node 24 LTS, npm workspaces.
- **API:** Express 5, express-session with connect-pg-simple, helmet, multer, pino-http, argon2.
- **Database:** PostgreSQL 17, Knex (migrations, seeds, queries).
- **Jobs:** pg-boss.
- **Validation:** Zod.
- **CSV parsing:** csv-parse.
- **Web:** React (JavaScript) with Vite, React Router, TanStack Query; plain CSS.
- **Tooling:** Vitest and Supertest; ESLint and Prettier; Docker Compose; GitHub Actions.

**Use these standard libraries for solved problems** (auth, sessions, validation, CSV parsing, job queues, migrations, logging). Never hand-roll a replacement.

## Structure

```
apps/api        Express: middleware, routes, http/ (schemas, cursor, presenters)
apps/worker     pg-boss job handlers and schedules
apps/web        React SPA
packages/domain Pure business rules, shared by web, api and worker
packages/core   Services, repositories, withTenant, audit, job names
packages/db     Migrations, seeds, scale-data script
```

Imports flow `web → domain`, and `api | worker | db seeds → core → domain`. ESLint enforces this; never disable that rule.

## Code rules

1. **Business rules live only in `packages/domain`.** This covers permissions, status transitions, validation, CSV value conversion, audit diffs and reasons.
   - `domain` does no I/O, and imports no Express, Knex, `pg`, pg-boss or React.
   - Routes, repositories, job handlers and React components never decide what's *allowed* or *valid*. They call `domain`.
2. **Every database operation runs in a tenant transaction, with `ctx` passed explicitly.**
   - Each service function opens exactly one `withTenant(knex, tenantId, …)`, which sets `app.tenant_id` with `SET LOCAL`. Inside it builds `ctx = { trx, tenantId, actor, requestId }`, and passes `ctx` explicitly to every repository and `recordAudit` call.
   - No globals, no AsyncLocalStorage, and no module-level `trx`.
   - Repositories take `ctx` first, and throw if `ctx.tenantId` is missing.
   - Routes and handlers never open transactions; repositories never commit.
   - The only code allowed outside `withTenant` is sign-in step 1 (finding the tenant by organisation code) and the worker's loop over tenants.
3. **The audit entry is written in the same transaction as the change.** The service calls `recordAudit(ctx, …)` explicitly, before the transaction commits.
   - Never write audit entries in middleware, ORM hooks, after the commit, or through a queue.
   - Requests that fail and saves that change nothing write no audit entry.
4. **Concurrency is handled by conditional updates:** `UPDATE … WHERE version = $v AND status = …`, where 0 rows means a typed conflict. No read-then-write without that condition. Every write to a report increases `version`.
5. **Lists use keyset pagination:** an opaque cursor, `limit + 1` rows, a tie-breaker on `id`, and `timestamptz(3)` for the sort keys. Never use `OFFSET` or `COUNT(*)` in list endpoints.
6. **There is one error shape:** `{ error: { code, message, details?, requestId } }`, using the codes in `docs/RULES.md` §7.
   - Throw the typed errors from `domain/errors.js`; `errorHandler` maps them to responses.
   - Never send a stack trace or SQL to the client.
   - No silent `catch`.
7. **SQL is always parameterised through Knex bindings.** Never put user input or field keys into SQL text.
   - JSONB keys are template field keys. Convert only **top-level** column names between snake_case and camelCase.
8. **Database changes go in a new migration.** Never edit a migration that has already been committed.
9. **No secrets in the repository.**
   - Configuration comes from environment variables, parsed with Zod in `config.js`.
   - Only `.env.example` is committed.
   - Never print, log or commit passwords, session secrets or tokens.
   - Before anything goes into `ai/`, remove secrets and personal data.
10. **Match the existing code and the naming conventions** in `docs/STRUCTURE.md` §7. No dead code, no copy-pasted code, no commented-out blocks, no TODOs without a matching item in BUILD_PLAN.md.

## Workflow

1. **One phase at a time,** in the order of `docs/BUILD_PLAN.md`. Never start the next phase, or work from it, without being asked.
2. **Plan first, then wait.** At the start of a phase, post a short plan:
   - the files to create or change;
   - the tests, by EC or requirement ID;
   - anything in the documents that looks wrong or ambiguous.

   Then **stop and wait for "go"**. Don't write code before that.
3. **Build** in small steps, with tests written alongside the code. Test names cite their IDs, e.g. `it('… (EC-REV-1)')`.
4. **Verify before reporting done:**
   - run `npm run lint` and `npm test`, and the phase's "done when" check from BUILD_PLAN.md;
   - report the real results, quoting the output of anything that failed.

   Don't call something done that hasn't been run.
5. **Never weaken a test to make it pass.**
   - No `.skip` or `.only`, no deleting tests, no looser assertions, no changing expected codes or values, no larger timeouts to hide a race, no mocking around the database.
   - If a test looks wrong, explain why, and ask before changing it.
6. **Commit** using the phase's planned commit messages, in Conventional Commits style.
   - Commit by logical step, not one large commit.
   - Run lint and tests before each commit. Never use `--no-verify`.
   - Stage files by name, not `git add -A`. Check that no `.env` or secrets are staged.
7. **Never push,** and never create, change or delete remotes or branches on GitHub. The user pushes.
8. **When the implementation has to differ from a document,** stop and ask. Once agreed, update that document in the same commit as the code.

## Corrections log

When the user corrects you (wrong code, a wrong assumption, a rule broken, a suboptimal approach, a test weakened), immediately **append one line** to `ai/AI_NOTES_LOG.md`. Create the file if it's missing. This log feeds `ai/AI_NOTES.md`, which the brief grades.

```
- YYYY-MM-DD · Phase N · What I did: … · Correction: … · Why it matters: …
```

Only append. Never edit or delete earlier lines. Keep each line factual, and free of secrets and personal data.
