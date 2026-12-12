# InspectHub — Data model

The PostgreSQL schema: tables, constraints, indexes, database roles, row-level security, audit partitioning, and the SQL behind the operations that must be correct under concurrency. IDs such as `A-21` or `EC-REV-1` refer to [REQUIREMENTS.md](REQUIREMENTS.md). The components and technology choices are in [ARCHITECTURE.md](ARCHITECTURE.md).

> **Scope.** Postgres **row-level security (RLS)** is in the MVP. **Monthly partitioning of the audit log is not:** the MVP uses a plain `audit_log` table with the same indexes and the same append-only protections. Partitioning is the documented next step (§5.7).

Target: PostgreSQL 17. Nothing here needs a version newer than 13, and no extensions are used.

---

## 1. Conventions

| Convention | Why |
|---|---|
| `uuid` primary keys (`gen_random_uuid()`) | IDs can't be guessed or enumerated, and can be generated before insert |
| `timestamptz(3)` (millisecond precision) | JavaScript `Date` holds milliseconds. With the default microsecond precision, a keyset cursor read into a `Date` loses precision and pages can skip or repeat rows. |
| `text` with a `CHECK` constraint instead of enum types | Adding a value is one `ALTER TABLE`; enum changes are awkward inside transactions |
| Every table holding tenant data has `tenant_id uuid NOT NULL` | It's the column the RLS policies and every index start from |
| Parent tables have `UNIQUE (tenant_id, id)`, and children reference `(tenant_id, x_id)` | Composite foreign keys make a reference to another tenant's row impossible (EC-TEN-2) |
| No `ON DELETE CASCADE`, and no `DELETE` grant on business tables | Nothing is deleted: users are deactivated (A-21), reports are never deleted (A-6) |
| Emails stored lower-case (`CHECK (email = lower(email))`) | `UNIQUE (tenant_id, email)` then works without the `citext` extension |
| Every write to a report sets `version = version + 1` | One version counter covers edits *and* status changes, so an edit based on stale data always fails (EC-REP-2) |

---

## 2. Database roles

There are three roles. Only the bootstrap superuser can bypass RLS, and the application never connects as it.

| Role | Login | Used by | Owns | Can bypass RLS |
|---|---|---|---|---|
| `postgres` (superuser) | yes | The Docker init script only: creates the other roles and the database | n/a | yes (superuser) |
| `inspecthub_owner` | yes | The one-shot `migrate` service only: Knex migrations, pg-boss schema setup, the seed | All tables and functions, and the `pgboss` schema | **no** (`NOBYPASSRLS`, and every tenant table has `FORCE ROW LEVEL SECURITY`) |
| `inspecthub_app` | yes | The API and the worker | Nothing: it gets only the grants below, and no DDL rights anywhere | **no** (`NOBYPASSRLS`, not a table owner) |

```sql
-- docker/postgres/init/01-roles.sh runs this with psql as the superuser, once, when the volume is first
-- created. The passwords come from environment variables via psql -v owner_password=… -v app_password=…
CREATE ROLE inspecthub_owner LOGIN PASSWORD :'owner_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE inspecthub_app LOGIN PASSWORD :'app_password'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOINHERIT;

CREATE DATABASE inspecthub OWNER inspecthub_owner;
\connect inspecthub

-- From PG15 the public schema belongs to the database owner, and PUBLIC can't create in it.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO inspecthub_app;

```

The app gets two connection strings:
- `DATABASE_URL_OWNER` is used only by the one-shot `migrate` container (`npm run db:setup`), which runs before the API and the worker start. The long-running containers never receive the owner's password.
- `DATABASE_URL_APP` is used by the API and the worker.

### The pg-boss schema

The app role has no `CREATE` right on the database. pg-boss's own `CREATE SCHEMA IF NOT EXISTS pgboss` fails for it even when the schema already exists, because Postgres checks the database-level right first. So:

- **`db:setup` creates and upgrades `pgboss` as the owner.** It starts pg-boss once with its migrations on, creates the queues, then stops it.
- **The API and the worker start pg-boss with `migrate: false` and `reindex: false`.** They never run DDL. Checked against pg-boss 12.41: with `migrate: false`, `start()` only checks that the installed schema is current, and skips the background index builder. Besides creating a queue, the one other runtime DDL is maintenance's `REINDEX INDEX CONCURRENTLY` of bloated job indexes, which needs ownership; with `reindex: false`, maintenance still reports the bloat as a warning. The options live in one place, `APP_ROLE_BOSS_OPTIONS` in `packages/core/src/jobs/queue.js`.
- **The app role gets only what it needs to send, fetch and complete jobs.** The schema holds job IDs and payloads (`{ tenantId, importId }`), never answers or personal data.

```sql
-- In db:setup, as the owner, after pg-boss has created or upgraded its schema:
GRANT USAGE ON SCHEMA pgboss TO inspecthub_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO inspecthub_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA pgboss TO inspecthub_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO inspecthub_app;
-- Tables a later pg-boss upgrade adds (it runs as the owner) are granted automatically:
ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO inspecthub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
  GRANT USAGE, SELECT ON SEQUENCES TO inspecthub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE inspecthub_owner IN SCHEMA pgboss
  GRANT EXECUTE ON FUNCTIONS TO inspecthub_app;
```

Queues are created only in `db:setup`, and the application never creates one at runtime. Their options live in `QUEUE_OPTIONS` (`packages/core/src/jobs/queue.js`); a later setup updates an existing queue's options, but a queue's policy can't change once it exists, so `db:setup` stops with a message to recreate the local database (`docker compose down -v`) when it finds an older one. A plain queue is only a row in `pgboss.queue`, but a partitioned one creates a table, and keeping queue creation in one place keeps the app role's rights simple. Creating an existing queue does nothing, so `db:setup` stays safe to run again.

### Table grants (in the migrations, run as the owner)

```sql
GRANT SELECT                         ON tenants            TO inspecthub_app;  -- tenants are created only by the seed
GRANT SELECT, INSERT, UPDATE         ON users              TO inspecthub_app;  -- "remove" means deactivate
GRANT SELECT, INSERT, UPDATE         ON templates          TO inspecthub_app;  -- updates only latest_version and updated_at
GRANT SELECT, INSERT                 ON template_versions  TO inspecthub_app;  -- a version is never changed
GRANT SELECT, INSERT, UPDATE         ON reports            TO inspecthub_app;
GRANT SELECT, INSERT, UPDATE         ON imports            TO inspecthub_app;
GRANT SELECT, INSERT                 ON import_files       TO inspecthub_app;
GRANT SELECT, INSERT                 ON import_row_results TO inspecthub_app;
GRANT SELECT, INSERT                 ON audit_log          TO inspecthub_app;  -- insert-only: no UPDATE, DELETE or TRUNCATE
GRANT SELECT, INSERT, UPDATE, DELETE ON session            TO inspecthub_app;  -- connect-pg-simple prunes expired sessions
```

---

## 3. Tenant context and row-level security

### How the tenant is set

Every database call the API or the worker makes runs inside a transaction opened by one helper:

```js
// packages/core/src/db/withTenant.js
export function withTenant(knex, { tenantId, actor = null, requestId = null }, work) {
  return knex.transaction(async (trx) => {
    // is_local = true is SET LOCAL: the value disappears at COMMIT or ROLLBACK,
    // so it can never leak to the next request through the connection pool.
    await trx.raw("select set_config('app.tenant_id', ?, true)", [tenantId]);
    // Services pass ctx explicitly to every repository and to recordAudit.
    return work(Object.freeze({ trx, tenantId, actor, requestId }));
  });
}
```

The policies read that setting through one function:

```sql
CREATE FUNCTION app_current_tenant() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid $$;
```

`NULLIF(…, '')` matters. Once `SET LOCAL` has been used on a pooled connection and the transaction has ended, the setting reads as `''` rather than `NULL`, and `''::uuid` would raise an error. With `NULLIF` it becomes `NULL`, so `tenant_id = NULL` matches nothing: **missing tenant context fails closed**. Reads return no rows, and writes are rejected by `WITH CHECK` (EC-TEN-4).

### Policies

There's one policy per table holding tenant data, all with the same shape:

```sql
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports FORCE ROW LEVEL SECURITY;   -- also applies to the owner (migrations and seed)
CREATE POLICY tenant_isolation ON reports
  USING      (tenant_id = app_current_tenant())
  WITH CHECK (tenant_id = app_current_tenant());
```

| Table | RLS | Why |
|---|---|---|
| `users`, `templates`, `template_versions`, `reports`, `imports`, `import_files`, `import_row_results`, `audit_log` | **yes**, `tenant_isolation` | They hold tenant data |
| `tenants` | no; the app role can only `SELECT` | Needed at sign-in before any tenant is known (section 4). It holds only `id`, `code` and `name`. |
| `session` | no | Read *to find out* the tenant. Session IDs are random, 256-bit secrets. |
| `pgboss.*` | no | Job metadata only; the worker sets the tenant from the job payload before touching data (EC-TEN-5) |

Queries still include `tenant_id = $1` explicitly. The indexes need it, and it documents intent. RLS is the guard that holds even when a query forgets it.

**Permissions within a tenant stay in the application,** in the domain permission table, not in RLS: an inspector sees only their own reports, a reviewer never sees drafts. That keeps role rules in one testable place. RLS answers only one question: *which tenant?*

**Cross-tenant work** never bypasses RLS. The worker's sweep for stuck imports loops over `tenants` (which is readable) and runs `withTenant` for each, about 50 small queries a minute.

---

## 4. Signing in before the tenant is known

Sign-in asks for an organisation code, an email and a password (A-20). The organisation code is what identifies the tenant, so the lookup takes two steps, and only the first runs without tenant context:

```sql
-- Step 1: no tenant context. tenants is the only table readable this way.
SELECT id FROM tenants WHERE code = $1;

-- Step 2: inside withTenant(tenantId), so RLS applies.
SELECT id, password_hash, role, active
FROM users
WHERE tenant_id = $1 AND email = lower($2);
```

- **Unknown code, unknown email, wrong password, inactive user:** all return the same error. When there's no user to check against, the service still runs `argon2.verify` against a fixed dummy hash, so response times don't reveal which accounts exist (EC-USR-5).
- **On success:** the session gets a new ID, and stores `{ userId, tenantId }`.
- **On every later request:** the API reads the session, opens `withTenant(session.tenantId)`, and reloads the user (`SELECT … FROM users WHERE id = $1 AND active`). No row means `401` and the session is destroyed (EC-USR-1). The role always comes from this fresh row, never from the session (EC-USR-2).

**If sign-in had to work with an email alone** (no organisation code), I'd add one narrow `SECURITY DEFINER` function, `auth_find_accounts(email)`, owned by a dedicated `NOLOGIN BYPASSRLS` role. It would return only `(tenant_id, tenant_name)` for that email, so the UI could ask "which organisation?". It would be the only path that crosses tenants, and it would be unit-tested. That's not needed with organisation codes.

---

## 5. Tables

### 5.1 `tenants`

```sql
CREATE TABLE tenants (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code        text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9-]{1,31}$'),
  name        text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  created_at  timestamptz(3) NOT NULL DEFAULT now()
);
```

### 5.2 `users`

```sql
CREATE TABLE users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  email           text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 320),
  display_name    text NOT NULL CHECK (length(display_name) BETWEEN 1 AND 200),
  password_hash   text NOT NULL,                          -- argon2id encoded string
  role            text NOT NULL CHECK (role IN ('admin', 'inspector', 'reviewer')),
  active          boolean NOT NULL DEFAULT true,
  deactivated_at  timestamptz(3),
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  updated_at      timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),                                 -- target of composite foreign keys
  UNIQUE (tenant_id, email),                              -- A-20; includes removed users (EC-USR-4)
  CHECK (active = (deactivated_at IS NULL))
);
```

"Keep at least one active admin" (A-24, EC-USR-3) is checked by the users service inside its transaction, not by a constraint.

### 5.3 `templates` and `template_versions`

```sql
CREATE TABLE templates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants (id),
  key             text NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
  name            text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  latest_version  integer NOT NULL DEFAULT 0 CHECK (latest_version >= 0),
  created_by      uuid NOT NULL,
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  updated_at      timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, key),
  FOREIGN KEY (tenant_id, created_by) REFERENCES users (tenant_id, id)
);

CREATE TABLE template_versions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL,
  template_id  uuid NOT NULL,
  version      integer NOT NULL CHECK (version > 0),
  definition   jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  created_by   uuid NOT NULL,
  created_at   timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (template_id, version),                 -- version numbers never collide (EC-TPL-2)
  UNIQUE (tenant_id, template_id, id),           -- lets reports check that a version belongs to its template
  FOREIGN KEY (tenant_id, template_id) REFERENCES templates (tenant_id, id),
  FOREIGN KEY (tenant_id, created_by)  REFERENCES users (tenant_id, id)
);
```

`definition` holds the whole form. Its structure is validated by the fixed Zod schema in `packages/domain` before insert (EC-TPL-1):

```json
{
  "sections": [
    {
      "key": "roof",
      "title": "Roof",
      "fields": [
        { "key": "roof_condition", "label": "Roof condition", "type": "select",
          "required": true, "rules": { "options": ["good", "fair", "poor"] } },
        { "key": "roof_age_years", "label": "Roof age (years)", "type": "number",
          "required": false, "rules": { "min": 0, "max": 200 } }
      ]
    }
  ]
}
```

Field types: `text` (`maxLength`), `number` (`min`, `max`), `date` (`min`, `max` as `YYYY-MM-DD`), `select` (`options`), `yesno`.

**Publishing a version** happens in one transaction. The conditional update on `latest_version` is the lock, so two admins publishing at once can't both win (EC-TPL-2):

```sql
UPDATE templates
SET latest_version = latest_version + 1, updated_at = now()
WHERE tenant_id = $1 AND id = $2 AND latest_version = $3   -- $3 = the version the admin edited from
RETURNING latest_version;                                   -- 0 rows → 409
-- then INSERT INTO template_versions (…, version = the returned latest_version)
-- then INSERT INTO audit_log ('template.version_created')
```

### 5.4 `imports`, `import_files`, `import_row_results`

```sql
CREATE TABLE imports (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  template_id          uuid NOT NULL,
  template_version_id  uuid NOT NULL,                     -- pinned at upload (A-18, EC-BLK-14)
  uploaded_by          uuid NOT NULL,
  file_name            text NOT NULL CHECK (length(file_name) BETWEEN 1 AND 255),
  status               text NOT NULL DEFAULT 'queued'
                         CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  total_rows           integer NOT NULL CHECK (total_rows BETWEEN 1 AND 10000),
  processed_rows       integer NOT NULL DEFAULT 0,
  created_count        integer NOT NULL DEFAULT 0,
  failed_count         integer NOT NULL DEFAULT 0,
  skipped_count        integer NOT NULL DEFAULT 0,
  error                text,
  file_sha256          bytea NOT NULL CHECK (length(file_sha256) = 32),  -- "the same file" (A-17)
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now(),
  started_at           timestamptz(3),
  finished_at          timestamptz(3),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, template_id, template_version_id)
    REFERENCES template_versions (tenant_id, template_id, id),
  FOREIGN KEY (tenant_id, uploaded_by) REFERENCES users (tenant_id, id),
  CHECK (processed_rows = created_count + failed_count + skipped_count),
  CHECK (processed_rows <= total_rows),
  CHECK ((status IN ('completed', 'failed')) = (finished_at IS NOT NULL)),
  CHECK (status <> 'failed' OR error IS NOT NULL)
);

CREATE TABLE import_files (
  import_id   uuid PRIMARY KEY,
  tenant_id   uuid NOT NULL,
  content     bytea NOT NULL,
  byte_size   integer NOT NULL CHECK (byte_size BETWEEN 1 AND 20971520),   -- 20 MiB
  sha256      bytea NOT NULL CHECK (length(sha256) = 32),
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id)
);

CREATE TABLE import_row_results (
  import_id   uuid NOT NULL,
  row_number  integer NOT NULL CHECK (row_number > 0),     -- 1 = first data row after the header
  tenant_id   uuid NOT NULL,
  outcome     text NOT NULL CHECK (outcome IN ('created', 'failed', 'skipped')),
  reference   text,
  report_id   uuid,
  errors      jsonb,                                       -- [{ field, message }]
  PRIMARY KEY (import_id, row_number),                     -- a retried chunk can't record a row twice
  FOREIGN KEY (tenant_id, import_id) REFERENCES imports (tenant_id, id),
  FOREIGN KEY (tenant_id, report_id) REFERENCES reports (tenant_id, id),
  CHECK ((outcome = 'created') = (report_id IS NOT NULL)),
  CHECK ((outcome = 'failed')  = (errors IS NOT NULL))
);
```

`import_row_results` references `reports`, so its migration runs after `reports` (section 5.5) is created.

**The same file twice (A-17, EC-BLK-9).** `imports.file_sha256` is the SHA-256 of the uploaded bytes, and the unique index `imports_file_once_idx (tenant_id, template_id, file_sha256) WHERE status <> 'failed'` allows one import per tenant, template and file. The upload inserts with `ON CONFLICT … DO NOTHING`; when nothing is inserted, it returns the existing import, with no new job or audit entry. Two simultaneous uploads of one file serialise on the index: the second waits for the first to commit, then finds it. A failed import doesn't count, so its file can be uploaded again (EC-BLK-13). A file with different bytes but overlapping references (a corrected or re-exported file) is a new import, whose already-imported rows end `skipped` (EC-BLK-8, EC-BLK-10). Added by migration `20261214090000_import_file_hash.js`.

Every row gets a result, not only the failed ones. That's what makes the counts exact under retries: the counts in `imports` are *recomputed* from `import_row_results` in each chunk's transaction, never incremented (section 8.4).

Header problems (EC-BLK-1), empty files (EC-BLK-2) and size or row limits (EC-BLK-3) are rejected by the API before an `imports` row exists.

### 5.5 `reports`

```sql
CREATE TABLE reports (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL,
  template_id          uuid NOT NULL,
  template_version_id  uuid NOT NULL,
  inspector_id         uuid NOT NULL,
  assignee_id          uuid,
  import_id            uuid,                                -- set when the report came from a CSV
  reference            text CHECK (length(reference) BETWEEN 1 AND 100),
  status               text NOT NULL DEFAULT 'draft'
                         CHECK (status IN ('draft', 'submitted', 'in_review', 'approved', 'rejected')),
  answers              jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(answers) = 'object'),
  version              integer NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now(),
  submitted_at         timestamptz(3),                      -- set on every submit; the queue's sort key
  decided_at           timestamptz(3),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, template_id, reference),               -- import idempotency; NULLs never conflict
  FOREIGN KEY (tenant_id, template_id, template_version_id)
    REFERENCES template_versions (tenant_id, template_id, id),
  FOREIGN KEY (tenant_id, inspector_id) REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, assignee_id)  REFERENCES users (tenant_id, id),
  FOREIGN KEY (tenant_id, import_id)    REFERENCES imports (tenant_id, id),
  -- The status machine's invariants, so a bug can't store an impossible state:
  CHECK ((status IN ('draft', 'submitted')) = (assignee_id IS NULL)),     -- A-3
  CHECK (status = 'draft' OR submitted_at IS NOT NULL),
  CHECK ((status IN ('approved', 'rejected')) = (decided_at IS NOT NULL))
);
```

- **`answers`** is keyed by field key and holds normalised JSON types: numbers as numbers, `yesno` as booleans, dates as `"YYYY-MM-DD"`, select values as strings. `packages/domain` normalises on every write path. That's what makes the `@>` filter match reliably.
- **`reference`** is required for CSV rows (A-17) and optional for reports created in the app.
- **What the database doesn't enforce:** that `assignee_id` is a *reviewer* (EC-REV-4), and which status transitions are allowed. Both need the user's role or the previous status, so they're enforced in `domain` and by the conditional updates in section 8. The checks above stop impossible combinations.

### 5.6 `session`

This is the standard `connect-pg-simple` table, created by a migration (`createTableIfMissing: false`):

```sql
CREATE TABLE session (
  sid     varchar NOT NULL PRIMARY KEY,
  sess    json NOT NULL,                 -- { cookie, userId, tenantId }
  expire  timestamp(6) NOT NULL
);
CREATE INDEX session_expire_idx ON session (expire);
```

Removing a user also runs `DELETE FROM session WHERE sess->>'userId' = $1`. That's the belt; the braces are the active-user check on every request.

### 5.7 `audit_log`

```sql
CREATE TABLE audit_log (
  id           uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at   timestamptz(3) NOT NULL DEFAULT now(),
  tenant_id    uuid NOT NULL,
  actor_id     uuid,                                 -- NULL only for system actions
  entity_type  text NOT NULL CHECK (entity_type IN ('user', 'template', 'report', 'import')),
  entity_id    uuid NOT NULL,
  action       text NOT NULL CHECK (action IN (
                 'user.added', 'user.role_changed', 'user.removed',
                 'template.created', 'template.version_created',
                 'report.created', 'report.draft_edited', 'report.edited', 'report.submitted',
                 'report.assigned', 'report.reassigned', 'report.approved', 'report.rejected',
                 'report.sent_back',
                 'import.created', 'import.completed', 'import.failed')),
  changes      jsonb,                                -- { "<field>": { "old": …, "new": … } }
  reason       text,
  import_id    uuid,                                 -- set on entries written by an import
  request_id   text,                                 -- links the entry to the API log line
  seq          bigint GENERATED ALWAYS AS IDENTITY,  -- insertion order; breaks created_at ties
  PRIMARY KEY (id),
  FOREIGN KEY (tenant_id) REFERENCES tenants (id),
  FOREIGN KEY (tenant_id, actor_id) REFERENCES users (tenant_id, id),
  -- A backstop for FR-REP-5 and FR-REV-9: these actions can't be stored without a real reason.
  CHECK (action NOT IN ('report.edited', 'report.approved', 'report.rejected')
         OR length(btrim(coalesce(reason, ''))) > 0)
);
```

- **`report.draft_edited` and `report.edited`** are separate actions, so the database can require a reason for edits after submission (`report.edited`) without requiring one for draft saves.
- **`seq` orders entries that share `created_at`.** `now()` is the transaction's start time, so every entry one transaction writes (a CSV row's `report.created` and `report.submitted`, say) has the same `created_at`, and the random `id` can't order them. Lists sort by `(created_at, seq)`. Only the database sets it (`GENERATED ALWAYS`); inserting needs no grant on its sequence. Added by migration `20261213090100_audit_log_seq.js`, which rewrites the table without firing the append-only row triggers.
- **`entity_id` has no foreign key:** it points at different tables depending on `entity_type`. The entities are never deleted, so it can't dangle.

#### Making it append-only

1. **Grants:** the app role has only `SELECT` and `INSERT`. Postgres refuses `UPDATE`, `DELETE` and `TRUNCATE` with `42501 permission denied`.
2. **Triggers, for every role except the superuser,** including the owner:

   ```sql
   CREATE FUNCTION audit_log_reject_change() RETURNS trigger
     LANGUAGE plpgsql AS $$
   BEGIN
     RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = 'insufficient_privilege';
   END
   $$;

   CREATE TRIGGER audit_log_append_only
     BEFORE UPDATE OR DELETE ON audit_log
     FOR EACH ROW EXECUTE FUNCTION audit_log_reject_change();

   CREATE TRIGGER audit_log_no_truncate
     BEFORE TRUNCATE ON audit_log
     FOR EACH STATEMENT EXECUTE FUNCTION audit_log_reject_change();
   ```

3. **RLS:** the `tenant_isolation` policy covers both reads and inserts.

**What this doesn't stop:** a superuser, who can disable triggers or drop tables. Production defends against that operationally: nobody logs in as the superuser day to day, and audit data is copied to write-once storage.

#### Next step: monthly partitioning (not in the MVP)

At about 50,000 events a day, the table reaches about 55M rows in 3 years (NFR-PERF-7). The two indexes keep a report's history and the tenant-wide log fast at that size, so the MVP keeps one plain table. Partitioning becomes worth it for **retention**: dropping or archiving a whole month is cheap, while deleting millions of rows from one table isn't, and the append-only trigger forbids it anyway.

The design for later:
- `audit_log` becomes `PARTITION BY RANGE (created_at)`, with one partition per month and a `DEFAULT` partition as a safety net. The primary key becomes `(id, created_at)`, because a partitioned table's key must include the partition column.
- A `SECURITY DEFINER` function owned by `inspecthub_owner` creates the next few months' partitions. The worker calls it on a daily schedule, so the app role still never runs DDL itself.
- The app role keeps grants on the parent only. Reading a partition directly would bypass the parent's RLS policy, so the partitions get no grants.
- Retention detaches whole months and archives them; rows are never deleted one by one.
- **Migrating** from the plain table: create the partitioned table under a new name, copy the rows across in batches, then swap the names in one transaction, during a short maintenance window. That runs as the owner, because the append-only triggers block any other route.

---

## 6. Indexes

Every B-tree index the list queries use starts with `tenant_id`, because every query is scoped to one tenant. Two kinds don't: the GIN index R9 covers `answers` alone (a `jsonb_path_ops` index can't lead with a scalar column without the `btree_gin` extension, and no extensions are used), and the primary keys are on `id`, which lookups by ID and joins use. Indexes for the review queue end in `(submitted_at DESC, id DESC)`, so a keyset page is a range scan with no sort.

### `reports`

| # | Index | Serves |
|---|---|---|
| R1 | `UNIQUE (tenant_id, id)` | Composite foreign keys; lookup by ID |
| R2 | `UNIQUE (tenant_id, template_id, reference)` | Idempotent import: `ON CONFLICT … DO NOTHING` (EC-BLK-8 to EC-BLK-12) |
| R3 | `(tenant_id, submitted_at DESC, id DESC) WHERE status <> 'draft'` | The default queue (every non-draft report, newest first), the date range filter, filters on several statuses at once |
| R4 | `(tenant_id, status, submitted_at DESC, id DESC) WHERE status <> 'draft'` | The queue filtered to one status, e.g. "submitted, waiting for a reviewer" |
| R5 | `(tenant_id, assignee_id, submitted_at DESC, id DESC) WHERE assignee_id IS NOT NULL` | The assignee filter; a reviewer's "assigned to me" |
| R6 | `(tenant_id, inspector_id, submitted_at DESC, id DESC) WHERE status <> 'draft'` | The reviewer's inspector filter. Needed because a bulk-uploading inspector can own hundreds of thousands of reports. |
| R7 | `(tenant_id, template_id, submitted_at DESC, id DESC) WHERE status <> 'draft'` | The template filter, and the ordered path for field-value filters on common values |
| R8 | `(tenant_id, inspector_id, created_at DESC, id DESC)` | An inspector's own list, including drafts. Sorted by `created_at`, which never changes, so the cursor is stable. |
| R9 | `GIN (answers jsonb_path_ops)` | The field-value filter `answers @> '{"roof_condition":"poor"}'` (A-11). It indexes every answer of every report; the cost at scale and the next step are in §10. |
| R10 | `(tenant_id, created_at DESC, id DESC)` | The admin's view of the queue: every report, drafts included, newest created first (API.md §7). R8 needs an inspector, so it can't serve the unfiltered admin view. Migration `20261213090000_reports_created_at_index.js`. |

Those are ten indexes on `reports`. At about 10,000 new reports a day, the extra write cost doesn't matter; a 10,000-row import adds about 100,000 index entries spread over 20 chunks.

**Filters combined** (for example status + template + field value): the planner uses the most selective index and filters the rest, or combines bitmap scans (for example R9 with R4). I'm not adding an index for every combination. Section 9 says where that could break.

**Partial indexes and status:** every queue query includes `status <> 'draft'` *literally*, even when it also filters on `status = 'submitted'`. Postgres only uses a partial index when it can prove the query matches the index's `WHERE` clause, and repeating the predicate makes that proof trivial.

### Other tables

| Index | Serves |
|---|---|
| `users UNIQUE (tenant_id, email)` | Sign-in step 2; duplicate email checks (EC-USR-4) |
| `users (tenant_id, role) WHERE active` | The admin's user list; picking a reviewer to assign; "at least one admin" (A-24) |
| `templates UNIQUE (tenant_id, key)` | Finding a template by key (seed, CSV upload) |
| `template_versions UNIQUE (template_id, version)` | Loading the latest version (`version = templates.latest_version`) |
| `imports (tenant_id, uploaded_by, created_at DESC)` | An inspector's import list |
| `imports UNIQUE (tenant_id, template_id, file_sha256) WHERE status <> 'failed'` | One import per identical file and template (A-17, EC-BLK-9) |
| `imports (tenant_id, status, created_at) WHERE status IN ('queued', 'running')` | The worker's sweep for stuck imports |
| `import_row_results PRIMARY KEY (import_id, row_number)` | The import summary and per-row errors; resuming after a crash (`max(row_number)`) |
| `audit_log (tenant_id, entity_type, entity_id, created_at DESC)` | A report's history (FR-AUD-6) |
| `audit_log (tenant_id, created_at DESC, seq DESC)` | The admin's tenant-wide audit log, filtered by time and paged by keyset on `(created_at, seq)` (FR-AUD-7) |
| `session_expire_idx (expire)` | `connect-pg-simple` pruning expired sessions |

The audit log keeps only two indexes, so the insert added to every save stays cheap (NFR-PERF-10). The admin's filters on action or user run on top of the time-range index, within a bounded time window.

---

## 7. Field-value filter

```sql
answers @> $1::jsonb          -- $1 = '{"roof_condition": "poor"}'
```

1. The API accepts `field`, `value` and `templateId`. The field key must exist in at least one version of that template, otherwise `422` (EC-REV-10). A `templateId` that isn't in the tenant isn't an error: the list is empty (EC-TEN-3). The key never goes into the SQL text.
2. `coerceValue()` from `packages/domain` (the CSV cell rules, RULES.md §5) converts the value to the field's JSON type: `"12"` becomes `12` for a number field, `"yes"` becomes `true` for a yes/no field, `"Poor"` becomes the option `poor`. It runs once per version of the template that has the field. A version without the field, or where the value doesn't convert, matches nothing (EC-TPL-5); if the value converts in no version, that's `422`. Versions that give the same JSON share one condition, so the SQL is `template_version_id IN (…) AND answers @> $json`, OR-ed once per distinct converted value (in practice, one). The JSON is built with `JSON.stringify({ [field]: value })` and bound as a parameter.
3. GIN `jsonb_path_ops` answers containment for any key and value in one index, with no DDL when a tenant adds a template.

The match is equality only (A-11). Range filters would use the side table described in ARCHITECTURE.md §3.5.

---

## 8. The main SQL

The numbered parameters (`$1`) stand for Knex bindings. Every statement runs inside `withTenant`, so RLS applies on top of the explicit `tenant_id` conditions.

### 8.1 Review queue with keyset pagination

Knex adds only the filters that are present. This is the full form:

```sql
SELECT id, reference, status, template_id, template_version_id,
       inspector_id, assignee_id, submitted_at, updated_at, version
FROM reports
WHERE tenant_id = $1
  AND status <> 'draft'                              -- always present: matches the partial indexes; reviewers never see drafts (A-10)
  AND status = $2                                    -- optional
  AND template_id = $3                               -- optional; required when a field filter is used
  AND answers @> $4::jsonb                           -- optional field-value filter
  AND submitted_at >= $5 AND submitted_at < $6       -- optional date range (A-13)
  AND inspector_id = $7                              -- optional
  AND assignee_id = $8                               -- optional
  AND (submitted_at, id) < ($9, $10)                 -- cursor: the last row of the previous page; left out for page 1
ORDER BY submitted_at DESC, id DESC
LIMIT 51;                                            -- page size 50, plus 1 to know whether a next page exists
```

- **The cursor** is `base64url(JSON.stringify({ s: submittedAt, i: id }))`. The API decodes and validates it with Zod, so a tampered cursor gets `422` (EC-REV-10).
- **Row comparison** `(submitted_at, id) < (…)` is a single range condition on indexes R3 to R7, because both columns sort the same direction. Page 500 costs the same as page 1.
- **No rows are skipped or repeated:** `id` breaks ties, and `timestamptz(3)` round-trips exactly through a JavaScript `Date` (EC-REV-9).
- **The admin's view** has the same shape with three differences: no `status <> 'draft'`, `status = 'draft'` allowed as a filter, and `created_at` in place of `submitted_at` in the cursor condition and the `ORDER BY`. Its unfiltered form is a range scan on R10.
- **There's no `COUNT(*)`.** If 51 rows come back, the 51st is dropped and `nextCursor` is built from the 50th.

### 8.2 Saving answers with a version check

The report service runs this as one transaction:

```sql
-- 1. Read the current row.
SELECT id, status, version, inspector_id, template_version_id, answers
FROM reports
WHERE tenant_id = $1 AND id = $2;
--    In packages/domain, the service then:
--    - returns 404 if the row is missing or the user can't see it (EC-TEN-1, EC-TEN-6);
--    - returns 409 if the status locks the report: in_review, approved or rejected (EC-REP-6);
--    - returns 409 if row.version ≠ the version the client sent (EC-REP-1);
--    - returns 422 if the status is submitted and there's no reason (EC-REP-3);
--    - validates the answers: draft mode for drafts, submit mode once submitted (EC-REP-5, EC-REP-7);
--    - computes the changes; if nothing changed, stops with "no changes" (EC-REP-4).

-- 2. Write. The version and status conditions are repeated: they're what makes it safe.
UPDATE reports
SET answers = $3::jsonb,
    version = version + 1,
    updated_at = now()
WHERE tenant_id = $1
  AND id = $2
  AND version = $4                                   -- the version read in step 1 (= the client's)
  AND status IN ('draft', 'submitted')
RETURNING version;
--    0 rows: someone else committed between steps 1 and 2 → roll back, 409.

-- 3. Audit, in the same transaction.
INSERT INTO audit_log (tenant_id, actor_id, entity_type, entity_id, action, changes, reason, request_id)
VALUES ($1, $5, 'report', $2,
        CASE WHEN $6 = 'submitted' THEN 'report.edited' ELSE 'report.draft_edited' END,
        $7::jsonb, $8, $9);
```

No lock is held while the user is typing. The `WHERE version = $4` makes a concurrent write turn into `0 rows` rather than a silent overwrite. And because the version matched, the old values used for the audit entry are exactly the values that were replaced.

### 8.3 Self-assignment: two reviewers can't both win

```sql
UPDATE reports
SET status = 'in_review',
    assignee_id = $3,                -- the signed-in reviewer
    version = version + 1,
    updated_at = now()
WHERE tenant_id = $1
  AND id = $2
  AND status = 'submitted'
  AND assignee_id IS NULL
RETURNING id, version;
-- 1 row:  insert audit 'report.assigned' with changes
--         {status: {old: 'submitted', new: 'in_review'}, assignee_id: {old: null, new: $3}}, then commit.
-- 0 rows: roll back, then read the row to choose the response:
--         404 if not visible, otherwise 409 "already assigned" or "status is <x>" (EC-REV-1, EC-REV-3).
```

**Why exactly one wins,** under the default `READ COMMITTED` isolation:
- Reviewer B's `UPDATE` finds the row and waits on reviewer A's row lock.
- When A commits, Postgres re-checks B's `WHERE` clause against the *new* row. It now has `status = 'in_review'`, so B updates 0 rows.
- No explicit lock, retry loop or stricter isolation level is needed.

An admin's assignment uses the same statement with the chosen reviewer as `$3` (EC-REV-2). Reassigning matches `status = 'in_review' AND assignee_id = $old`, and writes `report.reassigned` (EC-REV-5).

The decision follows the same pattern:

```sql
UPDATE reports
SET status = $3,                     -- 'approved' or 'rejected'
    decided_at = now(),
    version = version + 1,
    updated_at = now()
WHERE tenant_id = $1 AND id = $2 AND status = 'in_review' AND assignee_id = $4
RETURNING id, version;
-- 0 rows → 403 if another reviewer is assigned, 409 if the status changed (EC-REV-6, EC-REV-8).
-- The reason is checked by domain (422) and again by the audit_log CHECK constraint.
```

### 8.4 Idempotent CSV chunk insert

Before the first chunk, the worker reads the whole file (10,000 rows at most) with the same reader the API used, and `planImportRows` in `packages/domain` classifies every row, in file order and the same way on every run: the wrong number of values is a `PARSE_ERROR` (EC-BLK-6), a reference seen on an earlier row is a `DUPLICATE_REFERENCE` (EC-BLK-7), and anything else goes through `coerceRow` and the shared validator in submit mode. Rows that already have a result are left out, so a retry resumes where the last committed chunk ended (EC-BLK-11).

Each chunk of 500 rows is **one transaction** (`imports.commitChunk` in `packages/core`), in the tenant the job names (EC-TEN-5), with the uploader as the actor:

```sql
-- 1. Lock the import, so two runs of one import take turns chunk by chunk. A run stops when the
--    import isn't running any more (another run completed it, or it failed).
SELECT status FROM imports WHERE tenant_id = $1 AND id = $2 FOR UPDATE;

-- 2. The chunk's valid rows become submitted reports owned by the uploader (A-15, A-19), on the
--    pinned version (EC-BLK-14). A reference already imported for this template inserts nothing.
INSERT INTO reports (tenant_id, template_id, template_version_id, inspector_id, import_id,
                     reference, status, answers, submitted_at)
VALUES (…), (…)
ON CONFLICT (tenant_id, template_id, reference) DO NOTHING        -- index R2
RETURNING id, reference;
```

3. **The audit entries:** `recordAuditMany(ctx, …)` inserts `report.created`, then `report.submitted` (`{ "status": { "old": "draft", "new": "submitted" } }`), for each report step 2 returned, with `import_id` (EC-AUD-3). Only reports actually created get entries, so a retried or duplicated chunk writes none. `seq` keeps each pair in order.

```sql
-- 4. One result per row: created (with its report), skipped (valid, but step 2 returned nothing:
--    imported before, EC-BLK-8), or failed (with its errors). A row that already has a result,
--    written by another run, keeps it.
INSERT INTO import_row_results (import_id, row_number, tenant_id, outcome, reference, report_id, errors)
VALUES (…), (…)
ON CONFLICT (import_id, row_number) DO NOTHING;

-- 5. The progress, recomputed from the results, never incremented.
UPDATE imports
SET processed_rows = c.created + c.failed + c.skipped,
    created_count = c.created, failed_count = c.failed, skipped_count = c.skipped,
    updated_at = now()
FROM (SELECT count(*) FILTER (WHERE outcome = 'created') AS created,
             count(*) FILTER (WHERE outcome = 'failed')  AS failed,
             count(*) FILTER (WHERE outcome = 'skipped') AS skipped
      FROM import_row_results WHERE tenant_id = $1 AND import_id = $2) c
WHERE tenant_id = $1 AND id = $2;
```

After the last chunk, `imports.finish` recounts and runs `UPDATE imports SET status = 'completed', finished_at = now() WHERE … AND status = 'running' AND processed_rows = total_rows`. Only the run that gets a row back writes `import.completed`, with the final counts.

**Why this is safe under every failure:**

| Situation | What happens |
|---|---|
| A crash in the middle of a chunk | The transaction rolls back, leaving no reports, audit rows or results. The retry redoes that chunk (EC-BLK-11). |
| A crash after a chunk commits | Its rows have results, so the retry starts after them. |
| The same job running twice at once (EC-BLK-12) | The row lock makes the runs take turns. A chunk the other run already committed inserts no reports (so no audit entries), and its results are ignored. Progress is recomputed from the results, so nothing is double-counted, and only one run completes the import. |
| The same file uploaded again (EC-BLK-9) | The upload returns the existing import (section 5.4); nothing runs again. |
| A corrected file (EC-BLK-10) | A new import: rows whose reference already exists are `skipped`, and only new references are created. |
| An audit insert fails (EC-AUD-1, EC-AUD-3) | The whole chunk rolls back with it. |

### 8.5 A report's history and the tenant audit log

```sql
-- A report's history. The created_at bound costs nothing now, and lets Postgres skip
-- older months once the table is partitioned (§5.7).
SELECT created_at, actor_id, action, changes, reason
FROM audit_log
WHERE tenant_id = $1 AND entity_type = 'report' AND entity_id = $2
  AND created_at >= $3                       -- reports.created_at
ORDER BY created_at DESC, seq DESC;          -- seq: entries from one transaction share created_at

-- Admin's tenant-wide log: a required time window (default: the last 30 days) and keyset pages.
SELECT id, created_at, actor_id, entity_type, entity_id, action, changes, reason
FROM audit_log
WHERE tenant_id = $1
  AND created_at >= $2 AND created_at < $3   -- a bounded range scan on the second audit index
  AND action = $4                            -- optional
  AND actor_id = $5                          -- optional
  AND (created_at, seq) < ($6, $7)           -- cursor
ORDER BY created_at DESC, seq DESC
LIMIT 51;
```

### 8.6 Sweep for stuck imports

For each tenant, inside `withTenant`:

```sql
SELECT id FROM imports
WHERE tenant_id = $1 AND status = 'queued' AND created_at < now() - interval '2 minutes';
-- for each: boss.send('import.process', { tenantId, importId }, { singletonKey: importId })
```

`singletonKey` stops pg-boss from queueing a second job for the same import while one is waiting. Even if a duplicate did get through, section 8.4 makes it harmless.

---

## 9. How it's verified

| Claim | Proof |
|---|---|
| The app role can't bypass RLS | Test: `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'inspecthub_app'` returns `false, false`. A test asserts that every table with a `tenant_id` column has `relrowsecurity` and `relforcerowsecurity` set in `pg_class`. |
| Missing tenant context fails closed | Test: as the app role, outside `withTenant`, `SELECT count(*) FROM reports` returns 0, and an `INSERT` fails with `42501` (EC-TEN-4) |
| Tenants can't see each other's rows | Tests EC-TEN-1 to EC-TEN-3 through the API, and directly: in tenant B's context, a query for tenant A's IDs returns nothing |
| Cross-tenant references are impossible | Test: inserting a report with tenant A's ID and tenant B's template fails with `23503` |
| The audit log is append-only | Tests: as the app role, `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log` fail with `42501`. As the owner, with the tenant set so the rows are visible, `UPDATE`, `DELETE` and `TRUNCATE` fail with the triggers' exception (EC-AUD-2). |
| Exactly one self-assign wins | Test: two connections run section 8.3 at once (released together with `Promise.all`). Exactly one row is updated, and one audit entry exists (EC-REV-1). |
| Stale saves are rejected | Test: two saves with the same `version`; the second gets `409` and writes no audit entry (EC-REP-1) |
| Imports are idempotent | Tests: run a chunk twice; throw after chunk 3 and re-run; import the same file twice. In each case the report count equals the number of unique valid references, with two audit entries per created report (EC-BLK-9, EC-BLK-11, EC-BLK-12). |
| The queue meets 500 ms | Query plan: `EXPLAIN (ANALYZE, BUFFERS)` for section 8.1 on generated data (1M reports, 200k in one tenant, `ANALYZE` run afterwards). Expect index scans on R3 to R7 with no Sort node, the same cost on page 1 and page 500, and the GIN index in a bitmap for rare field values. |

---

## 10. Where this model is weakest at the target scale

- **The planner's estimate for `@>`.** Postgres uses a fixed guess for how many rows a JSONB containment condition matches. For a *rare* value combined with a broad filter, it may choose the ordered index R7 and check `answers` row by row through a large tenant. That could take hundreds of milliseconds at 200k reports. The query plans on generated data will show whether this happens; the fix is the typed side table for filterable fields (ARCHITECTURE.md §3.5).
- **R9 indexes every answer.** `jsonb_path_ops` stores one GIN entry per key and value, so at about 1M reports with about 80 filled fields it holds about 80M entries. Every save rewrites a report's entries, which makes saves slower and grows the index's pending list between vacuums, while only a few fields are ever filtered on. It's kept for the MVP because it needs no per-field setup. The next step: a `filter_values jsonb` column holding only the fields a template marks `filterable`, written in the same transaction as `answers`, with the GIN index on that column instead, so the index grows with the filterable fields (a handful per template) rather than all ~80. Range filters would still need the typed side table (ARCHITECTURE.md §3.5).
- **Combinations of filters** without a matching index (for example status + inspector + date range) rely on one index plus row filtering. That's fine when one condition is selective, slower when none is. The plans will show which combinations need an index.
- **Size of `reports`:** about 1M rows × about 3 KB of answers, so roughly 3–4 GB with TOAST, plus the GIN index, which is often 30–50% of the JSONB size. That fits comfortably on one managed Postgres instance.
- **Size of the audit log:** about 55M rows over 3 years in one table. Both audit queries are index range scans, so they stay fast; what doesn't scale is **retention**, because removing old rows would mean deleting millions of them. Monthly partitioning (§5.7) is the planned fix.
- **Uploaded files in `bytea`:** fine at about 5 imports a day per tenant. They'd move to object storage in production (ARCHITECTURE.md §3.16).
