
❯ This folder is empty except for the assessment brief,
  "Graph-AI-Implementation-Assessment InspectHub.pdf". I'm going to build this
  project here with your help, step by step. Before anything else, set up the
  basics: a .gitignore for a Node project (node_modules, .env, uploads,
  coverage, dist), plus empty docs/ and ai/ folders with a .gitkeep in each.
  Don't create any code or docs yet. Should I commit the brief PDF to a public
  repo, or keep it out of git?

⏺ Bash(cat > .gitignore <<'EOF'
      # Dependencies…)
  ⎿  (No output)

⏺ I set up the basics and created no code or docs.

  - .gitignore: ignores node_modules/, .env (plus .env.* variants, with
    .env.example still allowed), uploads/, coverage/ and dist/. I also added a
    few standard extras: *.log, npm/yarn debug logs and .DS_Store.
  - docs/.gitkeep and ai/.gitkeep create the two empty folders.

  Nothing is committed yet. Git currently sees .gitignore, ai/ and docs/ as new
  files.

  On the brief PDF: keep it out of git.
  - Companies usually write assessment briefs for one candidate. They often
    reuse them, so publishing one can break their terms, even if nobody said so.
  - Anything committed to a public repo stays in its history and can be copied
    or indexed, even if you delete it later.
  - Reviewers already have the brief. In your README you can say "built against
    the InspectHub assessment brief", or summarise the requirements in your own
    words in docs/.

  I've already added Graph-AI-Implementation-Assessment*.pdf to .gitignore, so
  the PDF stays on your machine but out of git. If you get explicit permission
  to publish it, delete that line.

❯ I have a take-home assessment. The brief is
  "Graph-AI-Implementation-Assessment InspectHub.pdf" in this folder. Read it
  and explain in plain words what they want me to build, what the minimum scope
  is, and what they'll actually be grading. Keep it short, I just want to make
  sure I understand it.

⏺ Bash((pdftotext -layout "Graph-AI-Implementation-Assessment InspectHub.pdf" -
      2>/dev/null || echo NO_PDFTOTEXT) | head -400)
  ⎿  (No output)

  Read 1 file (ctrl+o to expand)

⏺ What they want: InspectHub, a small web app where several companies
  ("tenants") run inspections. Each company has its own long forms (templates of
  50–150 fields). Inspectors fill in reports, either one at a time or in bulk
  from a CSV. Reviewers work through a queue and approve or reject reports.
  Every change is recorded in an audit log. You need a backend, a frontend, a
  background worker and a database. The tech stack is your choice, but you have
  to justify it.

  Minimum scope (must work end to end):
  1. Sign-in with three roles: admin, inspector and reviewer. Admins add users
     and assign roles. There are two tenants, and neither can ever see the
     other's data.
  2. One template with 50+ fields, created by a script or API. Updating it
     creates a new version, and existing reports stay on their old version.
  3. Inspector flow: create a draft, save it, then submit with full validation.
     After submission, every edit needs a reason. Statuses go draft → submitted
     → in_review → approved/rejected, and a rejected report can go back to
     draft.
  4. Bulk CSV import of up to 10k rows, run in the background. It shows progress
     and errors for each row, and uploading the same file twice must not create
     duplicates.
  5. Review queue: paginated and filterable by status, template, dates,
     inspector and assignee, plus at least one value inside the report (e.g.
     roof_condition = poor). Reviewers assign reports to themselves, or an admin
     assigns them. Approve and reject both need a reason.
  6. Audit log that can't be edited, covering users, templates and reports. It
     shows on each report's page, and admins get a tenant-wide view.
  7. Small demo data, tests for the core rules, and a one-command setup (e.g.
     Docker Compose).

  What they actually grade: the brief says outright that they care less about
  how much you build and more about how you approach it.
  - Data model and indexes for scale. You design for 1M reports and 80M field
    values but don't have to run at that size. The key decision is how to store
    wide, per-tenant fields: a JSON column, one row per field value, or a column
    per field. They want you to compare the options.
  - Concurrency and async. Two people saving the same report at once, two
    reviewers grabbing the same report, and background jobs that can safely run
    twice or recover from a crash.
  - One source of validation rules shared by the form, the API and the CSV
    import.
  - Security. Role checks and tenant isolation enforced on the server and at the
    data layer, not just in the UI.
  - Code structure. Business rules kept separate from frameworks, standard
    libraries rather than custom-built ones, tests, and no dead code.
  - UI behaviour. It should visibly show loading, errors, refreshing and stale
    data. Visual polish doesn't matter.
  - DESIGN.md (2–4 pages) answering their 10 listed questions, with trade-offs
    and what you'd do next.
  - How you use AI. Put your full chat exports in ai/, including planning chats
    like this one. Then write ai/AI_NOTES.md covering 3–5 moments where the AI
    was wrong and how you caught it, plus anything you wrote yourself.
  - Commit history. Commit regularly with real messages and don't squash. They
    read the history.

  Deadline: the end of Sunday, 13 December. Today is Friday the 11th, so you
  have about 2½ days. They openly prefer a smaller system with clear reasoning
  over a big loose one. Optional extras like live updates and dashboards are
  worth considering only once the minimum is solid.

  Before you share the ai/ exports, remove any personal data from them, such as
  your email.

❯ What are the genuinely hard parts of this problem? Not the CRUD, the parts
  that will break if I get them wrong.

⏺ These are the parts where a wrong choice either breaks the system or is
  expensive to change later. Most of them come down to doing things in the right
  order inside one database transaction.

  1. Storing wide, per-tenant data so it stays filterable

  This decision affects every other part of the system.
  - One row per field value: 1M reports becomes 80M rows. Filtering on two
    fields means a self-join for each one, and saving a report means rewriting
    80 rows.
  - One JSON column per report: cheap to read and write. But a filter like
    roof_condition = poor only stays fast with the right index, such as a GIN
    index on JSONB using the containment operator (@>). Range filters ("score <
    3") and sorting on a field inside the JSON don't get that help for free.
  - Column per field: fails immediately, because every tenant's templates are
    different.

  What breaks is the review list at 1M reports: tenant, status, assignee and
  dates, plus a field-value filter, plus sorting and pagination, all under 500
  ms. Three things matter for that:
  - Every index should start with tenant_id.
  - Paginate with a cursor (keyset), not OFFSET.
  - Don't run an exact COUNT(*) on every page.

  Decide early how field-value filters reach an index. Either use JSONB
  containment for equality filters, or keep a narrow side table of only the
  fields marked filterable.

  2. Race conditions on status changes

  The classic bug is to read the report, check its status in code, then write.
  Two reviewers click "assign to me" at the same moment and both succeed. Make
  each status change a single conditional update, for example:

  UPDATE … SET status='in_review', assignee=$me WHERE id=$id AND
  status='submitted' AND assignee IS NULL

  If zero rows change, the claim failed and you return a conflict. Edits need a
  version number checked the same way (optimistic locking). Otherwise two people
  saving the same report silently overwrite each other, and an inspector's edit
  could land on a report the reviewer just approved.

  You also have to decide a rule the brief leaves open: who can edit a report in
  each status. For example, can the inspector edit while it's in_review? Write
  that decision down.

  3. An audit log that can't miss entries or be changed

  - Nothing missed: write the audit entry in the same transaction as the change.
    Never write it "after save" or through a queue that can drop messages.
    Compute the old and new values from the row you locked, not from what the
    client sent.
  - Can't be changed: enforce it in the database. Remove UPDATE and DELETE
    permission from the app's database role, or add a trigger that rejects them.
    A rule only in application code doesn't count.
  - Size: 50k events a day for 3 years is about 55M rows. Partition the table by
    month and index on (tenant, entity, entity id, time).
  - Bulk imports produce up to 10k audit entries per file. They need to be
    inserted in batches, or they slow the import down.

  4. Bulk import that is idempotent and survives crashes

  Your job queue will deliver each job at least once, so a job can run twice or
  die halfway through.
  - Progress: store it in the database, never in memory.
  - Batches: commit in chunks so a crash doesn't throw away everything done so
    far.
  - "Same file twice": a file hash catches an exact re-upload, but not the
    realistic case. The user fixes the 40 failed rows and re-uploads the whole
    file, and the 9,960 rows that already succeeded must not be created again.
    That needs a key for each row and a unique constraint (ON CONFLICT DO
    NOTHING), so that retrying the job or re-uploading the file both just work.
  - Template version: pin the version when the file is uploaded, so an admin
    updating the template mid-import doesn't change the rules halfway through.

  5. Tenant isolation at the data layer

  One missing WHERE tenant_id = … leaks data. Two common mistakes:
  - Cross-tenant references: checking only the report's tenant doesn't stop it
    pointing at another tenant's template or assignee. Composite foreign keys on
    (tenant_id, id) block that.
  - Row-level security (RLS) in Postgres is a strong guarantee, but it has
    traps:
    - Set the tenant with SET LOCAL, or the setting leaks to the next request
      through the connection pool.
    - The table owner bypasses RLS unless you use FORCE ROW LEVEL SECURITY.
    - Background workers must set the tenant too.

  6. One set of validation rules for the form, the API and CSV import

  The rules come from template data, not from code. That means one function that
  turns a template version into a validator, and that function must run in the
  browser, the API and the worker. Two places this goes wrong:
  - Drafts vs submission: drafts check only field types; submission also
    enforces required fields. That split has to be the same everywhere.
  - Converting CSV text into typed values: "Yes", "yes", "Y" and "1", or
    03/04/2026 vs 2026-04-03. If the CSV converter and the form disagree, the
    same data passes in one place and fails in the other. Always validate a
    report against its own template version, not the latest one.

  Order of attack, given about 2½ days

  1. Data model and indexes. Everything else depends on them.
  2. Status changes as conditional updates, with the audit entry in the same
     transaction. One pattern covers parts 2 and 3.
  3. Tenant isolation built in from the first migration, because it's painful to
     add later.
  4. Bulk import last, because it reuses the validator and the transaction
     pattern.

  The UI keeping data fresh (polling or live updates) is visible to graders but
  low risk. It's easy to add once the backend behaves correctly.

❯ Create docs/REQUIREMENTS.md. Split it into functional requirements (grouped:
  users and tenants, templates, reports, bulk import, review queue, audit log,
  UI) and non-functional requirements (security, performance and scale numbers
  from the brief, reliability, data integrity, maintainability, usability).
  Give each one an id like FR-REP-3 or NFR-SEC-1 and a checkbox. Only what the
  brief says. Then add the deliverables and the 10 design questions as
  checklists too.

⏺ Write(REQUIREMENTS.md)
  ⎿  Wrote 193 lines to REQUIREMENTS.md
      1 # InspectHub — Requirements
      2
      3 Requirements taken from the assessment brief, and nothing beyond
        it. Items tagged **[min]** are part of the brief's "Minimum expec
        ted (working, end to end)" scope. Untagged items come from the re
        st of the brief: the feature descriptions, the scale table and th
        e evaluation criteria.
      4
      5 Our own assumptions and design decisions are recorded in `DESIGN.
        md`, not here.
     … +188 lines (ctrl+o to expand)

⏺ Written for: you and the assessment reviewers who will read the repo.

  I created docs/REQUIREMENTS.md. Every item has an ID and a checkbox, and it
  contains only what the brief says.

  - Functional requirements: 51 items, grouped into users and tenants (USR),
    templates (TPL), reports (REP), bulk import (BLK), review queue (REV), audit
    log (AUD) and UI.
  - Non-functional requirements: 33 items, grouped into security (SEC),
    performance and scale (PERF), reliability (REL), data integrity (INT),
    maintainability (MNT) and usability (USE). The PERF group carries every
    number from the brief's scale table.
  - Checklists: 13 deliverables (DEL-1 to 13) and the 10 design questions (DQ-1
    to 10).

  A few judgment calls you may want to check:

  - [min] tags. I marked the items that are in the brief's minimum scope, so you
    can see the must-haves at a glance. Note that the minimum only needs either
    reviewer self-assignment or admin assignment (FR-REV-5/6). Tag FR-REV-5 and
    FR-REV-6 are both marked, with that noted next to them.
  - Two items come from less obvious places in the brief:
    - FR-AUD-5 (bulk imports produce audit entries) comes from design
      question 10.
    - FR-REV-4 (search across submitted reports) comes from the overview
      paragraph.
  - Extra sections. I added the brief's "Not needed" list and its "Going
    further" list (OPT-1 to 5), because they define the scope boundary. Delete
    them if you'd rather keep the file strictly to what you asked for.
  - No assumptions yet. The brief asks you to write assumptions down, but none
    are in this file. I'll keep them for DESIGN.md.

  Nothing is committed yet. The brief says reviewers read the commit history, so
  a natural first commit would be the scaffolding plus this file, with a
  message like "Add project scaffolding and requirements from brief".

  Should I commit the scaffolding and docs/REQUIREMENTS.md to git now?

❯ Go through the brief once more and list anything that's in the PDF but
  missing from REQUIREMENTS.md.

⏺ I went back through all 8 pages of the brief and compared it line by line with
  docs/REQUIREMENTS.md. All the features, scale numbers, minimum-scope items,
  deliverables and design questions are covered. What's missing is mostly
  framing and how they'll grade, plus one gap in the features.

  Missing

  1. "Production-minded." The opening sentence asks for "a working,
     production-minded version". That phrase sets the quality bar, and it isn't
     in the file.
  2. Scope chosen deliberately. "Choose what to build deeply, build it well, and
     write down what you'd do next. A smaller system with clear reasoning beats
     a large one held together loosely." The evaluation table repeats this
     under problem framing: "scope chosen deliberately". DEL-4 has "what we'd do
     next", but nothing says the scope itself must be a deliberate, explained
     choice.
  3. Caching in the UI. The grading table says "sensible refresh, caching and
     live-update choices". FR-UI covers loading, errors, refreshing and stale
     data, but not caching.
  4. Reassigning a report. The audit list includes "assigned or reassigned",
     which implies a report can be reassigned. No functional requirement says
     who can reassign, or when.
  5. How AI use is assessed. The file has the ai/ deliverables but not these:
     - You're "expected to use AI coding tools throughout", and "most of the
       code" is expected to be AI-assisted.
     - The grading is on "clear direction, critical review, verification of what
       the AI produced, honest notes".
  6. Export format for AI chats. Use Markdown, JSON or the tool's own export
     format. If a tool can't export, screenshots or copied text are acceptable.
  7. Design questions are interview material. "These are the questions we'll
     discuss with you." Expect a follow-up conversation where you defend
     DESIGN.md.
  8. Process details:
     - The brief was shared on Tuesday 8 December.
     - Clarifying questions go by reply to the original email, and asking
       doesn't count against you.
     - If you're unsure, make an assumption, note it and keep going.

  In the file, but stronger than the brief

  The brief says its italic "Your call" notes "aren't requirements". Several of
  my items turn those notes into firm requirements:

  ┌─────────────┬──────────────────────┬────────────────────────────────────┐
  │    Item     │    What it states    │    What the brief actually says    │
  ├─────────────┼──────────────────────┼────────────────────────────────────┤
  │             │ Tenant isolation at  │ Only the italic note; the grading  │
  │ NFR-SEC-2   │ the data layer       │ table says "tenant isolation that  │
  │             │                      │ holds"                             │
  ├─────────────┼──────────────────────┼────────────────────────────────────┤
  │ NFR-INT-2   │ Two reviewers can't  │ Asked as a question ("what stops   │
  │             │ take the same report │ two reviewers…")                   │
  ├─────────────┼──────────────────────┼────────────────────────────────────┤
  │ NFR-INT-3   │ No audit entries are │ Italic note only                   │
  │             │  missed              │                                    │
  ├─────────────┼──────────────────────┼────────────────────────────────────┤
  │ NFR-PERF-10 │ Audit doesn't slow   │ Italic note only                   │
  │             │ down saves           │                                    │
  ├─────────────┼──────────────────────┼────────────────────────────────────┤
  │ NFR-PERF-11 │ Audit log stays fast │ Design question 10                 │
  │             │  to query            │                                    │
  └─────────────┴──────────────────────┴────────────────────────────────────┘

  The grading table and design questions strongly imply all five, so I'd keep
  them. I'd mark them as coming from the "Your call" notes so the file still
  contains only what the brief states.

  I can make these changes:
  - Add items 1–7 to REQUIREMENTS.md, as a short "How we're graded" section plus
    new IDs FR-REV-10 (reassignment) and FR-UI-6 (caching).
  - Tag the five items in the table.

  Item 8 is process information, so it belongs in your notes rather than the
  requirements.

  Should I make these additions to docs/REQUIREMENTS.md?

❯ yes

⏺ Bash(cd /Users/me/Desktop/Graphai/docs && python3 - <<'EOF'
      p='REQUIREMENTS.md'…)
  ⎿  (No output)

⏺ I've made those changes to docs/REQUIREMENTS.md.

  - New section, "How the work is assessed" (ASM-1 to ASM-5): it sits before the
    deliverables and covers:
    - the "production-minded" bar;
    - choosing scope deliberately;
    - using AI throughout;
    - how your AI use is graded;
    - the design questions being discussed with you in a follow-up conversation.
  - FR-REV-10: an assigned report can be reassigned. It notes that the brief
    only implies this through the "assigned or reassigned" audit event and
    doesn't say who can reassign or when.
  - FR-UI-6: sensible choices about refreshing, caching and live updates.
  - DEL-10: now names the accepted export formats (Markdown, JSON or the tool's
    own format), with screenshots or copied text as the fallback.
  - New tag: the five items in the table (NFR-SEC-2, NFR-PERF-10, NFR-PERF-11,
    NFR-INT-2, NFR-INT-3) are now marked [your call]. A line at the top explains
    what the tag means.

  As agreed, I left out the process details: when the brief was shared, and how
  to send clarifying questions.

  Nothing is committed yet.

❯ Now list what the brief leaves open or doesn't mention at all. For each: the
  question, a sensible assumption, and the risk if the assumption is wrong.
  Think about things like who can edit a report once it's in review, who sends
  a rejected report back, what status CSV rows get, what "same file" means,
  what "remove a user" means, and how login works when emails might repeat
  across companies.

⏺ Here are the gaps I found, grouped by area. Each one has the question, the
  assumption I'd make, and what goes wrong if that assumption is wrong. I
  avoided assumptions that would add new status transitions, because the brief
  fixes the status rules.

  Reports and workflow

  1. Who can edit a report once it's submitted, and in which statuses?
  - Assume: only the inspector who owns the report can edit its values:
    - draft: freely.
    - submitted: with a reason, and the edit must still pass full validation.
    - in_review, approved, rejected: locked. Reviewers and admins never edit
      values; they act on status.
  - Risk: low. If graders expect reviewers to correct values themselves, that's
    an easy permission to add later. Locking in_review also means a reviewer
    never approves content that changed while they were reading it.

  2. Who sends a rejected report back to draft?
  - Assume: rejecting leaves the report in rejected, so the reason and the state
    stay visible and filterable. The owning inspector, or an admin, then sends
    it back to draft to rework it.
  - Risk: low. If the brief meant rejection to go straight back to draft, it
    costs the inspector one extra click. The reverse mistake would be worse:
    going straight to draft would lose the rejected state from the queue.

  3. What happens to the assignee when a report goes back to draft and is
  resubmitted?
  - Assume: the assignee is cleared when the report goes back to draft. On
    resubmission it re-enters the queue unassigned. The audit history keeps the
    earlier reviewer.
  - Risk: low. A "send it back to the same reviewer" rule could be added later.

  4. Is approved final?
  - Assume: yes. No edits and no further status changes.
  - Risk: there's no way to correct an approved report. I'd list that under
    "what's next" rather than invent a status.

  5. What if the template gets a new version while a draft is open?
  - Assume: the draft stays on its version and is validated against it. There's
    no migration to the new version (that's optional item OPT-4).
  - Risk: low. Old drafts just carry on under the old rules.

  6. Can reports be deleted?
  - Assume: no, not even drafts. The brief never mentions deletion, and deletion
    conflicts with full accountability.
  - Risk: abandoned drafts pile up. That's cosmetic.

  7. After submission, is there one reason per save or one per field?
  - Assume: one reason per save. The audit entry lists every field that changed,
    with old and new values.
  - Risk: low.

  Review queue

  8. Who can reassign a report, and can a reviewer release one they've taken?
  - Assume: only an admin can reassign an in_review report to another reviewer.
    A reviewer can't take a report that's already assigned and can't release
    their own, because in_review → submitted isn't in the brief's status list.
  - Risk: a report gets stuck if its reviewer is away. The admin can still
    reassign it.

  9. Can an admin approve or reject?
  - Assume: no. The brief says "the assigned reviewer" decides. Each user has
    exactly one role ("give them a role", singular).
  - Risk: a small tenant can't have one person act as both admin and reviewer
    without two accounts. Moving to multiple roles per user later is a schema
    change, so this one is worth stating clearly.

  10. Which reports can reviewers see?
  - Assume: everything except drafts: submitted, in_review, approved and
    rejected.
  - Risk: low.

  11. How do field-value filters work across different templates and versions?
  - Assume:
    - A field-value filter always applies within one chosen template.
    - Field keys stay the same across versions, so roof_condition means the same
      thing in v1 and v2.
    - Equality filters on select and yes/no fields are required. Range filters
      on number and date fields are a stretch goal.
  - Risk: medium.
    - If a field changes type between versions, the filter only matches the
      versions where the type fits.
    - If graders expect filtering by one field key across all templates at once,
      that's a different index design. Worth a sentence in DESIGN.md.

  12. What does "search across everything submitted" mean?
  - Assume: the filtered, sortable list is the search. Full-text search over
    report values is listed as a next step.
  - Risk: medium, if they meant full-text search. Saying so explicitly in
    DESIGN.md defuses it.

  13. Which date does the "date range" filter use? What can the list be sorted
  by?
  - Assume: filter by submitted_at. Sort by submitted_at or updated_at, not by
    field values.
  - Risk: low.

  14. Page numbers or cursor pagination?
  - Assume: cursor (keyset) pagination with no exact total count, because an
    exact count can't stay under 500 ms at 1M reports.
  - Risk: the UI has no "page 7 of 40". Explain the trade-off in DESIGN.md.

  Bulk import

  15. What status do imported rows get?
  - Assume: a row that passes full validation is created as submitted. Bulk
    import is how finished inspections arrive, and nobody will submit 10,000
    drafts one by one. Rows that fail are reported and nothing is created for
    them. Each created report gets audit entries for "created" and "submitted".
  - Risk: medium. If the intent was drafts, it's a one-line change, but this is
    worth asking the assessors by email.

  16. Is an import all-or-nothing?
  - Assume: no. Valid rows are created and invalid rows are listed with their
    errors. The brief's "rows created, rows failed" implies this.
  - Risk: low.

  17. What counts as "the same file"?
  - Assume: two levels:
    - Whole file: an identical file (same content hash) for the same template
      returns the earlier import's result. Nothing is reprocessed.
    - Each row: the CSV has a required reference column (the inspector's own ID
      for the inspection), unique per tenant and template. A corrected re-upload
      creates only the rows that failed before. Duplicates within one file are
      reported as row errors.
  - Risk: medium. The reference column is a format we're imposing. The
    alternative, hashing each row's contents, needs no new column, but fixing a
    typo in a row that already succeeded would then create a duplicate. Asking
    for a reference is the safer trade-off.

  18. How should CSV values be written?
  - Assume:
    - Column headers are the field keys.
    - One template per file, chosen at upload and pinned to the latest version
      at that moment.
    - Dates are YYYY-MM-DD.
    - Yes/no accepts yes/no, true/false or 1/0, in any case.
    - Select values must match an allowed value.
    - An empty cell means no value.
    - Parsing rules are shared with the form's validation.
  - Risk: spreadsheet exports in other formats (such as Excel dates) fail. Clear
    per-row error messages keep that recoverable.

  19. Can an import update existing reports? Who owns imported reports?
  - Assume: imports only create reports; a row whose reference already exists is
    skipped. The uploading inspector owns the created reports. Files over
    10,000 rows are rejected at upload.
  - Risk: low.

  Users and login

  20. How does login work if the same email appears in two companies?
  - Assume: an email is unique within a tenant, not globally. The login form
    asks for the organisation (a short tenant code), email and password. This
    matches "a user belongs to one tenant", and lets one person, such as a
    contractor, hold separate accounts at two companies.
  - Risk: low, at the cost of one extra login field. The reverse choice is the
    costly one: making emails globally unique now blocks that contractor case
    later, and changing it means a migration.

  21. What does "remove a user" mean?
  - Assume: removing a user deactivates them; the row isn't deleted. The user
    can no longer sign in, and their existing sessions stop working. Their
    reports and audit history keep pointing at them. Any in_review reports they
    held stay assigned until an admin reassigns them. Since each user has one
    role, "remove a role" means the same thing.
  - Risk: high if done the other way. Deleting the user row breaks audit history
    and report ownership, which contradicts "can't be quietly changed later".

  22. When does a role change take effect?
  - Assume: on the user's next request. The server reads the role from the
    database (or a short-lived cache) on every request, rather than trusting a
    token issued earlier.
  - Risk: high if wrong. A demoted or removed user would keep their access until
    their token expires.

  23. How do new users get a password?
  - Assume: the admin sets a temporary password when creating the user. There's
    no email and no password-reset flow, since the brief says real email isn't
    needed.
  - Risk: this is weak security. A forced password change on first login goes
    under "what's next".

  24. Can admins demote or remove themselves? Where do tenants come from?
  - Assume: an admin can't demote or remove themselves, so every tenant always
    keeps at least one admin. Tenants and their first admin are created by the
    seed script; there's no sign-up flow.
  - Risk: without the first rule, a tenant can lock itself out.

  Templates

  25. What can change between template versions?
  - Assume:
    - Each version is a complete, independent definition: fields can be added,
      removed or changed.
    - Templates are never deleted.
    - The only rules are the ones the brief lists. There are no cross-field
      rules.
    - Sections are just for grouping.
    - All roles can read templates.
  - Risk: a field whose type changes affects filters (see item 11).

  Audit and concurrency

  26. Are reads and logins audited?
  - Assume: no. Only changes ("significant actions") are audited. Anyone who can
    see a report can see its history, so inspectors see the reviewers' reasons.
  - Risk: low. Auditing logins goes under "what's next".

  27. What happens after the 3-year retention period?
  - Assume: nothing is deleted. The audit table is partitioned by month so that
    old months can be archived later.
  - Risk: low.

  28. What does the user see when two saves conflict?
  - Assume: optimistic locking. The second save is rejected with a conflict
    error. The UI says someone else changed the report and offers to reload it;
    changes are not merged. The brief lists this as optional, but design
    question 4 needs an answer anyway and it's cheap to build.
  - Risk: the user has to re-enter their changes. That's acceptable at this
    scale.

  Worth asking the assessors by email: #15 (the status of imported rows) and #17
  (what "same file" means). The brief invites clarifying questions, and those
  two would most change what you build. The rest are safe to assume and
  document.

  The brief requires assumptions to be written down (DEL-7).

  Should I save this list as docs/ASSUMPTIONS.md, with IDs that DESIGN.md can
  reference?

❯ Add the assumptions I accepted to REQUIREMENTS.md under "Assumptions", marked
  as things I'd confirm with the hiring team.

⏺ Bash(python3 - <<'EOF'
      p='REQUIREMENTS.md'…)
  ⎿  (No output)

⏺ I added an Assumptions section to docs/REQUIREMENTS.md. It contains A-1 to
  A-28, grouped the same way as the earlier list.

  - All 28 are in. You didn't reject any item from the list, so I took
    "accepted" to mean all of them. Tell me if you want any dropped or changed.
  - Each item has the assumption, the risk if it's wrong, and the requirement
    IDs it relates to, so DESIGN.md can cite it.
  - Checkbox meaning: here a checkbox means "confirmed with the hiring team",
    not "built". There's room to write down their answer if it differs.
  - [ask first] tags: A-15 (the status of imported rows) and A-17 (what "the
    same file" means) are the two worth emailing about before you build the
    import.
  - Intro updated: it now says everything above the Assumptions section comes
    from the brief, and the Assumptions section is your own answers, still to be
    confirmed. Before, it said assumptions would go in DESIGN.md.

  I placed the section after the optional items and before "How the work is
  assessed". Nothing is committed yet.

❯ List the edge cases we must handle, grouped by feature. For example: two
  saves at once, two reviewers assigning the same report, a CSV with a bad
  header, a CSV with some bad rows, the same file uploaded twice, the worker
  crashing halfway, a job running twice, a user removed while logged in, a role
  changed while logged in, a report on an old template version, cross-tenant
  ids in the URL. For each, the expected behaviour. Add them to
  REQUIREMENTS.md.

  Searched for 1 pattern (ctrl+o to expand)

⏺ Bash(python3 - <<'EOF'
      p='REQUIREMENTS.md'…)
  ⎿  (No output)

⏺ I added an Edge cases section to docs/REQUIREMENTS.md. It sits after the
  Assumptions and before "How the work is assessed".

  What's in it: 70 cases, grouped as users and access (7), tenant isolation and
  permissions (8), templates (5), reports (13), bulk import (16), review queue
  (11), audit log (4) and UI (6). Each one gives the expected behaviour and
  links to the assumption or requirement it comes from.

  - Shared conventions. The section opens with what each HTTP status code means.
    It also sets one rule for every case: a request that fails never changes
    data and never writes an audit entry.
  - Checkboxes. A box means the case is handled and covered by a test, so this
    doubles as your test plan.
  - Intro. I updated it to say this section is ours and follows from the
    requirements and assumptions.
  - Your examples:

  ┌─────────────────────────────────────────┬────────────┐
  │              Your example               │ Covered by │
  ├─────────────────────────────────────────┼────────────┤
  │ Two saves at once                       │ EC-REP-1   │
  ├─────────────────────────────────────────┼────────────┤
  │ Two reviewers assigning the same report │ EC-REV-1   │
  ├─────────────────────────────────────────┼────────────┤
  │ A CSV with a bad header                 │ EC-BLK-1   │
  ├─────────────────────────────────────────┼────────────┤
  │ A CSV with some bad rows                │ EC-BLK-4   │
  ├─────────────────────────────────────────┼────────────┤
  │ The same file uploaded twice            │ EC-BLK-9   │
  ├─────────────────────────────────────────┼────────────┤
  │ The worker crashing halfway             │ EC-BLK-11  │
  ├─────────────────────────────────────────┼────────────┤
  │ A job running twice                     │ EC-BLK-12  │
  ├─────────────────────────────────────────┼────────────┤
  │ A user removed while logged in          │ EC-USR-1   │
  ├─────────────────────────────────────────┼────────────┤
  │ A role changed while logged in          │ EC-USR-2   │
  ├─────────────────────────────────────────┼────────────┤
  │ A report on an old template version     │ EC-TPL-4   │
  ├─────────────────────────────────────────┼────────────┤
  │ Cross-tenant IDs in the URL             │ EC-TEN-1   │
  └─────────────────────────────────────────┴────────────┘

  Decisions you haven't seen before. Writing down the expected behaviour forced
  some choices that aren't in the A-list. They're worth a look, and I can move
  them into Assumptions if you want them tracked for confirmation with the
  hiring team:

  - EC-REP-7: drafts still reject wrongly typed or out-of-range values; only the
    required-field check waits until submission.
  - EC-BLK-1: a CSV with an unknown column is rejected outright rather than the
    column being ignored, so data is never silently dropped.
  - EC-BLK-8: the import summary gets a third count, "already imported". The
    brief only mentions created and failed.
  - EC-BLK-15: an import finishes even if the uploader is removed partway
    through.
  - EC-USR-4: re-adding a removed user's email is rejected; reactivating them is
    out of scope.
  - EC-TPL-2: when two admins update the same template at once, the second gets
    a conflict instead of silently creating the next version.
  - EC-TEN-1: another tenant's ID returns 404, not 403, so nothing reveals that
    the record exists.

  Nothing is committed yet.

❯ Given about 2 hours of build time, mark in REQUIREMENTS.md what's in the MVP
  (everything in the brief's minimum scope plus what's needed to make it
  correct) and what's explicitly out (with a one-line reason). I want no
  overengineering: plain UI, no extras that aren't in the minimum scope unless
  they're nearly free.

⏺ Bash(sed -n 1,12p REQUIREMENTS.md)
  ⎿  (No output)

⏺ Bash(python3 - <<'EOF'
      p='REQUIREMENTS.md'…)
  ⎿  (No output)

⏺ I added an MVP scope section at the top of docs/REQUIREMENTS.md, right after
  the intro. I didn't tag each line; the section points at the existing IDs, so
  the rest of the file stays the full target.

  In the MVP: the brief's whole minimum scope, plus everything needed to make it
  correct.
  - Concurrency: optimistic locking (OPT-1). It's the only "going further" item
    kept, because design question 4 and EC-REP-1 need it anyway.
  - Retries: unique row references, so a retried import can't create duplicates.
  - Audit: entries written in the same transaction as the change, and a database
    rule that blocks editing or deleting them.
  - Tenant isolation: enforced in the data layer, backed by composite foreign
    keys.
  - UI: plain, with loading, error and stale states from a standard
    data-fetching library. It refetches on focus and polls instead of pushing
    live updates.
  - Templates: created by a seed script only, with no template API and no
    builder UI. The brief allows this.

  Changed for the MVP: the review list has one fixed sort, newest submitted
  first. The field-value filter is equality only. There's no shortcut for a
  whole file uploaded twice: a re-upload runs as a normal import and reports
  every row as "already imported".

  Out, each with a one-line reason in the file:
  - user-chosen sorting;
  - range filters and full-text search;
  - Postgres row-level security, which I'd describe in DESIGN.md as the next
    step;
  - monthly partitioning of the audit table;
  - live updates, dashboards, CSV export and comparing template versions;
  - password reset;
  - reactivating removed users;
  - login auditing and rate limiting;
  - end-to-end browser tests;
  - everything the brief itself excludes.

  The section ends with a cut order if time runs short: admin reassignment
  first, then the extra review filters, then the stale-data indicator.

  Two hours is very tight for this. The minimum alone means sign-in, a 50-field
  template, the inspector flow, a background import, the review queue, the audit
  log, tests and a Docker setup. That's before README.md, DESIGN.md and
  AI_NOTES.md. With heavy AI help it's possible only if you pick a stack you
  know well and don't change your mind. I'd plan for about 2 hours of code plus
  separate time for the docs. If those 2 hours also have to cover the docs, the
  next cut is the admin user-management page: add users through the seed script
  and an API endpoint instead.

  Nothing is committed yet.
❯ <ide_selection>The user selected the lines 1 to 423 from
  /Users/me/Desktop/Graphai/docs/REQUIREMENTS.md:
  # InspectHub — Requirements

  Requirements taken from the assessment brief, and nothing beyond it. Items
  tagged **[min]** are part of the brief's "Minimum expected (working, end to
  end)" scope. Untagged items come from the rest of the brief: the feature
  descriptions, the scale table and the evaluation criteria.

  Items tagged **[your call]** come from the brief's italic "Your call" notes
  or from its design questions. The brief says those notes aren't requirements,
  but its grading criteria strongly imply them.

  Everything above the **Assumptions** section comes from the brief. The
  Assumptions section records our answers to the questions the brief leaves
  open; each is still to be confirmed with the hiring team. The **MVP scope**
  section says what the first build includes and excludes. The **Edge cases**
  section lists the expected behaviour that follows from the requirements and
  assumptions. Design decisions are recorded in `DESIGN.md`.

  ---

  ## MVP scope (about 2 hours of build time)

  **Rule:** the MVP is the brief's minimum scope, plus whatever it takes for
  that scope to be *correct*: safe under concurrency, retries and tenant
  boundaries. Other things go in only if they're nearly free, meaning a
  constraint, a `WHERE` clause or a library default. The UI is plain. Anything
  not listed under "In" below is out of the MVP, but stays in this file as the
  full target.

  ### In

  - **Functional:** every FR item, except FR-REV-2 sorting (fixed order only)
  and FR-REV-4 (met by the filters; see A-12).
    - Templates are created and versioned by a seed script that uses the same
  code path an API would. There is no template endpoint and no builder UI.
    - User management is one plain admin page: add a user, change a role,
  remove a user.
  - **Non-functional:** every NFR item except NFR-PERF-11's partitioning (see
  Out).
    - Scale numbers are met by the design (indexes in the migrations, keyset
  pagination), not by running at that scale.
  - **Assumptions:** A-1 to A-28 as written, except the changes listed under
  "Changed for the MVP".
  - **Edge cases:** every EC item, except as noted under "Changed for the MVP".
    - Most of them come from a few mechanisms: conditional status updates, a
  version column, unique constraints, audit entries written in the same
  transaction, and a tenant ID required on every query.
  - **"Going further":** only OPT-1 (optimistic locking with a plain confli
  ──── (373 lines hidden) ─────────────────────────────────────────────────────
   frameworks, database and libraries, and why.
  - [ ] **DEL-6** `DESIGN.md` compares the simple approach with the chosen one
  for each main decision, and says where the design wouldn't hold up at the
  target scale.
  - [ ] **DEL-7** Assumptions are written down.
  - [ ] **DEL-8** Demo data: two tenants, a template and a handful of reports.
  **[min]**
  - [ ] **DEL-9** Tests for the core rules (see NFR-MNT-6).
  - [ ] **DEL-10** `ai/`: full exports of the AI conversations, including the
  planning and research chats, as Markdown, JSON or the tool's own export
  format. If a tool can't export, screenshots or copied text are acceptable.
  - [ ] **DEL-11** `ai/AI_NOTES.md`: how the AI tools were used; 3–5 moments
  where the AI was wrong or suboptimal, and how that was noticed and corrected;
  anything deliberately written or rewritten by hand.
  - [ ] **DEL-12** Secrets, API keys and personal data removed before sharing.
  - [ ] **DEL-13** Commits made along the way with meaningful messages, not
  squashed into one.

  ---

  ## Design questions to answer in DESIGN.md (DQ)

  Where something wasn't built, the answer describes how it would be.

  - [ ] **DQ-1** Data model: how are templates, reports and field values
  stored? What did we reject, and why?
  - [ ] **DQ-2** Queries and indexes: what are the main read and write queries,
  and which indexes support them? How does the review list query stay fast at
  1 million reports?
  - [ ] **DQ-3** Field-value filters: how does filtering on a value inside a
  report work efficiently when every template is different?
  - [ ] **DQ-4** Concurrent edits: what happens when two people save the same
  report at once, or a reviewer acts while the inspector is editing?
  - [ ] **DQ-5** Sync vs async: what runs in the request, what runs in the
  background, and why? What happens if a background job fails halfway or runs
  twice?
  - [ ] **DQ-6** UI and fresh data: how does the UI show progress and pick up
  changes made by others? When does it re-fetch?
  - [ ] **DQ-7** Validation: where are the rules defined, and how do the form,
  the API and bulk import stay consistent?
  - [ ] **DQ-8** Security: where are role checks enforced, and how is tenant
  isolation guaranteed?
  - [ ] **DQ-9** Structure: how is the code organised, and where do business
  rules live?
  - [ ] **DQ-10** Audit: how do we make sure every change produces an audit
  entry, including from bulk imports, and how does the audit log stay fast to
  query as it grows?


  This may or may not be related to the current task.</ide_selection>

❯ Propose the simplest production-quality architecture that meets
  REQUIREMENTS.md. I'm thinking a modular monolith: one codebase, an API
  process and a background worker process, one database, with shared business
  rules used by the frontend, API and worker. Compare that with microservices
  and say which you'd pick for this brief and why. Include a mermaid diagram.

⏺ I'd go with your modular monolith. Here's the concrete version, then the
  comparison with microservices.

  Proposed architecture: a modular monolith, two processes, one database

  mermaid
  flowchart LR
    subgraph Browser
      SPA["React SPA<br/>TanStack Query: loading, stale, refetch, polling"]
    end

    subgraph Shared["packages/domain (pure TypeScript, no framework)"]
      RULES["Template → validator<br/>Status machine<br/>Permission
  rules<br/>Field diff for audit"]
    end

    subgraph App["One codebase, one Docker image"]
      API["API process<br/>HTTP routes → services<br/>auth, role checks, tenant
  scope"]
      WORKER["Worker process<br/>import job handler"]
      SVC["Application services<br/>(one transaction per use case:<br/>change +
  audit entry together)"]
    end

    DB[("PostgreSQL<br/>tenants, users, sessions<br/>templates +
  versions<br/>reports (JSONB values)<br/>imports + import files + row
  results<br/>audit_log (append-only)<br/>job queue tables")]

    SPA -- "JSON over HTTPS<br/>session cookie" --> API
    SPA -. "imports validation rules" .-> RULES
    API --> SVC
    WORKER --> SVC
    SVC -. uses .-> RULES
    SVC -- "tenant-scoped queries" --> DB
    API -- "enqueue import job<br/>(same transaction as import record)" --> DB
    WORKER -- "claim job, process in chunks,<br/>write progress" --> DB
    SPA -- "poll import progress" --> API

  Three containers in Docker Compose: db, api and worker. The API also serves
  the built SPA, so the frontend doesn't need its own container. The API and the
  worker run from the same image with different start commands.

  The parts and their jobs

  Part: packages/domain
  Job: Pure business rules: turn a template version into a validator, enforce
    the status machine, decide who can do what, compute the old/new values for
    audit entries
  Never does: Touch the database, HTTP or the framework
  ────────────────────────────────────────
  Part: Application services (one module each for users, templates, reports,
    imports, review, audit)
  Job: Run one use case per transaction: load the record, check the rules,
    write the change and its audit entry together
  Never does: Know about HTTP
  ────────────────────────────────────────
  Part: Data-access layer
  Job: Run the SQL. Every function takes tenantId as a required argument
  Never does: Make business decisions
  ────────────────────────────────────────
  Part: API (HTTP adapter)
  Job: Sessions, parsing requests, mapping errors to status codes
    (401/403/404/409/422), enqueuing imports
  Never does: Hold business rules
  ────────────────────────────────────────
  Part: Worker (job adapter)
  Job: Claim an import job and feed rows through the same report service the
    API uses
  Never does: Write to the database any other way
  ────────────────────────────────────────
  Part: SPA
  Job: Forms validated in the browser with the shared validator; server state
    handled by TanStack Query
  Never does: Act as the last line of defence

  What runs in the request and what runs in the background

  - In the request: sign-in, saving and submitting reports, assigning,
    decisions, user management. These are each a single fast transaction, and
    users want immediate feedback.
  - In the background: processing CSV imports. The request only stores the file,
    creates the import record and enqueues the job, all in one transaction, so
    no job is ever lost. Then it returns 202. The worker commits in chunks and
    saves progress after each one. Unique row references make retries and
    duplicate deliveries harmless.

  Suggested stack

  You can swap any of these, but each one fills a role the brief names:

  - TypeScript everywhere. This is what lets the browser, the API and the worker
    share one validator (NFR-INT-6).
  - Fastify, React with Vite, and TanStack Query for the API and the UI.
  - Zod for validation. Validators are built from the template definition at
    runtime.
  - Kysely or Drizzle for SQL and migrations.
  - pg-boss for the job queue. It keeps its queue in Postgres, so there's no
    Redis to run, and a job can be enqueued in the same transaction as the
    import record.
  - Sessions stored in Postgres, behind an httpOnly cookie, with passwords
    hashed using argon2. The server looks up the session on every request, so a
    removed user or a role change takes effect immediately (A-22).
  - csv-parse for reading CSV files, and Vitest for tests.
  - Uploaded files go in a Postgres table. At about 8 MB at most per file, that
    keeps the worker stateless and the import transactional. In production I'd
    move them to object storage (for example S3) behind the same interface.

  Monolith or microservices

  Change and audit entry together
  Modular monolith: One local transaction. It's trivially impossible to miss
    an audit entry (EC-AUD-1).
  Microservices (e.g. users, templates, reports, imports, audit): Spans
    services, so it needs an outbox table plus a message broker. Audit entries
    become eventually consistent and can lag or be lost if that's
    misconfigured.
  ────────────────────────────────────────
  Concurrency
  Modular monolith: Conditional UPDATEs and a version column in one database.
  Microservices (e.g. users, templates, reports, imports, audit): Status
    changes in one service while another reads them. Needs sagas or locks
    across services.
  ────────────────────────────────────────
  Tenant isolation
  Modular monolith: Enforced in one data layer, tested once.
  Microservices (e.g. users, templates, reports, imports, audit): Enforced in
    every service, and every service is a new chance to leak data.
  ────────────────────────────────────────
  Shared validation
  Modular monolith: One package imported by all three runtimes.
  Microservices (e.g. users, templates, reports, imports, audit): A shared
    library versioned across services, or validation duplicated.
  ────────────────────────────────────────
  Scaling at the brief's numbers (about 0.1 new reports a second, 100 active
    users)
  Modular monolith: One Postgres handles it easily. The import worker scales
    on its own by running more worker containers.
  Microservices (e.g. users, templates, reports, imports, audit): Independent
    scaling isn't needed at this load.
  ────────────────────────────────────────
  Operations
  Modular monolith: 3 containers.
  Microservices (e.g. users, templates, reports, imports, audit): Five or more
    services, plus a broker, service discovery, distributed tracing and
    several databases.
  ────────────────────────────────────────
  2-hour build
  Modular monolith: Fits, just about.
  Microservices (e.g. users, templates, reports, imports, audit): Doesn't fit.
    Most of the time would go into plumbing.

  I'd pick the modular monolith. Most of the hard parts in this brief need one
  transaction:
  - the audit entry written atomically with each change;
  - conditional status changes;
  - optimistic locking;
  - import rows committed together with their audit entries.

  Microservices turn each of those into a distributed-systems problem. In return
  they offer independent deployment and scaling, which a single team at this
  load doesn't need. The one part that does need to scale separately, the import
  worker, is already its own process.

  The modules are split along the same lines that services would be. So if one
  area ever needed to become a separate service, audit being the most likely,
  you'd extract a module rather than rewrite it. That's worth one sentence in
  DESIGN.md.

  Code layout

  apps/
    api/        HTTP routes, session middleware, error→status mapping, serves
  the SPA
    worker/     job handlers (imports)
    web/        React SPA
  packages/
    domain/     validator builder, status machine, permissions, audit diff
  (pure, unit-tested)
    core/       application services and data access, one folder per module
    db/         migrations and seed script (two tenants, a 50+ field template
  and a v2, demo reports)
  docker-compose.yml

  core is used by both api and worker, so imports go through exactly the same
  service as single edits.

  Should I write this up as the architecture section of docs/DESIGN.md?

❯ I want React with JavaScript, Node with Express and PostgreSQL because that's
  what I know. For each of these, compare the options briefly and recommend
  one, with why it fits this brief:
  - database: Postgres vs MongoDB, given forms differ per template and can have
  150 fields
  - storing answers: column per field vs row per answer vs a JSON column, at 1M
  reports
  - filtering inside answers when there are 150 fields
  - tenant isolation: tenant_id in every query vs Postgres row-level security
  - background jobs: pg-boss vs BullMQ/Redis vs RabbitMQ (I don't want to lose
  a job or create duplicates)
  - ORM: Sequelize vs Knex vs Prisma (I know Sequelize)
  - auth: server sessions vs JWT
  - keeping the UI fresh: polling vs server-sent events vs websockets
  - validation shared by the form, API and CSV import

⏺ Your stack works well for this brief. TypeScript isn't needed: Zod checks data
  at runtime in plain JavaScript, so the browser, the API and the worker can
  still share one validator. Here's each choice.

  1. Database: PostgreSQL vs MongoDB

  - MongoDB stores different forms per template naturally. But the hard parts of
    this brief are about integrity: a change and its audit entry committed
    together, conditional status updates, and constraints that stop records
    pointing at another tenant's data. Mongo has no foreign keys, and
    multi-document transactions need a replica set.
  - PostgreSQL gives you a JSONB column for the flexible form answers, alongside
    real columns, constraints and transactions for everything else. It can also
    run your job queue (see section 5), so there's one database for everything.

  Pick PostgreSQL. Mongo only wins on the flexible form data, and JSONB covers
  that.

  2. Storing answers at 1M reports

  Per-tenant forms
  Column per field: DDL for each template version. Postgres caps a table at
    1,600 columns, and most would be empty.
  Row per answer: Fine
  JSONB column: Fine
  ────────────────────────────────────────
  Size at 1M reports
  Column per field: n/a
  Row per answer: 80M rows
  JSONB column: 1M rows, roughly 3 KB each
  ────────────────────────────────────────
  Saving a report
  Column per field: n/a
  Row per answer: About 80 inserts or updates. A 10k-row import writes 800k
    rows.
  JSONB column: One row write
  ────────────────────────────────────────
  Reading a report
  Column per field: n/a
  Row per answer: Turn 80 rows back into one record
  JSONB column: Read one row
  ────────────────────────────────────────
  Filtering on 2 fields
  Column per field: n/a
  Row per answer: A self-join for each field
  JSONB column: One containment condition
  ────────────────────────────────────────
  Typed values
  Column per field: n/a
  Row per answer: Several value columns, or casting
  JSONB column: Types kept in JSON; we normalise them on write

  Pick a JSONB answers column on reports. The fields you filter and sort on go
  in real columns:

  - tenant_id
  - template_version_id
  - status
  - inspector_id
  - assignee_id
  - submitted_at
  - version (for optimistic locking)
  - reference

  What you give up: the database can't enforce the per-field rules. That's
  acceptable, because the shared validator does it in every path where answers
  are written (section 9).

  3. Filtering on values inside the answers

  - A GIN index on answers (jsonb_path_ops): queries look like answers @>
    '{"roof_condition":"poor"}'. One index covers every field of every template
    with no per-field setup, but it only answers equality questions.
  - Expression index for each field ((answers->>'roof_condition')): supports
    ranges, but every field of every tenant needs its own DDL. That doesn't
    scale with templates each tenant defines themselves.
  - Side table of filterable values (tenant, template, field_key,
    value_text/num/date, report_id): typed, supports ranges, uses normal B-tree
    indexes. The cost is extra writes and keeping it in sync with the reports.

  Pick GIN with @> for the MVP. That matches the scope already set: equality
  filters on one field (A-11). The planner combines it with a B-tree index on
  (tenant_id, status, submitted_at DESC, id), which also serves the keyset
  pagination. The side table is the documented next step for range filters.

  One catch: @> matches types exactly, so "5" doesn't match 5. The shared
  validator has to normalise values on every write path: numbers as JSON
  numbers, yes/no as booleans, dates as YYYY-MM-DD strings. That's another
  reason to share one validator.

  4. Tenant isolation: tenant_id in every query vs row-level security

  - tenant_id in every query: simple, and works with any library. The risk is a
    single forgotten WHERE leaking data. You reduce that risk three ways:
    - data-access functions that require tenantId as an argument;
    - composite foreign keys on (tenant_id, id), so a report can't point at
      another tenant's template or user;
    - isolation tests.
  - Postgres row-level security (RLS): the database enforces isolation even when
    the code has a bug, and it fails closed if the tenant setting is missing.
    But there are traps:
    - the tenant has to be set with SET LOCAL inside every transaction, or the
      setting leaks to the next request through the connection pool;
    - the table owner bypasses RLS unless you add FORCE ROW LEVEL SECURITY;
    - migrations need a different database role;
    - the worker has to set the tenant too.

  Pick tenant_id in every query for the MVP, as REQUIREMENTS.md already says.
  RLS is the first add-on if you have time. Nothing is wasted: the tenant_id
  columns and composite keys are exactly what RLS policies would use, so adding
  it later is just policies plus one transaction helper.

  5. Background jobs: pg-boss vs BullMQ/Redis vs RabbitMQ

  None of these delivers a job exactly once: all three are at-least-once. So
  duplicates are prevented by your data, not by the queue, through the unique
  (tenant_id, template_id, reference) constraint and import progress saved after
  each chunk. The real difference is the risk of losing a job:

  - BullMQ with Redis: fast, with a nice dashboard. But the job is enqueued in a
    different system from the Postgres commit. If the process crashes after the
    commit and before the enqueue, the job is lost. Enqueue first and roll
    back, and you get a job for an import that doesn't exist. Avoiding that
    needs an outbox table. You also need Redis configured for durable
    persistence (AOF).
  - RabbitMQ: a full message broker with the same two-system problem, more to
    operate, and no built-in retry scheduling or progress tracking.
  - pg-boss: the queue lives in Postgres tables and uses SKIP LOCKED. It has
    retries, backoff and singleton keys, and no new infrastructure. Because the
    queue and your data share a database, the lost-job gap can be closed.

  Pick pg-boss. There are two ways to guarantee no job is lost, and I'll confirm
  which one works when we build it:

  1. Enqueue in the same transaction as the import record. pg-boss accepts your
     own database executor, but how that plugs into Knex's transaction needs
     checking.
  2. Simpler and library-independent: commit the import as queued, then enqueue
     it with singletonKey = importId. A small periodic sweep re-enqueues any
     import that has been queued for longer than a minute or so.

  6. Database library: Sequelize vs Knex vs Prisma

  - Sequelize: you know it, which counts for a lot in 2 hours. But the key
    queries here are shaped like SQL:
    - conditional UPDATE … WHERE status = 'submitted' AND assignee_id IS NULL,
      then checking the row count;
    - JSONB @>;
    - keyset pagination;
    - writing a change and its audit entry in the same transaction.

    In Sequelize most of those end up as sequelize.literal or raw queries, and
    the models get in the way.
  - Knex: a query builder close to SQL, so @>, RETURNING and row counts are
    easy. Migrations and seeds are built in, and transactions are passed
    explicitly (trx), which makes the transaction boundaries visible in the
    code. That's something the graders check.
  - Prisma: good developer experience, but its JSON filtering is limited, so
    you'd still write raw SQL for the review list. Its interactive transactions
    and per-transaction settings (needed later for RLS) are awkward, and it
    would be new to you.

  Pick Knex. Its learning curve is just SQL, which you need for this brief
  anyway. If you'd rather spend zero time on a new library, Sequelize plus raw
  SQL for the review list and the status updates is a defensible fallback.

  7. Authentication: server sessions vs JWT

  - JWT: stateless, but revoking one needs a denylist, or short expiry plus
    refresh tokens. That means you rebuild sessions badly. Kept in localStorage,
    a JWT is also exposed to cross-site scripting.
  - Server sessions: express-session with connect-pg-simple, so sessions live in
    Postgres, sent as an httpOnly, SameSite=Lax cookie. The SPA is served from
    the same origin, so there's no CORS setup.
    - Removing a user deletes their sessions (EC-USR-1).
    - The user's role is loaded from the database on every request (A-22,
      EC-USR-2).
    - Passwords are hashed with argon2 (or bcrypt).

  Pick server sessions. The brief needs a removed user to be locked out
  immediately, which JWTs make awkward.

  8. Keeping the UI fresh: polling vs server-sent events vs WebSockets

  - Polling with TanStack Query:
    - import progress every 1–2 seconds while the import runs, stopping when it
      finishes;
    - the review queue every ~15 seconds and whenever the window regains focus;
    - after every change, the affected queries are invalidated.

    At 100 active users that's about 10 indexed requests a second, which is
    trivial. Loading, refreshing and stale states come built in (FR-UI-1 to
    FR-UI-3).
  - Server-sent events (SSE): a real push from server to browser, but the API
    needs to learn about worker events (Postgres LISTEN/NOTIFY), and you have to
    handle reconnects. It's the natural next step for live updates (OPT-2).
  - WebSockets: two-way, which nothing here needs. More infrastructure.

  Pick polling. It's the simplest, and the brief explicitly grades sensible
  refresh choices, not live push.

  9. One set of validation rules for the form, the API and CSV import

  - Zod schemas built from the template version at runtime: works in plain
    JavaScript in the browser, in Express and in the worker. Error messages are
    easy to map onto form fields.
  - JSON Schema with Ajv: the schema can be stored in the database. But its
    error messages are clumsy for forms, and converting CSV text to typed values
    is awkward.

  Pick Zod in a shared workspace package (packages/domain, plain JavaScript
  modules) that both Vite and Node import. It has three functions:

  - coerceRow(templateVersion, csvRow): turns CSV strings into typed values.
    Used only by the import, so a CSV row ends up with exactly the values the
    form would have sent.
  - buildValidator(templateVersion, mode): builds the validator. In draft mode
    it checks types and rules on the fields that are filled in; in submit mode
    it also enforces required fields.
  - normalize(values): produces the canonical JSONB shape that the @> filter
    relies on.

  The form, the API and the import all call the same functions. The API and the
  worker validate again, because the browser's checks are only there for quick
  feedback. A static Zod schema validates template definitions themselves
  (EC-TPL-1).

  Summary

  ┌────────────────┬────────────────────────────────────────────────────────┐
  │    Concern     │                         Choice                         │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Frontend       │ React (JavaScript), Vite, TanStack Query               │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ API            │ Node with Express                                      │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Database       │ PostgreSQL                                             │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Answers        │ One JSONB column, plus real columns for filtering and  │
  │                │ sorting                                                │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Field filter   │ GIN jsonb_path_ops index with @>; a side table later   │
  │                │ for ranges                                             │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Tenant         │ tenant_id in every query, composite foreign keys and   │
  │ isolation      │ tests; RLS next                                        │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Jobs           │ pg-boss, with idempotency through unique references    │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Database       │ Knex (Sequelize plus raw SQL as the fallback)          │
  │ library        │                                                        │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Auth           │ Sessions stored in Postgres, httpOnly cookie, argon2   │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Freshness      │ Polling and refetch on focus with TanStack Query; SSE  │
  │                │ next                                                   │
  ├────────────────┼────────────────────────────────────────────────────────┤
  │ Validation     │ Zod built from the template, in a shared package       │
  └────────────────┴────────────────────────────────────────────────────────┘

  Compared with my earlier proposal, this switches TypeScript to JavaScript,
  Fastify to Express, and Kysely/Drizzle to Knex. The architecture and the
  diagram stay the same.

  Should I write these decisions into docs/DESIGN.md as the "decisions and
  trade-offs" section?

❯ For this architecture, go through scalability, performance, security,
  maintainability and error handling. For each: the concrete design choice, the
  risk it handles, and how I'll prove it (a test, a query plan, or a check).
  Keep only what matters for this brief.

⏺ For each area below: the design choice, the risk it handles, and how you'll
  prove it. One point applies to all the query-plan proofs: on demo-sized data
  Postgres scans whole tables regardless of indexes, so query plans prove
  nothing. Run them against generated data instead. A single SQL script using
  generate_series can create about 1M reports in a few minutes, with about 200k
  of them in the largest tenant. Run ANALYZE afterwards. It isn't part of the
  demo seed; it exists only to produce real query plans.

  Scalability

  Choice: One row per report, answers in JSONB
  Risk it handles: 80M rows of answer values, and 80 writes per save
  Proof: Query plan and a size check: after generating data, run
    pg_total_relation_size('reports') and extrapolate to 1M reports (expect a
    few GB)
  ────────────────────────────────────────
  Choice: A separate worker process; pg-boss claims jobs with SKIP LOCKED
  Risk it handles: Imports slowing down the API; workers can't scale on their
    own
  Proof: Test: two workers process the same import, and the reports created
    equal the valid rows with no duplicates (EC-BLK-12)
  ────────────────────────────────────────
  Choice: Imports commit in chunks of about 500 rows, with batched inserts
  Risk it handles: One 10k-row transaction holding locks and bloating the
    database, and losing all its work if it fails
  Proof: Script check: a 10k-row file imports within a stated time, and
    progress updates after each chunk
  ────────────────────────────────────────
  Choice: Sessions stored in Postgres; the API keeps no state between requests
  Risk it handles: Not being able to run more than one API instance
  Proof: Check: start two api containers behind Compose, and sign-in still
    works through either
  ────────────────────────────────────────
  Choice: Audit table with two indexes: (tenant_id, created_at DESC) and
    (tenant_id, entity_type, entity_id, created_at)
  Risk it handles: Report history and the admin audit log slowing down as the
    table grows to 55M rows
  Proof: Query plans on about 5M generated audit rows. Monthly partitioning is
    described in DESIGN.md, not built.

  Performance

  Choice: Review list: a B-tree index on (tenant_id, status, submitted_at
    DESC, id) and keyset pagination
  Risk it handles: OFFSET gets slower on every page, and sorting 200k rows in
    memory
  Proof: Query plan with EXPLAIN (ANALYZE, BUFFERS) on the largest tenant: an
    index scan, no Sort node, and page 1 and page 500 equally fast, well under
    500 ms
  ────────────────────────────────────────
  Choice: GIN jsonb_path_ops index on answers, queried with @>
  Risk it handles: A full scan of 1M JSON documents for each field filter
  Proof: Query plan: a Bitmap Index Scan on the GIN index (combined with the
    B-tree), not a Seq Scan
  ────────────────────────────────────────
  Choice: Indexes on (tenant_id, assignee_id, submitted_at DESC, id) and
    (tenant_id, inspector_id, submitted_at DESC, id)
  Risk it handles: The assignee filter and "my reports" falling back to
    scanning the whole tenant
  Proof: A query plan for each
  ────────────────────────────────────────
  Choice: No COUNT(*); fetch limit + 1 rows to know whether there's a next
    page
  Risk it handles: Counting matching rows costs as much as reading them all
  Proof: Code check: the list query has no count; the plan has a Limit node at
    the top
  ────────────────────────────────────────
  Choice: The audit insert shares the change's transaction, with at most 2
    indexes on the audit table
  Risk it handles: Auditing making saves slow (NFR-PERF-10)
  Proof: Check: report save latency in the request logs stays in the low
    milliseconds

  Security

  Choice: Every data-access function requires tenantId and throws if it's
    missing; composite foreign keys on (tenant_id, id)
  Risk it handles: One forgotten WHERE leaking another tenant's data; records
    pointing at another tenant's data
  Proof: Isolation test suite. For each resource, a user from tenant B gets
    404 on tenant A's IDs in the URL, 422 for them in the body, and empty
    results in filters (EC-TEN-1 to EC-TEN-3). A test that inserting a
    cross-tenant reference directly fails on the foreign key.
  ────────────────────────────────────────
  Choice: Permission rules in domain, as one table of role × action × status;
    Express middleware only checks that the user is signed in
  Risk it handles: Role checks spread across routes, or done only in the UI
  Proof: A test covering every role × action × status in the permission table,
    and API tests that call endpoints directly with the wrong role and get 403
    (EC-TEN-8)
  ────────────────────────────────────────
  Choice: Sessions in Postgres: httpOnly, SameSite=Lax, a new session ID at
    sign-in, the user and role reloaded on every request, sessions deleted
    when a user is removed
  Risk it handles: Stolen or fixed sessions; removed or demoted users keeping
    their access
  Proof: Tests EC-USR-1 and EC-USR-2: remove a user or change their role, and
    the next request with the old cookie gets 401 or 403
  ────────────────────────────────────────
  Choice: Every change requires Content-Type: application/json or a custom
    header (for example X-Requested-With)
  Risk it handles: Cross-site request forgery, including through a multipart
    upload
  Proof: Test: a change request without the header gets 403
  ────────────────────────────────────────
  Choice: Knex parameter binding everywhere; field keys are checked against
    the template, and the filter value is passed as a JSON parameter
  Risk it handles: SQL injection through the field-value filter
  Proof: Test: a filter with a malicious field key gets 422 (EC-REV-10).
    Check: search for raw( with template strings, expecting none.
  ────────────────────────────────────────
  Choice: A database trigger rejects UPDATE, DELETE and TRUNCATE on audit_log
  Risk it handles: Audit history being changed quietly, even by an application
    bug
  Proof: Test: try to update an audit row through Knex, and the database
    raises an error (EC-AUD-2)
  ────────────────────────────────────────
  Choice: argon2 password hashes and a generic sign-in error; helmet; upload
    limits (multer size limit, a 10k-row cap)
  Risk it handles: Cracked passwords, discovering which accounts exist,
    oversized uploads
  Proof: Tests EC-USR-5 and EC-BLK-3
  ────────────────────────────────────────
  Choice: Secrets only in environment variables; .env is gitignored, with a
    committed .env.example
  Risk it handles: Leaked credentials in a public repository
  Proof: Check: git ls-files contains no .env, and a search of the repo and
    ai/ finds no secrets (NFR-SEC-5)

  Maintainability

  Choice: Layers: domain (pure) → core services (transactions) → data access →
    adapters (Express, worker)
  Risk it handles: Business rules tangled into routes, so the same rule ends
    up implemented twice
  Proof: An ESLint no-restricted-imports rule: packages/domain can't import
    express, knex or pg. Lint fails if it does.
  ────────────────────────────────────────
  Choice: The status machine is a single transition table
  Risk it handles: Status rules drifting apart between endpoints
  Proof: A test of every (from, to, role) combination: allowed ones succeed,
    everything else gets 409 or 403
  ────────────────────────────────────────
  Choice: One validator package, used by the form, the API and the import
  Risk it handles: The three paths accepting different data (NFR-INT-6)
  Proof: A test that the same answers, sent through the API and imported as a
    CSV row, are stored as identical JSONB
  ────────────────────────────────────────
  Choice: Knex migrations and seeds; Docker Compose
  Risk it handles: "Works on my machine"; setup that takes more than one
    command
  Proof: Check: a fresh clone, then docker compose up, shows the demo data,
    and the test logins from README.md work
  ────────────────────────────────────────
  Choice: ESLint and Prettier, plus a GitHub Actions workflow running lint and
    tests
  Risk it handles: Inconsistent code and broken tests going unnoticed
  Proof: Check: CI passes on every pushed commit

  Error handling

  Choice: Express 5, which passes errors from async handlers to the error
    handler; Express 4 doesn't
  Risk it handles: An error in an async handler leaves the request hanging, or
    crashes the process
  Proof: Test: a route that throws inside async code returns a JSON 500, and
    the server stays up
  ────────────────────────────────────────
  Choice: Typed errors from domain and services (ValidationError,
    ConflictError, NotFoundError, ForbiddenError), turned into 422, 409, 404
    and 403 by one error-handling middleware. Anything else becomes a 500 with
    a request ID and no stack trace
  Risk it handles: Inconsistent error responses; internal details leaking to
    clients
  Proof: Tests that check the status code and body shape for each error type,
    and that an unexpected error returns a 500 without a stack trace
  ────────────────────────────────────────
  Choice: Postgres constraint errors converted in the data layer: unique
    violation 23505 → 409 (or a "duplicate" row error during import), foreign
    key violation 23503 → 422, check violation 23514 → 422
  Risk it handles: A database constraint surfacing to the user as a raw 500
  Proof: Tests that hit each constraint and check the response
  ────────────────────────────────────────
  Choice: Each use case runs in one knex.transaction; the audit entry is
    written inside it
  Risk it handles: A change saved without its audit entry, or a change only
    partly saved (EC-AUD-1)
  Proof: Test: make the audit insert fail, and the report is unchanged with no
    audit row
  ────────────────────────────────────────
  Choice: Worker: errors on individual rows go into the import's row results;
    job-level failures are retried by pg-boss with backoff and a retry limit,
    after which the import is marked failed with a message
  Risk it handles: Silent failures, partial imports with no explanation,
    imports that duplicate rows when retried
  Proof: Test: throw after chunk 3, then run the job again. The final counts
    are correct, there are no duplicates, and the import shows the right
    status (EC-BLK-11 and EC-BLK-13)
  ────────────────────────────────────────
  Choice: UI: TanStack Query error states; 409 shows a conflict message with a
    reload option; 422 errors appear next to their fields; 401 returns to
    sign-in
  Risk it handles: Errors in the UI that the user can't see or can't recover
    from
  Proof: A manual checklist in README.md covering each case (EC-UI-1 to
    EC-UI-3). The brief asks for tests of the core rules, not of the UI.
  ────────────────────────────────────────
  Choice: Structured request logs with pino-http, including a request ID
  Risk it handles: Not being able to trace a 500 back to its cause
  Proof: Check: a 500 response's request ID appears in the API log alongside
    the stack trace

  Things I left out on purpose: caching layers, read replicas, rate limiting,
  row-level security, partitioning and metrics. None is needed at the brief's
  load, and each is already listed as out of the MVP in REQUIREMENTS.md.

  Two items change earlier choices:
  - Use Express 5, not Express 4, for the async error handling.
  - Write the scale-data script used for the query plans. It's about 30 lines of
    SQL, and it turns "should be fast" into evidence you can paste into
    DESIGN.md.

  Should I save this as a quality section in docs/DESIGN.md?

❯ Write docs/ARCHITECTURE.md with the diagram, the components and what each
  does, every technology decision as options → choice → why → when I'd change
  it, the quality attributes, and a table of what runs locally vs what
  production would use.

⏺ Write(ARCHITECTURE.md)
  ⎿  Wrote 361 lines to ARCHITECTURE.md
      1 # InspectHub — Architecture
      2
      3 This document describes how InspectHub is built and why. What it
        must do is in [REQUIREMENTS.md](REQUIREMENTS.md). IDs such as `A-
        11` or `EC-BLK-9` refer to that file.
      4
      5 **In one sentence:** a modular monolith in JavaScript. One codeba
        se runs as two processes, an Express API and a background worker.
         Both share one PostgreSQL database, and one package of business
        rules is used by the browser, the API and the worker.
     … +356 lines (ctrl+o to expand)

⏺ Written for: the assessment reviewers, and any engineer new to the codebase.

  I wrote docs/ARCHITECTURE.md with five sections:

  1. Overview: the system diagram, updated for JavaScript, Express 5 and Knex,
     plus a second diagram showing step by step how a bulk import flows. That
     one will also help with design question 5 (sync vs async).
  2. Components: what each part does and what it never does, the database tables
     with their key columns, the main indexes and which query each serves, and
     the code layout.
  3. Technology decisions: 17 of them, each as options → choice → why → when I'd
     change it.
  4. Quality attributes: scalability, performance, security, maintainability and
     error handling. Each row has the choice, the risk it handles, and how it's
     proven (a test, a query plan or a check).
  5. Local vs production: 16 rows, from running the app and the database to
     logs, metrics and refreshing data.

  Decisions you haven't seen before. I added five decisions that came up while
  writing the document:
  - how audit entries are recorded: by the application, in the same transaction
    as the change, rather than by database triggers;
  - concurrency control: optimistic locking for edits, conditional updates for
    status changes;
  - pagination: keyset, with no total count;
  - uploaded files stored in a Postgres table;
  - testing tools: Vitest and Supertest against a real Postgres test database.

  Choices to confirm during the build:
  - No lost jobs: the import is committed as queued, enqueued with its import ID
    as the job key, and a periodic sweep re-enqueues stuck imports. It works
    whatever pg-boss supports, but the exact API calls haven't been tried yet.
  - The scale-data script: listed in the db package, but not written yet. It's
    what makes the query-plan proofs real.

  Nothing is committed yet: the scaffolding, REQUIREMENTS.md and ARCHITECTURE.md
  are all still unstaged. The brief grades commit history, so I'd commit them
  now in two commits:
  1. "Add project scaffolding and requirements"
  2. "Add architecture and technology decisions"

  Should I make those two commits now?

❯ Design the database in docs/DATA_MODEL.md: every table with columns, types
  and constraints; every index and the query it serves; the db roles (owner for
  migrations, a limited app role that can't bypass RLS); RLS policies; how
  login finds a user before the tenant is known; the audit log partitioned by
  month with insert-only grants; and the main SQL for the review queue with
  keyset pagination, saving with a version check, self-assign that two
  reviewers can't both win, and the idempotent CSV batch insert.

∷ Interrupted · What should Claude do instead?

❯ continue

⏺ Bash(cd /Users/me/Desktop/Graphai/docs && grep -n -i
      "RLS\|row-level\|partition" REQUIREMENTS.md ARCHITECTURE.md | head -40;
      git -C .. status --short)
  ⎿  (No output)

⏺ Bash(cd /Users/me/Desktop/Graphai && git log --oneline | head -5; git status
      --short)
  ⎿  (No output)

⏺ Write(DATA_MODEL.md)
  ⎿  Wrote 756 lines to DATA_MODEL.md
      1 # InspectHub — Data model
      2
      3 The PostgreSQL schema: tables, constraints, indexes, database rol
        es, row-level security, audit partitioning, and the SQL behind th
        e operations that must be correct under concurrency. IDs such as
        `A-21` or `EC-REV-1` refer to [REQUIREMENTS.md](REQUIREMENTS.md).
         The components and technology choices are in [ARCHITECTURE.md](A
        RCHITECTURE.md).
      4
      5 > **Scope change.** This model includes Postgres **row-level secu
     … +752 lines (~43 KB) (ctrl+o to expand)

⏺ Bash(cd /Users/me/Desktop/Graphai/docs && python3 - <<'EOF'
      p='DATA_MODEL.md'…)
  ⎿  (No output)

⏺ Written for: the assessment reviewers, and whoever writes the migrations.

  I wrote docs/DATA_MODEL.md. It covers everything you listed:

  - Tables (§5): full DDL for all 10 tables. The constraints enforce the status
    rules: a draft or submitted report has no assignee, and a decided report has
    decided_at set. They also stop references to another tenant's rows, and
    stop approvals, rejections and post-submission edits from being audited
    without a reason.
  - Indexes (§6): 9 on reports and 10 elsewhere, each with the query it serves.
    The review-queue indexes are partial (WHERE status <> 'draft'), and each
    query repeats that condition word for word so Postgres actually uses them.
  - Roles (§2): a superuser used only by the Docker init script, plus
    inspecthub_owner for migrations and inspecthub_app for the API and worker.
    Neither of those two can bypass row-level security (RLS), and grants are per
    table, so the app has no DELETE anywhere except on sessions.
  - RLS (§3): a withTenant helper sets the tenant with SET LOCAL in every
    transaction. A missing tenant matches no rows, so reads return nothing and
    writes are rejected. Nothing in the app bypasses RLS, including the worker's
    sweep across tenants.
  - Login (§4): the organisation code finds the tenant from the tenants table,
    the only table readable before a tenant is known. The user lookup then runs
    under RLS. There's also a design for email-only login if you ever need it.
  - Audit log (§5.7): partitioned by month, with a default partition as a safety
    net. A narrow function lets the app create the next months' partitions, and
    the worker runs it daily. Edits and deletes are blocked three ways: by
    grants, by a trigger that also stops the owner, and by RLS.
  - Main SQL (§8): the review queue with keyset pagination, saving with a
    version check, self-assignment where exactly one reviewer wins (with why),
    and the CSV chunk insert. The chunk insert is safe to retry because the
    counts are recomputed from per-row results, never incremented.

  Small design changes:
  - Timestamps use millisecond precision, because a cursor read into a
    JavaScript Date would otherwise lose precision and skip or repeat rows.
  - Draft edits and edits after submission are separate audit actions, so the
    database can require a reason only for the second.
  - Templates get a latest_version counter, so two admins publishing a version
    at once can't both win.

  Needs your decision: you asked for RLS and audit partitioning, but
  REQUIREMENTS.md (MVP scope) and ARCHITECTURE.md (§3.6, §5) still list both as
  out. I put a note at the top of DATA_MODEL.md rather than editing those files
  unasked.

  Not yet verified: none of this SQL has been run yet. Three things in
  particular need confirming once the migrations exist:
  - giving the app role ownership of the pgboss schema, which I chose so pg-boss
    can create its own tables;
  - the partition function's date arithmetic;
  - the query plans, which need the scale-data script.

  Section 9 lists the test or check for each claim.

  Should I update REQUIREMENTS.md and ARCHITECTURE.md to move RLS and audit
  partitioning into the MVP?

❯ Write docs/RULES.md: the roles and permissions table, the report status
  machine (every transition, who can do it, when a reason is required), the
  template definition format with its validation rules, how one validation
  function works in draft vs submit mode, the CSV format and value conversion,
  the audit event list, and the error codes and response shape.

⏺ Write(RULES.md)
  ⎿  Wrote 403 lines to RULES.md
      1 # InspectHub — Business rules
      2
      3 The rules the code enforces, in one place. They're implemented in
         `packages/domain`, which is pure JavaScript shared by the browse
        r, the API and the worker. Tests check the code against this docu
        ment. IDs such as `A-2` or `EC-REP-4` refer to [REQUIREMENTS.md](
        REQUIREMENTS.md). Tables and SQL are in [DATA_MODEL.md](DATA_MODE
        L.md).
      4
      5 ---
     … +398 lines (ctrl+o to expand)

⏺ Written for: the assessment reviewers, and whoever implements packages/domain.

  I wrote docs/RULES.md, with the seven sections you asked for:

  1. Roles and permissions: 22 actions × 3 roles, with their conditions. It also
     fixes one rule for the whole API: a record the user can't see gets 404; a
     record they can see but can't act on gets 403.
  2. Report status machine: a state diagram plus a table of transitions T1–T11
     (who, reason, validation mode, side effects, audit action). Anything not in
     the table gets 409 INVALID_TRANSITION. A fixed order of checks (401 → 404
     → 403 → 409 → 422 → "no changes") means the same situation always gets the
     same error.
  3. Template definition: an example definition, every structural rule, and
     which rules each field type allows.
  4. One validation function: validateAnswers(definition, answers, mode), the
     four places it's called from, the typed JSON the API accepts, and what each
     step does. In short, draft mode lets a report be incomplete but never
     wrong; submit mode means a submitted report is always complete and valid.
  5. CSV format: rules for the file and the header, how each type is converted,
     an example file, and the three outcomes a row can have.
  6. Audit events: all 17 actions, with what changes contains and which require
     a reason.
  7. Errors: the response shape, 24 error codes with their HTTP status and
     details, the field-level codes, and how each layer raises errors and how
     the UI reacts to them.

  New decisions in this file:
  - A save sends the whole answers object and replaces the stored one; it isn't
    merged.
  - reference can't be used as a field key, because the CSV import uses that
    column name.
  - A definition can have at most 150 fields, the brief's maximum. That prevents
    the sizing assumptions from being broken.
  - Unknown keys in a field's rules are rejected, so a typo like maxlength is
    caught.
  - Select values match ignoring case, then are stored exactly as written in the
    template.
  - The API is strict about types (the string "12" isn't a number); only the CSV
    import converts text.
  - Sending a report back to draft takes an optional reason, since the brief
    doesn't require one. Reasons are capped at 1,000 characters.
  - Admins can see every import in the tenant, because "see everything" covers
    it.
  - Malformed JSON gets 400; everything else invalid gets 422.

  Nothing is committed yet. RLS and audit partitioning are still listed as out
  of the MVP in REQUIREMENTS.md and ARCHITECTURE.md, while DATA_MODEL.md
  includes them.

❯ Write docs/API.md: every endpoint with method, path, allowed roles, request,
  response, errors and the audit event it writes. Include the review queue
  filters, sorting and cursor.

⏺ Write(API.md)
  ⎿  Wrote 478 lines to API.md
       1 # InspectHub — HTTP API
       2
       3 Every endpoint the SPA uses. Permissions, status rules, validati
         on and error codes are defined in [RULES.md](RULES.md); this fil
         e says which endpoint applies them. IDs such as `T5` (a status t
         ransition) refer to RULES.md §2, and IDs such as `EC-REV-1` to [
         REQUIREMENTS.md](REQUIREMENTS.md).
       4
       5 ---
       6
     … +472 lines (ctrl+o to expand)

⏺ Bash(python3 - <<'EOF'
      p='RULES.md'; s=open(p).read()…)
  ⎿  (No output)

⏺ Written for: the assessment reviewers, and whoever builds the API routes and
  the SPA's data layer.

  I wrote docs/API.md. It documents 29 endpoints, each with roles, request,
  response, errors and the audit event it writes, and ends with a one-table
  summary.

  - Conventions (§1): the session cookie, a required X-Requested-With:
    InspectHub header on every change request (to block cross-site requests),
    body limits, the error and list response shapes, and which endpoints take a
    version. Errors that can occur anywhere (401, 403 for the missing header,
    400, 413, 500) are listed once instead of on every endpoint.
  - Review queue (§7):
    - Filters: status, template, a field-value filter (field + value, which
      needs templateId), submitted date range, inspector, and assignee (with me
      as a shortcut). An invalid filter gets 422 INVALID_FILTER. An ID from
      another tenant just returns an empty list.
    - Sorting: fixed, newest submitted first, with the reason there's no sort
      parameter.
    - Cursor: what it contains, when it's null, that it's tied to the filters it
      was issued with, and why paging stays stable.
    - Freshness: the queue refetches every 15 seconds and on focus.

  New decisions in this file:
  - Version only where it matters: saving answers and submitting take the
    version the client last saw. Assigning, deciding and sending back don't,
    because their conditions on the status already protect them. So a lost race
    on assignment returns ALREADY_ASSIGNED, not a version conflict.
  - Submit uses what's saved: submit takes only a version and submits the stored
    answers. The client saves first.
  - Report responses include allowedActions, computed by the same permission
    function the server enforces, so the UI shows only buttons that will work.
  - A user directory: /api/users/directory gives every role names and IDs, but
    no emails, so reviewers can fill the inspector filter dropdown.
  - Drafts have no reference: creating a draft in the app doesn't take a
    reference. That avoids a duplicate-reference error outside the CSV import.
  - Filter values get CSV-style conversion: the field-value filter converts its
    value using the CSV cell rules, because query strings are always text.
  - Bounded audit queries: /api/audit defaults to the last 30 days and allows at
    most 366 days per query, so it touches a bounded number of monthly
    partitions.
  - Template endpoints are documented but not exposed in the MVP. The seed
    script calls the same services.

  I also made one fix in RULES.md: API.md needed two error codes it didn't have,
  so I added TEMPLATE_KEY_TAKEN and USER_INACTIVE to its error table.

  Nothing is committed yet: RULES.md and API.md are new since your last commit.
  RLS and audit partitioning are still listed as out of the MVP in
  REQUIREMENTS.md and ARCHITECTURE.md, while DATA_MODEL.md includes them.

❯ Check REQUIREMENTS, RULES, DATA_MODEL and API against each other. Is any
  requirement not covered by an endpoint, or anything inconsistent?

  Searched for 1 pattern (ctrl+o to expand)

⏺ I checked every requirement, assumption and edge case against RULES,
  DATA_MODEL and API, and also looked at ARCHITECTURE, since it overlaps with
  them. Almost everything is covered. I found one real gap, one ordering bug
  that makes the docs contradict each other, and a handful of smaller
  inconsistencies.

  Requirements not covered

  1. Admins can't list drafts (FR-USR-7, "admins see everything").
  - The review queue excludes drafts, and GET /api/reports/mine is for
    inspectors only. An admin can open a draft by its ID but has no way to find
    it.
  - Fix: replace GET /api/reports/mine with GET /api/reports, returning
    inspectors' own reports and every report for admins, with optional status
    and inspectorId filters, sorted by createdAt. Add one index on reports
    (tenant_id, created_at DESC, id DESC).

  2. EC-BLK-15 isn't stated anywhere outside REQUIREMENTS. If the uploader is
  removed during an import, the import still finishes.
  - Nothing tells the worker not to re-check that the uploader is active, and a
    natural implementation would re-check and fail.
  - Fix: add one line to RULES §5.

  3. Templates (FR-TPL-4) are created and updated only through the seed script,
  not an endpoint. That's intentional: the brief allows it, and API.md says so.
  I'm listing it so it doesn't look like an oversight.

  Inconsistencies

  4. The order of checks contradicts two edge cases. This is the main bug.
  - RULES §2 and DATA_MODEL §8.2 check the version (step 4) before the status
    (step 5). Every write increases the version, so:
    - A second click on Submit (EC-REP-9) gets VERSION_CONFLICT, but API.md says
      INVALID_TRANSITION.
    - Assigned while the inspector was editing (EC-REP-2): the inspector's save
      gets VERSION_CONFLICT. EC-REP-2 expects it to be refused because the
      report is now locked.
  - Fix: swap the two steps, so the status is checked before the version. Both
    edge cases then behave as written, and users see the more useful message
    ("this report is now in review").
  - Step 4 also claims a version check applies to every action, but assign,
    decision and send-back don't take a version. It should say "where the
    endpoint takes a version".

  5. Row-level security (RLS) and audit partitioning are still out of scope in
  two documents. DATA_MODEL builds both, but REQUIREMENTS (MVP scope and its
  "Changed for the MVP" note on EC-TEN-4) and ARCHITECTURE (§3.6, §4, §5) still
  list them as out. This is the one we already knew about.

  6. ARCHITECTURE is out of date in several places:
  - Its index table (lines 101–103) still has the older, non-partial indexes,
    without id DESC.
  - Its import columns say created, failed, skipped, but DATA_MODEL uses
    created_count and so on.
  - It describes normalize as a separate function, but in RULES it's a step
    inside validateAnswers.
  - It says changes need "JSON or a custom header", but API requires the header
    on every change request.

  Fix: have ARCHITECTURE point to DATA_MODEL and RULES for those details rather
  than repeat them.

  7. The JSON body limit can reject valid reports.
  - Text fields allow up to 10,000 characters, and that's also the default. With
    150 fields, a full report can reach about 1.5M characters, which is up to
    about 6 MB in UTF-8. API's 2 MiB limit would reject it with 413.
  - Fix: either raise the JSON limit to 8 MiB, or cap maxLength at 2,000 by
    default and 5,000 at most. I'd pick the lower caps: they're more realistic,
    and they also keep each report row smaller.

  8. LAST_ADMIN is misleadingly named. The rule (A-24) is that an admin can't
  demote or remove themselves, even when other admins exist.
  - Fix: rename it CANNOT_CHANGE_OWN_ACCOUNT.

  9. import_files.sha256 is now unused. The whole-file duplicate shortcut was
  dropped from the MVP, so the column has no purpose, and the brief marks down
  dead code.
  - Fix: either drop it, or record it in the import.created audit entry so a
    repeated upload is visible in the log. I'd record it.

  10. Two small things nobody specified:
  - Reassigning a report to the reviewer who already has it: suggest 200 {
    "changed": false }, with nothing written, the same as other no-op saves.
  - Names in list results: ReportSummary returns inspector and assignee names,
    but DATA_MODEL §8.1's query doesn't join users. Add the join. It's two
    primary-key lookups per row, so it's cheap.

  Still a risk, though consistent

  RULES and API build directly on A-15 (imported rows are created as submitted)
  and A-17 (the reference column). Both are still marked [ask first] and haven't
  been confirmed with the hiring team. If either answer changes, the import
  endpoints and the CSV rules change with it.

  I can apply fixes 1, 2 and 4–10 across the documents in one pass:
  - for fix 5, I'd move RLS and partitioning into the MVP, since DATA_MODEL
    already designs them;
  - for fix 7, I'd use the lower text caps.

  Should I apply those fixes to REQUIREMENTS.md, ARCHITECTURE.md, RULES.md,
  DATA_MODEL.md and API.md?

❯ Write docs/STRUCTURE.md: the repo layout (apps/api, apps/worker, apps/web,
  packages/domain, packages/db); the backend layers (routes → services → repos,
  middleware, where the tenant transaction and audit happen, where business
  rules live); the worker's job handlers; the frontend structure (pages per
  role, API client, react-query hooks, the shared form built from the template,
  error/loading/stale components, how data refreshes); and naming and testing
  conventions.

⏺ Write(STRUCTURE.md)
  ⎿  Wrote 450 lines to STRUCTURE.md
      1 # InspectHub — Code structure
      2
      3 Where code lives, what each layer may do, and the conventions for
         naming and tests. The reasons behind the architecture are in [AR
        CHITECTURE.md](ARCHITECTURE.md), the rules the code enforces in [
        RULES.md](RULES.md), the schema and SQL in [DATA_MODEL.md](DATA_M
        ODEL.md), and the endpoints in [API.md](API.md).
      4
      5 > **One addition to the requested layout:** `packages/core`. The
        services and repositories are used by both the API *and* the work
     … +446 lines (~30 KB) (ctrl+o to expand)
⏺ Written for: the assessment reviewers, and whoever writes the code.

  I wrote docs/STRUCTURE.md. It covers everything you asked for, plus two things
  you didn't (the packages/core addition and how seeds and migrations are
  organised).

  One deviation from your layout: I added packages/core. The services and
  repositories are used by both the API and the worker. In apps/api, the worker
  would have to import from another app, and the CSV import would be tempted to
  get its own code path. This matches ARCHITECTURE.md. If you'd rather not have
  it, the alternative is putting them in packages/db, which mixes migrations
  with business code.

  What's in the document:
  - Layout and import rules (§1): the repo layout and which package may import
    which, enforced by ESLint.
  - Backend layers (§3):
    - routes check the request's shape and call one service;
    - services own the use case: one tenant transaction each, the business rules
      from domain, then the change and its audit entry together;
    - repositories hold the SQL and require a tenant ID.

    There's an annotated example service, and a table of where the transaction,
    the tenant setting, the rules, the concurrency guards and the audit entry
    each happen.
  - Worker (§4): three jobs: import processing, a one-minute sweep for stuck
    imports, and the daily audit partition job. The import job is described step
    by step.
  - Frontend (§5): pages by role, plus one Report page whose buttons come from
    allowedActions; the API client; every query and mutation hook with its
    refresh rule; the form built from the template, running the same validator
    as the API; and the loading, error, empty and stale components.
  - Naming and testing (§7–§8): Tests run against a real Postgres with no mocks.
    Each test creates its own tenant, and test names cite requirement IDs, so
    the REQUIREMENTS checklist traces to tests.

  Two technical traps this document guards against:
  - The camelCase conversion must apply to top-level column names only. A
    recursive converter would rename field keys inside answers (roof_condition →
    roofCondition), silently breaking validation and the field filter.
  - A refetch must never overwrite unsaved edits in the form. Instead, a banner
    says the report changed, and saving anyway leads to the conflict dialog.

  Mismatches with the other documents: STRUCTURE.md already follows two of the
  fixes from my consistency check, which you haven't approved yet:
  - Its example service checks the status before the version. RULES §2 and
    DATA_MODEL §8.2 still have the opposite order.
  - It states that an import finishes even if the uploader is removed
    (EC-BLK-15).

  It still uses GET /api/reports/mine, so admins can't list drafts yet (fix 1).

  Nothing is committed yet: RULES.md, API.md and STRUCTURE.md are new since your
  last commit.

  Should I apply the consistency fixes (1, 2 and 4–10) across all the docs?

❯ Write docs/BUILD_PLAN.md: about 8 phases for roughly 2 hours of building,
  each building on the one before, foundation first: setup → database and
  isolation → shared business rules → API core → review and audit → CSV import
  → web screens → verify and document. For each phase: goal, tasks, tests, a
  "done when" check, the requirement ids it covers, and commit messages. Make
  sure every MVP requirement is in some phase.

⏺ Write(BUILD_PLAN.md)
  ⎿  Wrote 499 lines to BUILD_PLAN.md
      1 # InspectHub — Build plan
      2
      3 Eight phases, each building on the one before, for about **2 hour
        s** of building with heavy AI assistance. Each phase ends with a
        "done when" check that must pass before the next phase starts, an
        d with commits. The brief grades commit history, so there are sev
        eral small commits per phase rather than one large one.
      4
      5 The design this plan builds is in [ARCHITECTURE.md](ARCHITECTURE.
        md), [DATA_MODEL.md](DATA_MODEL.md), [RULES.md](RULES.md), [API.m
     … +495 lines (~27 KB) (ctrl+o to expand)

⏺ Written for: you while building, and the assessment reviewers reading how the
  project was planned.

  I wrote docs/BUILD_PLAN.md with the eight phases you listed, totalling 120
  minutes. Each phase has a goal, tasks, tests named by edge-case ID, a "done
  when" check you can actually run, the requirement IDs it covers, and 4–8
  commit messages.

  ┌─────────────────┬─────────┬─────────────────────────────────────────────┐
  │      Phase      │ Minutes │            "Done when" in short             │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 1 Setup         │ 10      │ Postgres up with both roles; lint, tests    │
  │                 │         │ and CI pass                                 │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 2 Database and  │ 15      │ Migrations run on an empty database; tests  │
  │ isolation       │         │ prove RLS, grants and audit immutability    │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 3 Shared        │ 15      │ Table-driven unit tests for permissions,    │
  │ business rules  │         │ the status machine and validation pass      │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 4 API core      │ 20      │ docker compose up, then sign in, draft,     │
  │                 │         │ save and submit with curl                   │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 5 Review and    │         │ Field filter, paging, self-assign and       │
  │ audit           │ 15      │ approve all work; each step shows in the    │
  │                 │         │ audit log                                   │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 6 CSV import    │ 15      │ The demo CSV goes queued → running →        │
  │                 │         │ completed; re-uploading it creates nothing  │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 7 Web screens   │ 20      │ The whole story works in two browser        │
  │                 │         │ windows, including the conflict dialog      │
  ├─────────────────┼─────────┼─────────────────────────────────────────────┤
  │ 8 Verify and    │ 10      │ Fresh clone works, query plans recorded,    │
  │ document        │         │ README.md, DESIGN.md and ai/ complete       │
  └─────────────────┴─────────┴─────────────────────────────────────────────┘

  - Coverage: §10 maps every MVP item (FR, NFR, A, EC, DEL, DQ and OPT-1) to the
    phase where it's built and tested. Everything out of scope is listed at the
    end.
  - Checkpoints: at 1:00 and 1:30, plus a cut order if you fall behind. Admin
    reassignment goes first; nothing in the brief's minimum scope is cut.
  - "Before starting" section: settle the open document fixes, and email the
    hiring team about A-15 and A-17.

  Things to know:
  - The plan assumes RLS and audit partitioning are in the MVP, as DATA_MODEL.md
    designs them. REQUIREMENTS.md and ARCHITECTURE.md still say they're out.
  - Phase 4 includes an admin list of every report, including drafts. It's
    needed for FR-USR-7, but API.md doesn't have that endpoint yet (consistency
    fix 1).
  - Two hours is realistic only for the code, and only with heavy AI help. Phase
    8's 10 minutes works only because the design documents already exist. If
    you can, give README.md, DESIGN.md and AI_NOTES.md separate time.

  Nothing is committed yet: RULES.md, API.md, STRUCTURE.md and BUILD_PLAN.md are
  new since your last commit, and the consistency fixes are still pending.

  Should I apply the consistency fixes across the docs first, and then commit
  all the new docs?

❯ Is any MVP requirement id not covered by a phase?

⏺ Bash(cat > /private/tmp/claude-145442810/s/797334646682/scratchpad/cov.py
      <<'EOF'
      import re,sys…)
  ⎿  (No output)

⏺ Bash(python3 - <<'EOF'
      p='BUILD_PLAN.md'; s=open(p).read()…)
  ⎿  (No output)

⏺ No, every MVP requirement ID has a phase. I checked with a script rather than
  by eye: it read all 223 IDs from REQUIREMENTS.md, expanded the ranges like
  "EC-REP-1 to EC-REP-13" in BUILD_PLAN.md, and compared the two.

  - Not covered by any phase: only OPT-2 to OPT-5 (live updates, dashboard and
    export, comparing template versions, metrics and load testing). That's
    expected, since the MVP scope puts them out.
  - One gap I fixed: ASM-1 to ASM-5 (how the work is assessed) were in Phase 8's
    "Covers" line but missing from the coverage table in §10. I added a row for
    them.
  - The coverage table and the phases' "Covers" lines agree: every ID in the
    table also appears in the matching phase.

  Two IDs are covered on paper, but the documents they depend on don't support
  them yet:

  - FR-USR-7 (admins see everything) relies on Phase 4's admin list of reports,
    which API.md doesn't define yet. That's consistency fix 1.
  - EC-BLK-9 (the same file uploaded twice) is covered with the changed MVP
    behaviour: the second upload runs and every row is skipped. The edge case's
    own text in REQUIREMENTS.md still describes the dropped whole-file shortcut;
    only the "Changed for the MVP" note overrides it.

  Both go away once the consistency fixes are applied to the documents.

❯ Write CLAUDE.md so every later session follows the same rules: the stack, the
  structure, business rules only in packages/domain, every request in a tenant
  transaction with ctx passed explicitly, audit in the same transaction,
  keyset pagination, one error shape, no secrets, use standard libraries.
  Workflow: one phase at a time, plan first and wait for my go, run lint and
  tests, never weaken a test to pass, commit with the planned messages, don't
  push. When I correct you, append a line to ai/AI_NOTES_LOG.md.

⏺ Write(/Users/me/Desktop/Graphai/CLAUDE.md)
  ⎿  Wrote 105 lines to /Users/me/Desktop/Graphai/CLAUDE.md
       1 # CLAUDE.md — InspectHub
       2
       3 Rules for every session in this repository. The design documents
          in `docs/` are the specification. When this file and a document
          disagree, stop and ask.
       4
       5 | Read before | Document |
       6 |---|---|
       7 | Any work | `docs/BUILD_PLAN.md` (which phase we're in, its tas
         ks, tests, "done when" check and commit messages) |
     … +98 lines (ctrl+o to expand)

⏺ Written for: future Claude Code sessions in this repository.

  I wrote CLAUDE.md at the repo root, where every session loads it. It has five
  parts:

  - Which document to read for what: BUILD_PLAN.md for the current phase, then
    REQUIREMENTS.md, DATA_MODEL.md, RULES.md, API.md and STRUCTURE.md.
  - Stack: fixed, with no adding, swapping or upgrading libraries without
    asking, and standard libraries for solved problems.
  - Structure: the six packages and the direction imports flow in. The ESLint
    rule enforcing it must never be disabled.
  - 10 code rules: your eight, plus three that close loopholes:
    - SQL always goes through Knex bindings, and only top-level column names are
      converted between snake_case and camelCase;
    - database changes always go in a new migration;
    - no dead or copy-pasted code.
  - Workflow:
    - one phase at a time, with a plan and a wait for "go";
    - lint, tests and the phase's "done when" check before reporting done,
      quoting the output of any failure;
    - an explicit list of what counts as weakening a test;
    - commits use the planned messages, files are staged by name, and
      --no-verify is never used;
    - never push;
    - stop and ask when the code has to differ from a document.
  - Corrections log: one line per correction in ai/AI_NOTES_LOG.md, append-only,
    with a fixed format.

  ctx doesn't match STRUCTURE.md yet. CLAUDE.md now defines ctx = { trx,
  tenantId, actor, requestId }, passed as the first argument to every repository
  and to recordAudit. STRUCTURE.md §3 still shows repositories called as (trx,
  tenantId, …). CLAUDE.md says to stop and ask on any disagreement, so the first
  session will stall on this until STRUCTURE.md is updated.

  ai/AI_NOTES_LOG.md doesn't exist yet. The first session creates it on the
  first correction.

  Should I update STRUCTURE.md to the ctx signature, apply the other pending
  consistency fixes, and then commit the new docs and CLAUDE.md?