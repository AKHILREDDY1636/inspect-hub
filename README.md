# InspectHub

Multi-tenant inspection reports: inspectors fill in reports from versioned templates, one at a time or by CSV upload; reviewers claim them and approve or reject them; every change is recorded in an audit log.

- [DESIGN.md](DESIGN.md): the design write-up, with the architecture, data model, queries and indexes, and answers to the design questions.
- [`docs/`](docs/): the full specification (requirements, architecture, data model, rules, API, code structure, build plan).
- [`ai/`](ai/): the AI conversation exports and notes.

## Run it

Needs Docker with Compose. One command, from a fresh clone:

```sh
cp .env.example .env && docker compose up --build
```

Open <http://localhost:3000>. The `api` container serves the web app and the API (`/api`) from the same origin.

**Demo data loads by itself.** Before `api` and `worker` start, the one-shot `migrate` container runs the migrations, sets up the job queue and seeds the demo data. It's safe to run again: the demo data is added only once. To start over from an empty database with fresh demo data:

```sh
docker compose down -v && docker compose up --build
```

`.env.example` holds local-only placeholder passwords. Never commit a real `.env`.

## Demo data and logins

There are two tenants, so you can check that their data stays separate. Each tenant has:
- one user per role;
- the *Property inspection* template, version 1 (60 fields) and version 2 (61 fields), in 5 sections;
- seven demo reports, one or more in every status: a draft, three submitted with roof condition *poor* (for the field filter), one in review, one approved and one rejected.

Every demo user's password is `inspecthub-demo`. These are local demo accounts only.

| Organisation code | Role | Email | Name |
|---|---|---|---|
| `acme` | admin | `admin@acme.test` | Ada Admin |
| `acme` | inspector | `inspector@acme.test` | Ana Inspector |
| `acme` | reviewer | `reviewer@acme.test` | Rui Reviewer |
| `globex` | admin | `admin@globex.test` | Gil Admin |
| `globex` | inspector | `inspector@globex.test` | Ivo Inspector |
| `globex` | reviewer | `reviewer@globex.test` | Rita Reviewer |

## What each role can do

Each user has one role in one tenant, and sees only that tenant's data. The server enforces every rule; the screens only hide what a role can't use. The full table is in [docs/RULES.md §1](docs/RULES.md).

| Role | Can | Can't |
|---|---|---|
| **Inspector** | Create reports from the latest template version; edit their own drafts freely; submit; edit a submitted report with a reason until a reviewer takes it; send their rejected reports back to draft; upload CSVs and follow their imports; see their own reports and their history | See other inspectors' reports, the review queue or the audit log; change a report once it's in review, approved or rejected |
| **Reviewer** | See every report except drafts in the review queue, with filters; assign a submitted report to themselves; approve or reject reports assigned to them, with a reason; see a report's history | Edit answers; see drafts; assign reports to others; decide reports assigned to someone else |
| **Admin** | See every report, drafts included; assign a submitted report to a reviewer, or reassign one in review; send rejected reports back to draft; add users, change their role, remove (deactivate) them; see every import and the tenant-wide audit log | Edit answers; approve or reject; change or remove their own account, so every tenant keeps an admin |

## The demo CSV

[`packages/db/fixtures/demo-import.csv`](packages/db/fixtures/demo-import.csv) is for **Upload CSV**, signed in as an inspector, with the *Property inspection* template. The header row is the template's field keys plus a `reference` column, which must be unique per tenant and template. Its 9 rows give 5 created reports (submitted, ready for review) and 4 failed rows:

| Row | Reference | Outcome |
|---|---|---|
| 5 | DEMO-005 | failed: `roof_condition` "awful" isn't an allowed option |
| 6 | DEMO-006 | failed: `inspected_on` "01/12/2026" isn't `YYYY-MM-DD` |
| 7 | DEMO-007 | failed: the row has 3 values instead of 27 |
| 8 | DEMO-002 | failed: the reference appears on an earlier row |

Uploading the identical file again creates nothing and shows the earlier import. A copy with changed bytes but the same references is a new import whose rows already imported end up *skipped*.

### Upload rules and limits

The full format is in [docs/RULES.md §5](docs/RULES.md).

| Rule | Detail |
|---|---|
| Size | At most 20 MiB and 10,000 data rows. A larger file is refused before anything is imported. |
| File | UTF-8 (a byte-order mark is fine), comma-separated with standard quoting, LF or CRLF line endings, a header row first. Blank lines are skipped. |
| Header | Field keys, in any order: a `reference` column and every required field are required; optional fields may be left out; any other column is refused. A bad header refuses the whole file and lists every problem. |
| Values | An empty cell means no value. Numbers like `3` or `3.50` (no thousands separators); dates as `YYYY-MM-DD` only; yes/no as `yes`/`no`, `true`/`false` or `1`/`0`; select values must match an option (case doesn't matter). |
| `reference` | 1 to 100 characters, unique per template. A reference repeated within the file fails; one imported in an earlier upload is *skipped*. |
| Result | Valid rows become submitted reports owned by the uploader, on the template version pinned at upload. Invalid rows create nothing and are listed with row number, field and message. The import completes even if every row fails. |

## Templates

A template is a JSON definition: sections, each with fields that have a key, a label, a type (`text`, `number`, `date`, `select` or `yesno`), a required flag and simple rules. The format and every validation rule are in [docs/RULES.md §3](docs/RULES.md).

**How templates are created in this version.** There's no screen or HTTP endpoint for creating or editing templates; the brief allows a script, and the app has no builder. The seed ([`packages/db/src/seed.js`](packages/db/src/seed.js)) creates the demo template for each tenant through the same services an API would call, `templates.create` and then `templates.publishVersion` in `packages/core`. So the same rules apply: admin only, the whole definition validated with every problem listed, and a `template.created` or `template.version_created` audit entry. The definitions are in [`packages/domain/fixtures/propertyInspection.js`](packages/domain/fixtures/propertyInspection.js).

**How updates work.** A published version never changes. Updating a template publishes a complete new version, based on the version the admin started from; if someone published in between, it's refused as a conflict. New reports and CSV uploads use the latest version, and existing reports stay on the version they were created with.

**To change the demo template,** edit the fixture, then recreate the database, because the seed only runs on an empty one: `docker compose down -v && docker compose up --build`. The fixture is also used by the tests, so run `npm test` too. The two `POST` endpoints are specified in [docs/API.md §5](docs/API.md) but not exposed.

## Known limitations

Deliberate gaps in this version, most listed as next steps in [DESIGN.md](DESIGN.md):

- **Templates** can only be created or changed through the seed (see Templates above); there's no screen or endpoint.
- **Accounts:** admins set temporary passwords; there's no password reset, forced password change, sign-in rate limiting or login auditing. A removed user can't be reactivated, and their email stays taken in that tenant.
- **Review queue:** one fixed sort per role (newest submitted for reviewers, newest created for admins) and no total count. There's no free-text search; the field filter is equality on one field of one chosen template.
- **Reports:** approved reports are final, and no report can be deleted. Reports stay on their template version; there's no moving a report to a newer one.
- **Imports** only create reports; they never update existing ones.
- **Freshness:** lists poll and refetch on focus; there are no live push updates.
- **Scale:** filtering on a field value that few or no reports have reads the whole tenant (about 190 ms at 200,000 reports; see DESIGN.md §4), and the audit log isn't partitioned.

## Run the tests

Needs Node 24 (see `.nvmrc`) and the `db-test` database from Docker Compose, which keeps its data in memory and starts empty.

```sh
npm install
cp .env.example .env                # if you haven't already: the tests read the db-test URLs from it
docker compose up -d --wait db-test
npm test                            # everything: domain and web unit tests, plus API, worker and database tests
npm run test:unit                   # only the unit tests, no database needed
npm run lint && npm run format:check
```

CI (`.github/workflows/ci.yml`) runs lint, the format check and `npm test` on every push.

To work on the UI with hot reload, keep the stack running and start the Vite dev server, which forwards `/api` to port 3000:

```sh
npm run dev -w @inspecthub/web      # http://localhost:5173
```

## UI checklist

A manual walkthrough against `docker compose up` on a fresh database (`docker compose down -v` first: the demo CSV can only be imported once), in two browser windows (one of them private) signed in as different users. Each line names the requirement it checks ([docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)).

**The full story**

1. [ ] As the **inspector**: New report, choose the template. Type letters into a number field and leave it: the error appears under the field. Fix it, Save, then Submit. Submit stays disabled while there are unsaved changes.
2. [ ] As the **reviewer**: the report appears in the queue within 15 s without a reload. Filter by template, field *Roof condition* equals *poor*. Assign to me, then Reject with a reason. Reject won't confirm without a reason (EC-REV-7).
3. [ ] As the **inspector**: open the rejected report, Send back to draft, edit, Save and Submit again.
4. [ ] As the **admin**: open the report from Reports and assign it to the reviewer. As the **reviewer**: Approve it with a reason.
5. [ ] As the **inspector**: Upload CSV with the demo file. The import page shows progress, then the counts and the failed rows with row number, field and message (FR-BLK-4, FR-BLK-5).
6. [ ] The same report open in two windows as the inspector: save a change in one, then a different change in the other. The second shows the conflict dialog.
7. [ ] As the **admin**: the Audit log shows every step above, and the report page's History shows the report's full history.

**States and edge cases**

- [ ] **EC-UI-1** Stop the API (`docker compose stop api`), then Save: an error with Retry, and the typed values are still there. Start it again (`docker compose start api`) and Retry.
- [ ] **EC-UI-2** In the conflict from step 6: the dialog says what happened. Close keeps the unsaved values on screen; Reload shows the latest version.
- [ ] **EC-UI-3** The browser runs the same validator as the server, so the form's own errors are the server's messages, and the first invalid field gets focus on Save. A field-level `422` from the server only happens when a request is sent some other way; the form shows it the same way. On Upload CSV, a file with a wrong header shows the server's list of header problems (EC-BLK-1).
- [ ] **EC-UI-4** Every action button is disabled, with a "…ing" label, while its request runs. Double-clicking Submit submits once.
- [ ] **EC-UI-5** Change a report in one window. The other window's list and report refresh on focus or within 15 s, and show "Updated … ago" or "Refreshing…".
- [ ] **EC-UI-6 / EC-BLK-16** Reload the import page, or leave and come back, while an import runs: the progress picks up from the server.
- [ ] **EC-USR-1** As the admin, remove a user who is signed in elsewhere. Their next action takes them to sign-in with "Your session has ended".
- [ ] **EC-USR-2** As the admin, change a signed-in reviewer to inspector. Their next action that's no longer allowed gets "not allowed", and their navigation switches to the inspector's.
- [ ] **EC-REV-1** Two reviewers press Assign to me on the same report: one gets it, the other is told who has it, and the list refreshes.
- [ ] **EC-REV-10 / EC-REV-11** A "submitted to" date before "submitted from" shows the problem under the filter; a filter that matches nothing says so.
