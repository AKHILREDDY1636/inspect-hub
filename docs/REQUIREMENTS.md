# InspectHub — Requirements

Requirements taken from the assessment brief, and nothing beyond it. Items tagged **[min]** are part of the brief's "Minimum expected (working, end to end)" scope. Untagged items come from the rest of the brief: the feature descriptions, the scale table and the evaluation criteria.

Items tagged **[your call]** come from the brief's italic "Your call" notes or from its design questions. The brief says those notes aren't requirements, but its grading criteria strongly imply them.

Everything above the **Assumptions** section comes from the brief. The Assumptions section records our answers to the questions the brief leaves open; each is still to be confirmed with the hiring team. The **MVP scope** section says what the first build includes and excludes. The **Edge cases** section lists the expected behaviour that follows from the requirements and assumptions. Design decisions are recorded in `DESIGN.md`.

---

## MVP scope (about 2 hours of build time)

**Rule:** the MVP is the brief's minimum scope, plus whatever it takes for that scope to be *correct*: safe under concurrency, retries and tenant boundaries. Other things go in only if they're nearly free, meaning a constraint, a `WHERE` clause or a library default. The UI is plain. Anything not listed under "In" below is out of the MVP, but stays in this file as the full target.

### In

- **Functional:** every FR item, except FR-REV-2 sorting (fixed order only) and FR-REV-4 (met by the filters; see A-12).
  - Templates are created and versioned by a seed script that uses the same code path an API would. There is no template endpoint and no builder UI.
  - User management is one plain admin page: add a user, change a role, remove a user.
- **Non-functional:** every NFR item except NFR-PERF-11's partitioning (see Out).
  - Scale numbers are met by the design (indexes in the migrations, keyset pagination), not by running at that scale.
- **Assumptions:** A-1 to A-28 as written, except the changes listed under "Changed for the MVP".
- **Edge cases:** every EC item, except as noted under "Changed for the MVP".
  - Most of them come from a few mechanisms: conditional status updates, a version column, unique constraints, audit entries written in the same transaction, and a tenant ID required on every query.
- **"Going further":** only OPT-1 (optimistic locking with a plain conflict message), because DQ-4 and EC-REP-1 need it anyway.
- **Deliverables:** DEL-1 to DEL-13 and DQ-1 to DQ-10. DESIGN.md answers every question, including for the parts that aren't built.

### Changed for the MVP

- **A-13 / FR-REV-2:** the list has one fixed sort, newest submitted first, with the ID as a tie-breaker. All the filters are kept.
- **A-11:** the field-value filter is equality only, on one field of one chosen template.
- **A-17 / EC-BLK-9:** built as A-17 says, with one addition. An identical file (same SHA-256) for the same template returns the earlier import: no new job, reports or audit entries, also when two uploads arrive at once. An earlier import that *failed* doesn't count, so its file can be uploaded again (EC-BLK-13). A file with different bytes is a new import, whose already-imported references are skipped. The unique `reference` per tenant and template is still what guarantees no duplicates (DATA_MODEL.md §5.4).
- **NFR-SEC-2 / EC-TEN-4:** tenant isolation is enforced in the database by Postgres **row-level security (RLS)**, forced on every table holding tenant data, so a query that forgets its tenant condition still sees only the current tenant. Missing tenant context fails closed: no rows. Data-access functions also require a tenant ID, and composite foreign keys block cross-tenant references (DATA_MODEL.md §3).
- **A-27 / NFR-PERF-11:** the audit log is one plain table with two indexes, not partitioned by month (see Out). It keeps the same append-only protections.
- **EC-BLK-6:** malformed rows are handled the way the CSV library reports them: a row-level error where the library recovers, otherwise the file is rejected with the line number.

### Out (and why)

| Item | Reason |
|---|---|
| Choosing the sort order of the review list | Each sort key needs its own keyset cursor and index; one fixed order meets the minimum. |
| Range filters on number and date fields (part of A-11) | The minimum asks for one field-value filter; equality covers it. |
| Full-text search (A-12) | Not in the minimum; the filters cover "search". |
| Partitioning the audit table by month (A-27) | Time. The two audit indexes keep queries fast at the target size; partitioning mainly makes retention cheap, and nothing reaches 3 years in an assessment. Designed in DATA_MODEL.md §5.7 as the next step, and described in DESIGN.md. |
| An API for templates, and a template builder UI | The brief allows a script, and the seed script exercises the same validation and versioning code. |
| OPT-2: live updates and notifications | Refetching on window focus and polling the queue are enough to reflect other users' changes. |
| OPT-3: dashboard and CSV export | Not in the minimum. |
| OPT-4: comparing versions, migrating a report to a new version | Not in the minimum; reports stay on their own version (A-5). |
| OPT-5: metrics and load testing | Not in the minimum; the framework's default request logging only. |
| Password reset and forced password change (A-23) | No email in scope; temporary passwords set by the admin are enough for the demo. |
| Reactivating a removed user (EC-USR-4) | Not in the brief; it's rejected with a clear message. |
| Auditing logins, and rate limiting sign-in | Not in the brief; listed as next steps for security. |
| Archiving after 3 years | Nothing reaches 3 years in an assessment; described only. |
| End-to-end and browser tests | The brief asks for tests of the core rules; those are tested at the service and API level. |
| Visual polish, mobile layouts, email or SMS, SSO, cloud deployment | Excluded by the brief. |

**If time runs short**, drop these nearly-free extras in this order before touching anything in the minimum:

1. Admin reassignment (FR-REV-10). Keep admin assignment of `submitted` reports.
2. Review-list filters beyond status, the date range and the field-value filter.
3. The stale-data indicator. Keep loading and error states.

---

## Functional requirements

### Users and tenants (FR-USR)

- [x] **FR-USR-1** Each user belongs to exactly one tenant.
- [x] **FR-USR-2** There are three roles, each scoped to a tenant: Admin, Inspector, Reviewer. **[min]**
- [x] **FR-USR-3** Users sign in, and act only within their own tenant and role. **[min]**
- [x] **FR-USR-4** Admins can add users to their tenant and give them a role. **[min]**
- [x] **FR-USR-5** Admins can change a user's role later.
- [x] **FR-USR-6** Admins can remove a user's role, or remove the user, later.
- [x] **FR-USR-7** Admins can see everything in their tenant, including the audit log.
- [x] **FR-USR-8** Inspectors can see only their own reports.
- [x] **FR-USR-9** Reviewers can see submitted reports.

### Templates (FR-TPL)

- [x] **FR-TPL-1** Each tenant defines its own inspection templates. Templates differ between tenants, so no fixed set of columns can be hard-coded.
- [x] **FR-TPL-2** A template has sections and fields. Each field has a type (text, number, date, select or yes/no), a required flag and simple rules (min/max, allowed values, max length).
- [x] **FR-TPL-3** A template has 50–150 fields across a few sections.
- [x] **FR-TPL-4** Admins create and update templates. A builder UI isn't needed; a script or API is enough.
- [x] **FR-TPL-5** Updating a template creates a new version.
- [x] **FR-TPL-6** Existing reports stay tied to the template version they were created with.
- [x] **FR-TPL-7** At least one template with 50+ fields, created by a script or API. **[min]**
- [x] **FR-TPL-8** At least one template update that creates a new version. **[min]**

### Reports (FR-REP)

- [x] **FR-REP-1** Inspectors create a draft report from the latest template version. **[min]**
- [x] **FR-REP-2** Inspectors can save partial progress on a draft. **[min]**
- [x] **FR-REP-3** Drafts can be edited freely, with no reason needed.
- [x] **FR-REP-4** Inspectors submit a report when it is complete. Submission validates the whole report. **[min]**
- [x] **FR-REP-5** Once a report is submitted, every edit must include a reason, which is recorded in the audit log. **[min]**
- [x] **FR-REP-6** Report statuses and transitions: `draft → submitted → in_review → approved | rejected`, and `rejected → draft` when sent back.
- [x] **FR-REP-7** Inspectors create, edit and submit only their own reports.

### Bulk import (FR-BLK)

- [x] **FR-BLK-1** An inspector uploads a CSV file in which each row is a report for one template.
- [x] **FR-BLK-2** A file can contain up to 10,000 rows.
- [x] **FR-BLK-3** The file is processed in the background, without blocking a web request. **[min]**
- [x] **FR-BLK-4** The user sees the import's progress. **[min]**
- [x] **FR-BLK-5** When the import finishes, the user sees a summary: rows created, rows failed, and the error for each failed row. **[min]**
- [x] **FR-BLK-6** Uploading the same file twice must not create duplicate reports.

### Review queue, assignment and decisions (FR-REV)

- [x] **FR-REV-1** Reviewers see a paginated list of reports. **[min]**
- [ ] **FR-REV-2** The list can be filtered and sorted by status, template, date range, inspector and assignee. **[min]**
- [x] **FR-REV-3** The list can be filtered by the value of at least one field inside the report, e.g. `roof_condition = poor`. **[min]**
- [ ] **FR-REV-4** Reviewers can search across all submitted reports.
- [x] **FR-REV-5** A reviewer can assign a submitted report to themselves. **[min]** (the minimum needs this or FR-REV-6)
- [x] **FR-REV-6** An admin can assign a report to a reviewer. **[min]** (the minimum needs this or FR-REV-5)
- [x] **FR-REV-7** When a report is assigned, its status moves to `in_review`.
- [x] **FR-REV-8** The assigned reviewer approves or rejects the report. **[min]**
- [x] **FR-REV-9** A reason is required for both approval and rejection. **[min]**
- [x] **FR-REV-10** An assigned report can be reassigned. The brief implies this through the "assigned or reassigned" audit event, but doesn't say who can reassign it or when.

### Audit log (FR-AUD)

- [x] **FR-AUD-1** Every significant action records who did it, when, what changed (old and new values) and the reason, where one is required.
- [x] **FR-AUD-2** User events: user added, role changed, user removed. **[min]**
- [x] **FR-AUD-3** Template events: template created, new version created. **[min]**
- [x] **FR-AUD-4** Report events: created; edited (with the changed fields, and the reason after submission); submitted; assigned or reassigned; approved or rejected (with the reason); sent back to draft. **[min]**
- [x] **FR-AUD-5** Reports created by bulk import produce audit entries too.
- [x] **FR-AUD-6** A report's page shows its full history. **[min]**
- [x] **FR-AUD-7** Admins can view and filter the audit log for their whole tenant. **[min]**
- [x] **FR-AUD-8** Audit entries can't be edited or deleted through the app.

### UI (FR-UI)

- [x] **FR-UI-1** The UI shows loading states.
- [x] **FR-UI-2** The UI shows error states.
- [x] **FR-UI-3** The UI shows when data is refreshing, and when it is stale.
- [x] **FR-UI-4** The UI reflects changes that other users make to the same reports.
- [x] **FR-UI-5** The UI shows bulk import progress and the import summary (see FR-BLK-4 and FR-BLK-5).
- [x] **FR-UI-6** The UI makes sensible choices about refreshing, caching and live updates of data from the backend.

---

## Non-functional requirements

### Security (NFR-SEC)

- [x] **NFR-SEC-1** Data never leaks across tenants. Two demo tenants show that their data stays separate. **[min]**
- [x] **NFR-SEC-2** Tenant isolation is guaranteed at the data layer, not only in the UI. **[your call]**
- [x] **NFR-SEC-3** Role checks are enforced on the server.
- [x] **NFR-SEC-4** Authentication works (basic login).
- [x] **NFR-SEC-5** No secrets, API keys or personal data in the repository or in the `ai/` exports.

### Performance and scale (NFR-PERF)

The system should be designed for the numbers below, but doesn't need to be run at this scale. Wherever the design would not hold up at a number, `DESIGN.md` says so.

- [ ] **NFR-PERF-1** 50 tenants.
- [ ] **NFR-PERF-2** 1,000 users in total, with up to 100 active at the same time.
- [x] **NFR-PERF-3** 50–150 fields per template (80 on average).
- [ ] **NFR-PERF-4** 1 million stored reports, about 80 million field values.
- [ ] **NFR-PERF-5** About 10,000 new reports per day, half of them from bulk uploads.
- [x] **NFR-PERF-6** Bulk uploads of up to 10,000 rows per file.
- [ ] **NFR-PERF-7** About 50,000 audit events per day, kept for at least 3 years.
- [x] **NFR-PERF-8** The review list responds in under 500 ms for the largest tenant.
- [x] **NFR-PERF-9** Indexes match the main query patterns; pagination and filtering are efficient.
- [ ] **NFR-PERF-10** Capturing audit events doesn't slow down normal saves. **[your call]**
- [ ] **NFR-PERF-11** The audit log stays fast to query as it grows. **[your call]**

### Reliability (NFR-REL)

- [x] **NFR-REL-1** Bulk uploads never block a web request.
- [x] **NFR-REL-2** Background jobs are idempotent: a job that runs twice causes no harm.
- [x] **NFR-REL-3** Background jobs recover from failing partway through.
- [x] **NFR-REL-4** No silent failures.
- [x] **NFR-REL-5** Transaction boundaries are correct.

### Data integrity (NFR-INT)

- [x] **NFR-INT-1** Concurrent edits are handled: two people saving the same report at once, or a reviewer acting while the inspector is editing.
- [x] **NFR-INT-2** Two reviewers can't take the same report. **[your call]**
- [x] **NFR-INT-3** Every change produces an audit entry, and none are missed. **[your call]**
- [x] **NFR-INT-4** Audit history can't be quietly changed later.
- [x] **NFR-INT-5** The status rules and the edit-with-reason rule are enforced, not just suggested by the UI.
- [x] **NFR-INT-6** Validation rules have one source of truth, shared by the UI form, the API and bulk import.
- [x] **NFR-INT-7** Input is validated, and errors are handled, in the UI, the API and the database.

### Maintainability (NFR-MNT)

- [x] **NFR-MNT-1** Each part of the project is focused on one job, with a clear separation of concerns.
- [x] **NFR-MNT-2** Business rules are independent of frameworks.
- [x] **NFR-MNT-3** The layout is one a new engineer can find their way around.
- [x] **NFR-MNT-4** Code is clean, readable and consistent, with no dead or copy-pasted code.
- [x] **NFR-MNT-5** Well-established libraries are used for solved problems (auth, validation, CSV parsing, job queues, migrations) rather than writing our own.
- [x] **NFR-MNT-6** There are tests for the core rules: validation, status changes, edit-with-reason, audit entries and tenant isolation. **[min]**
- [x] **NFR-MNT-7** Local setup takes one command, e.g. Docker Compose. **[min]**

### Usability (NFR-USE)

- [x] **NFR-USE-1** Single edits in the app get fast feedback.
- [x] **NFR-USE-2** The UI is plain and usable.
- [x] **NFR-USE-3** Errors are shown clearly to the user.

### Out of scope (stated by the brief)

Visual polish, mobile layouts, real email or SMS, cloud deployment, SSO, a template builder UI, and running at full scale.

### Optional: "Going further" (none required)

- [x] **OPT-1** Handling concurrent edits (e.g. optimistic locking), with a clear message in the UI.
- [ ] **OPT-2** Live updates to the review queue, or in-app notifications for assignments and decisions.
- [ ] **OPT-3** A dashboard with counts, or a background CSV export of the filtered list.
- [ ] **OPT-4** Comparing two template versions, or migrating a report to a newer version.
- [ ] **OPT-5** Logging, metrics or a simple load test.

---

## Assumptions (A): to confirm with the hiring team

These answer questions the brief leaves open. They are **not** from the brief. Tick an item once the hiring team has confirmed it, and note their answer if it differs. Items marked **[ask first]** would change the most if they're wrong, so ask about them before building those parts.

### Reports and workflow

- [ ] **A-1** *Who edits after submission.* Only the inspector who owns a report edits its values: freely in `draft`; in `submitted` with a reason, and only if the report still passes full validation. In `in_review`, `approved` and `rejected` the values are locked. Reviewers and admins never edit values; they only change status. *Risk if wrong:* low; reviewer edits are an easy permission to add later. (FR-REP-3, FR-REP-5)
- [ ] **A-2** *Who sends a rejected report back.* Rejecting leaves the report in `rejected`. The owning inspector, or an admin, then moves it back to `draft`. *Risk if wrong:* low; if rejection should go straight to draft, the inspector saves one click. (FR-REP-6)
- [ ] **A-3** *Assignee after send-back.* The assignee is cleared when a report goes back to `draft`. On resubmission the report re-enters the queue unassigned; the audit history keeps the earlier reviewer. *Risk if wrong:* low. (FR-REV-7)
- [ ] **A-4** *Approved is final.* An approved report can't be edited or change status. *Risk if wrong:* there's no way to correct an approved report; listed as a next step. (FR-REP-6)
- [ ] **A-5** *Template version of open drafts.* A draft stays on the template version it was created with, and is validated against that version. There's no migration to newer versions. *Risk if wrong:* low. (FR-TPL-6)
- [ ] **A-6** *No deletion.* Reports, including drafts, can't be deleted. *Risk if wrong:* abandoned drafts pile up; cosmetic.
- [ ] **A-7** *Reason granularity.* One reason per save after submission. The audit entry lists every changed field, with old and new values. *Risk if wrong:* low. (FR-REP-5, FR-AUD-4)

### Review queue

- [ ] **A-8** *Reassigning and releasing.* Only an admin reassigns an `in_review` report. A reviewer can't take a report that's already assigned, and can't release their own, because `in_review → submitted` isn't one of the brief's transitions. *Risk if wrong:* a report could get stuck if its reviewer is away, but an admin can always reassign it. (FR-REV-10)
- [ ] **A-9** *One role per user; admins don't decide.* Each user has exactly one role. Only the assigned reviewer approves or rejects; admins don't. *Risk if wrong:* changing to several roles per user later is a schema change. (FR-USR-2, FR-REV-8)
- [ ] **A-10** *What reviewers see.* Reviewers see every status except `draft`. *Risk if wrong:* low. (FR-USR-9)
- [ ] **A-11** *Field-value filters.* A field-value filter applies within one chosen template, across all of its versions; field keys stay the same between versions. Equality filters on select and yes/no fields are required; range filters on number and date fields are a stretch goal. *Risk if wrong:* medium; filtering by one field key across all templates at once needs a different index design. (FR-REV-3)
- [ ] **A-12** *Search.* The filtered, sortable list is the search. Full-text search is a next step. *Risk if wrong:* medium, if full-text search was expected. (FR-REV-4)
- [ ] **A-13** *Date filter and sorting.* The date range filters on `submitted_at`. The list sorts by `submitted_at` for reviewers and by `created_at` for admins, whose view includes drafts (API.md §7); never by field values, and never by `updated_at`, which changes on every save and would break stable paging (EC-REV-9). *Risk if wrong:* low. (FR-REV-2)
- [ ] **A-14** *Pagination.* Cursor (keyset) pagination, with no exact total count, because a count can't stay under 500 ms at 1M reports. *Risk if wrong:* the UI has no "page X of Y". (FR-REV-1, NFR-PERF-8)

### Bulk import

- [ ] **A-15** **[ask first]** *Status of imported rows.* A row that passes full validation is created as `submitted`. Failed rows create nothing. Each created report gets "created" and "submitted" audit entries. *Risk if wrong:* medium; creating drafts instead is a small change, but it changes the import flow. (FR-BLK-1, FR-AUD-5)
- [ ] **A-16** *Partial success.* Valid rows are created and invalid rows are reported. An import isn't all-or-nothing. *Risk if wrong:* low; implied by "rows created, rows failed". (FR-BLK-5)
- [ ] **A-17** **[ask first]** *What "the same file" means.* An identical file (same content hash) for the same template returns the earlier import's result. Each row also needs a `reference` column, unique per tenant and template, so a corrected re-upload creates only the rows that previously failed; duplicates inside one file are row errors. *Risk if wrong:* medium; the `reference` column is a format we're imposing. Hashing each row's contents instead would make a corrected row become a duplicate report. (FR-BLK-6)
- [ ] **A-18** *CSV format.* Headers are field keys. One template per file, chosen at upload and pinned to the latest version at that moment. Dates are `YYYY-MM-DD`. Yes/no accepts yes/no, true/false or 1/0, in any case. Select values must match an allowed value. An empty cell means no value. *Risk if wrong:* exports in other formats fail, but with clear errors for each row. (FR-BLK-1, NFR-INT-6)
- [ ] **A-19** *Create only.* An import never updates existing reports; a row whose reference already exists is skipped. The uploader owns the created reports. Files over 10,000 rows are rejected at upload. *Risk if wrong:* low. (FR-BLK-2)

### Users and login

- [ ] **A-20** *Login across tenants.* An email is unique within a tenant, not globally. Login asks for an organisation code, an email and a password. *Risk if wrong:* low, at the cost of one extra login field; making emails globally unique instead would need a migration to undo. (FR-USR-1, FR-USR-3)
- [ ] **A-21** *Removing a user.* Removing a user deactivates them: the row stays, sign-in is blocked and existing sessions are revoked. Their reports and audit history keep pointing at them. Any `in_review` reports they held stay assigned until an admin reassigns them. With one role per user, removing the role means the same thing. *Risk if wrong:* high, if users were hard-deleted instead, because audit history and report ownership would break. (FR-USR-6, FR-AUD-2)
- [ ] **A-22** *When role changes take effect.* On the user's next request. The server checks the current role on every request instead of trusting a long-lived token. *Risk if wrong:* high; a demoted or removed user would keep their access until the token expired. (FR-USR-5, NFR-SEC-3)
- [ ] **A-23** *Initial passwords.* The admin sets a temporary password when adding a user. There's no email and no reset flow. *Risk if wrong:* weak security; a forced password change on first login is a next step. (FR-USR-4)
- [ ] **A-24** *Admin self-protection and tenant creation.* An admin can't demote or remove themselves, so each tenant always has at least one admin. Tenants and their first admin are created by the seed script. *Risk if wrong:* a tenant could lock itself out. (FR-USR-5, FR-USR-6)

### Templates

- [ ] **A-25** *Template versions.* Each version is a complete, independent definition: fields can be added, removed or changed. Templates are never deleted. The only rules are the ones the brief lists; there are no cross-field rules. Sections are only for grouping. All roles can read templates. *Risk if wrong:* changing a field's type between versions affects filters (A-11). (FR-TPL-2, FR-TPL-5)

### Audit and concurrency

- [ ] **A-26** *What gets audited.* Only changes; reads and logins aren't audited. Anyone who can see a report can see its history. *Risk if wrong:* low; auditing logins is a next step. (FR-AUD-1, FR-AUD-6)
- [ ] **A-27** *Retention.* Nothing is deleted after 3 years. In the MVP the audit log is one plain table; partitioning it by month, so old months can be archived cheaply, is the documented next step (DATA_MODEL.md §5.7). *Risk if wrong:* low. (NFR-PERF-7)
- [ ] **A-28** *Concurrent saves.* Optimistic locking: the second save is rejected with a conflict error, and the UI offers to reload; changes are never merged. *Risk if wrong:* the user has to re-enter their changes. (NFR-INT-1, OPT-1)

---

## Edge cases (EC)

Expected behaviour for situations that will break the system if they're handled wrongly. Tick an item once it is handled **and** covered by a test. HTTP status codes are given where they matter to the client:

- `401`: not signed in.
- `403`: signed in, but not allowed.
- `404`: not found, or not visible to this user.
- `409`: conflict with the current state.
- `413`: request too large.
- `422`: invalid input.

A request that fails never changes data and never writes an audit entry.

### Users and access (EC-USR)

- [x] **EC-USR-1** *User removed while signed in.* Their next request gets `401` and their sessions are revoked. The UI returns to the sign-in page with a message. Anything they already saved stays saved. (A-21, A-22)
- [x] **EC-USR-2** *Role changed while signed in.* Their next request uses the new role. Actions the new role doesn't allow get `403`. On a `403`, the UI reloads the current user and updates its navigation. (A-22)
- [x] **EC-USR-3** *Admin demotes or removes themselves.* Rejected with `409`, with a message that the tenant needs at least one admin. (A-24)
- [x] **EC-USR-4** *Admin adds an email that already exists in the same tenant.* Rejected with `409`, including when the existing user has been removed; reactivating a removed user is out of scope. The same email in another tenant is allowed. (A-20)
- [x] **EC-USR-5** *Failed sign-in.* A wrong organisation code, an unknown email, a wrong password or a removed user all get the same generic error. The error never reveals which part was wrong, or whether the account exists. (A-20)
- [x] **EC-USR-6** *Missing, expired or tampered session.* `401` on every protected endpoint.
- [x] **EC-USR-7** *Reviewer removed while holding `in_review` reports.* The reports stay assigned to them and appear for the admin to reassign. (A-8, A-21)

### Tenant isolation and permissions (EC-TEN)

- [x] **EC-TEN-1** *Another tenant's ID in the URL* (a report, template, user, import or audit entry). `404`, exactly as if the ID didn't exist. No data leaks and nothing reveals that the ID exists.
- [x] **EC-TEN-2** *Another tenant's ID in the request body* (an assignee, a template when creating a draft, a user when changing a role). `422`, and nothing is stored. The database also rejects it through composite tenant keys.
- [x] **EC-TEN-3** *Another tenant's ID in a list filter* (template, inspector or assignee). Empty results, never the other tenant's rows.
- [x] **EC-TEN-4** *Data access without tenant context* (for example, a code path that forgot to set it). The query returns nothing or fails; it never returns rows from all tenants.
- [x] **EC-TEN-5** *Background job.* The tenant comes from the job record, never from the file contents. The job reads and writes only that tenant's data.
- [x] **EC-TEN-6** *Inspector opens another inspector's report in the same tenant.* `404`. (FR-USR-8)
- [x] **EC-TEN-7** *Reviewer opens a draft.* `404`. (A-10)
- [x] **EC-TEN-8** *An endpoint is called directly, bypassing the UI, by a role that isn't allowed* (for example, an inspector calling assign or approve). `403`. The UI hiding the button is never the only check. (NFR-SEC-3)

### Templates (EC-TPL)

- [x] **EC-TPL-1** *Invalid template definition* (duplicate field keys, an unknown type, min greater than max, a select field with no options, an allowed value that doesn't match the field's type). `422` listing every problem, and nothing is created.
- [x] **EC-TPL-2** *Two admins update the same template at once.* One update creates the next version. The other gets `409` and must retry from the latest version. Version numbers never collide or skip.
- [x] **EC-TPL-3** *A draft is created while a new version is being published.* The draft gets whichever version was fully committed. A partly written version is never visible.
- [x] **EC-TPL-4** *Report on an old template version.* Opening, editing and submitting it all use its own version's fields and rules. Newer versions don't affect it. (FR-TPL-6, A-5)
- [x] **EC-TPL-5** *A field is added, removed or changes type between versions.* A field-value filter matches only reports whose version has that field with a compatible type. Other reports simply don't match; there's no error. (A-11, A-25)

### Reports (EC-REP)

- [x] **EC-REP-1** *Two saves of the same report at once* (two people, or two tabs). The first save wins. The second gets `409` with the current version, and the UI offers to reload. Nothing is merged, and the rejected save writes no audit entry. (A-28)
- [x] **EC-REP-2** *A reviewer acts while the inspector is editing a submitted report.* Whichever commits first wins. If the report was assigned first, the inspector's save gets `409` because it's now `in_review` and locked. If the save was first, the assignment goes ahead and the reviewer sees the saved content. (A-1)
- [x] **EC-REP-3** *Edit after submission with no reason, or only whitespace.* `422`, and nothing is saved. (FR-REP-5)
- [x] **EC-REP-4** *Edit after submission that changes nothing.* Nothing is saved and no audit entry is written. The response says explicitly that there were no changes.
- [x] **EC-REP-5** *Edit after submission that leaves the report invalid* (for example, clearing a required field). `422`. A submitted report must always pass full validation. (A-1)
- [x] **EC-REP-6** *Edit while `in_review`, `approved` or `rejected`.* `409`: the report is locked in this status. (A-1, A-4)
- [x] **EC-REP-7** *Saving a draft with a wrongly typed or out-of-range value* (text in a number field, too long, not an allowed value). `422`, with an error for each field. Required fields aren't checked until submission.
- [x] **EC-REP-8** *Submitting an incomplete or invalid report.* `422` listing every failing field at once. The status stays `draft`.
- [x] **EC-REP-9** *Submit sent twice* (a double click or a client retry). The first moves the report to `submitted`. The second gets `409` because the report is no longer a draft. Only one audit entry is written.
- [x] **EC-REP-10** *A transition that isn't allowed* (approving a draft, submitting an approved report, sending back a report that isn't rejected). `409`, with the current status.
- [x] **EC-REP-11** *Send-back by someone other than the owner or an admin.* `403`. (A-2)
- [x] **EC-REP-12** *Unknown field key in a save.* `422`. Unknown fields are never silently dropped.
- [x] **EC-REP-13** *Request body larger than the limit.* `413`.

### Bulk import (EC-BLK)

- [x] **EC-BLK-1** *Bad header* (an unknown column, a duplicated column, a missing column for a required field, a missing `reference` column). The whole file is rejected before any row is processed. The response lists every header problem, and no reports are created. (A-17, A-18)
- [x] **EC-BLK-2** *Empty file, header only, not a CSV, or an unreadable encoding.* Rejected with a clear error, and nothing is created. A UTF-8 byte-order mark (BOM), surrounding whitespace in headers and CRLF line endings are accepted.
- [x] **EC-BLK-3** *More than 10,000 rows, or a file over the size limit.* Rejected at upload with `413` or `422`, and no job is started. (A-19)
- [x] **EC-BLK-4** *Some bad rows.* Valid rows are created. Each failed row is listed with its row number, the field and the error. The job ends as completed, not failed. (A-16)
- [x] **EC-BLK-5** *Every row is bad.* The job completes with 0 created and every row's error listed.
- [x] **EC-BLK-6** *A malformed row* (the wrong number of columns, a broken quote). That row fails with a parse error, and later rows carry on if the parser can recover. If it can't, the file is rejected, naming the line where it went wrong.
- [x] **EC-BLK-7** *Duplicate `reference` within one file.* The first row is processed. Later rows with the same reference fail as duplicates. (A-17)
- [x] **EC-BLK-8** *A row's `reference` was already imported earlier.* The row is skipped and reported as "already imported", separately from failures, and nothing is updated. (A-19)
- [x] **EC-BLK-9** *The same file uploaded twice.* The second upload returns the first import's result. No new job, reports or audit entries are created. This also holds when both uploads arrive at the same moment. (A-17, FR-BLK-6)
- [x] **EC-BLK-10** *A corrected file is re-uploaded.* Only rows not already imported are created. Rows that succeeded before are skipped. (A-17)
- [x] **EC-BLK-11** *The worker crashes halfway.* The job is retried and continues from the progress already committed. Rows committed before the crash aren't duplicated, and the final summary counts each row exactly once.
- [x] **EC-BLK-12** *The same job runs twice* (duplicate delivery or two workers). Only one run processes rows at a time. Even if both run, unique references prevent duplicate reports and audit entries, and progress isn't double-counted.
- [x] **EC-BLK-13** *A job keeps failing* (for example, the database is unavailable). After a limited number of retries the job is marked failed, and the UI shows the error. Rows already created stay created and are counted in the summary; nothing fails silently.
- [x] **EC-BLK-14** *The template is updated during an import.* The import keeps validating against the version pinned at upload. (A-18)
- [x] **EC-BLK-15** *The uploader is removed, or their role changes, during an import.* The import finishes, and its reports are owned by the uploader, who had permission at upload time.
- [x] **EC-BLK-16** *The user leaves the page during an import.* The job carries on. Progress and the summary are read from the server whenever the user returns.

### Review queue and decisions (EC-REV)

- [x] **EC-REV-1** *Two reviewers assign the same report to themselves at once.* Exactly one succeeds. The other gets `409` saying the report is already taken, and their queue refreshes. (NFR-INT-2)
- [x] **EC-REV-2** *An admin assigns a report while a reviewer is self-assigning it.* Same as EC-REV-1: the first to commit wins, and the other gets `409`.
- [x] **EC-REV-3** *Self-assigning a report that isn't `submitted`.* `409`, with the current status.
- [x] **EC-REV-4** *An admin assigns a report to someone who isn't an active reviewer in the tenant.* `422`.
- [x] **EC-REV-5** *An admin reassigns an `in_review` report.* The assignee changes, and a "reassigned" audit entry records the old and new reviewer. (A-8)
- [x] **EC-REV-6** *A decision from a reviewer who isn't the assigned one* (including one who was just reassigned away). `403`.
- [x] **EC-REV-7** *Approve or reject with no reason, or only whitespace.* `422`. (FR-REV-9)
- [x] **EC-REV-8** *Two decisions at once* (a double click, or approve and reject racing). Exactly one is applied. The other gets `409`, and only one audit entry is written.
- [x] **EC-REV-9** *Paging while data changes.* Cursor pagination never shows a row twice and never skips a row that still matches the filter, because ties in the sort order are broken by ID. A report whose status changes may drop out of the filtered list. (A-14)
- [x] **EC-REV-10** *An invalid filter or cursor* (an unknown field key, a value of the wrong type, a "from" date after the "to" date, a tampered cursor). `422` with a clear message, never `500`.
- [x] **EC-REV-11** *A filter with no matches.* An empty list, and the UI shows an empty state.

### Audit log (EC-AUD)

- [x] **EC-AUD-1** *The audit write fails.* The whole change is rolled back. A change never exists without its audit entry. (NFR-INT-3)
- [x] **EC-AUD-2** *Changing or deleting an audit entry.* The app has no way to do it. The app's database role is also denied UPDATE and DELETE on the audit table. (FR-AUD-8, NFR-INT-4)
- [x] **EC-AUD-3** *Bulk import.* Each created report gets its audit entries in the same transaction as the report. A retried job writes no duplicate entries. (FR-AUD-5)
- [x] **EC-AUD-4** *Audit entries by a user who was later removed.* The entries stay, and still show who that user was. (A-21)

### UI (EC-UI)

- [x] **EC-UI-1** *A network error or a `500`.* An error message with a retry option. Form values the user typed are kept.
- [x] **EC-UI-2** *A `409` conflict on save.* A message that someone else changed the report, with an option to reload. The user's unsaved values stay visible until they choose.
- [x] **EC-UI-3** *A `422` from the server.* Errors appear next to the fields they belong to, using the same messages as validation in the browser.
- [x] **EC-UI-4** *A slow request.* A loading state is shown, and action buttons are disabled while the request is in flight, which prevents double submits.
- [x] **EC-UI-5** *Data changed by someone else.* The list and report views refresh (on focus or on a timer) and show when what's on screen may be stale.
- [x] **EC-UI-6** *The import progress page is reloaded.* Progress picks up again from the server's state.

---

## How the work is assessed (ASM)

- [ ] **ASM-1** The result is a working, production-minded version of InspectHub.
- [ ] **ASM-2** Scope is chosen deliberately: build a smaller set of things deeply and well, and write down what would come next. "A smaller system with clear reasoning beats a large one held together loosely."
- [ ] **ASM-3** AI coding tools are used throughout, and most of the code is expected to be AI-assisted.
- [ ] **ASM-4** What gets assessed is how we direct, review and correct the AI: clear direction, critical review, verification of what the AI produced, and honest notes.
- [ ] **ASM-5** The design questions (DQ-1 to DQ-10) will be discussed with the assessors, so `DESIGN.md` must hold up in that conversation.

---

## Deliverables (DEL)

Deadline: end of day, Sunday 13 December 2026.

- [x] **DEL-1** A link to a public GitHub repository.
- [x] **DEL-2** Source code: backend, frontend, background workers and migrations.
- [x] **DEL-3** `README.md`: one-command setup, how to load demo data, test logins for each role, how to run tests.
- [x] **DEL-4** `DESIGN.md` (2–4 pages): architecture diagram, data model, main queries and indexes, answers to the design questions below, and what we'd do next.
- [x] **DEL-5** `DESIGN.md` explains the choice of language, frameworks, database and libraries, and why.
- [x] **DEL-6** `DESIGN.md` compares the simple approach with the chosen one for each main decision, and says where the design wouldn't hold up at the target scale.
- [x] **DEL-7** Assumptions are written down.
- [x] **DEL-8** Demo data: two tenants, a template and a handful of reports. **[min]**
- [x] **DEL-9** Tests for the core rules (see NFR-MNT-6).
- [x] **DEL-10** `ai/`: full exports of the AI conversations, including the planning and research chats, as Markdown, JSON or the tool's own export format. If a tool can't export, screenshots or copied text are acceptable.
- [x] **DEL-11** `ai/AI_NOTES.md`: how the AI tools were used; 3–5 moments where the AI was wrong or suboptimal, and how that was noticed and corrected; anything deliberately written or rewritten by hand.
- [x] **DEL-12** Secrets, API keys and personal data removed before sharing.
- [x] **DEL-13** Commits made along the way with meaningful messages, not squashed into one.

---

## Design questions to answer in DESIGN.md (DQ)

Where something wasn't built, the answer describes how it would be.

- [x] **DQ-1** Data model: how are templates, reports and field values stored? What did we reject, and why?
- [x] **DQ-2** Queries and indexes: what are the main read and write queries, and which indexes support them? How does the review list query stay fast at 1 million reports?
- [x] **DQ-3** Field-value filters: how does filtering on a value inside a report work efficiently when every template is different?
- [x] **DQ-4** Concurrent edits: what happens when two people save the same report at once, or a reviewer acts while the inspector is editing?
- [x] **DQ-5** Sync vs async: what runs in the request, what runs in the background, and why? What happens if a background job fails halfway or runs twice?
- [x] **DQ-6** UI and fresh data: how does the UI show progress and pick up changes made by others? When does it re-fetch?
- [x] **DQ-7** Validation: where are the rules defined, and how do the form, the API and bulk import stay consistent?
- [x] **DQ-8** Security: where are role checks enforced, and how is tenant isolation guaranteed?
- [x] **DQ-9** Structure: how is the code organised, and where do business rules live?
- [x] **DQ-10** Audit: how do we make sure every change produces an audit entry, including from bulk imports, and how does the audit log stay fast to query as it grows?
