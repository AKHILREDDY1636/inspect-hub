# AI notes

## How I used AI tools

**Claude (chat), for planning and as a second reviewer.**
- Understood the brief and broke it into requirements, hard parts and a minimum scope.
- Compared options before choosing: PostgreSQL vs MongoDB for forms whose fields differ per
  template, pg-boss vs RabbitMQ/BullMQ, Sequelize vs Knex, sessions vs JWT, polling vs live updates.
- Produced a first design write-up and a build plan.
- During the build, I pasted Claude Code's plans and reports into this chat to get a second
  opinion before saying "go". Several corrections below came from that cross-check.

**Claude Code, to build the project.**
- Started from an empty folder holding only the brief.
- Wrote the requirements, architecture, data model, API, build plan and `CLAUDE.md`, then built
  the app in phases: setup, database and isolation, shared rules, API, review queue, CSV import,
  web screens, then docs and the scale check.
- In every phase I asked for a plan first, read it, answered its questions, and only then said
  "go". It committed in small steps, and I pushed after checking.
- When I hit the session limit mid-phase, I started a new session with a short summary, and it
  checked git and the files before continuing.

**How I checked the AI's work.**
- Read every plan and report before approving.
- Ran `npm test` myself, and tried the API with `curl` (sign in, create, save, submit).
- Did the 9-step browser walkthrough myself, using two windows for the race cases: two
  reviewers assigning the same report, two people saving the same report, and checking that the
  second company sees none of the first company's data.
- Asked for a scale check with 200,000 reports instead of trusting "fast by design".

## Where the AI was wrong or suboptimal

1. **pg-boss permissions.** Claude Code's plan had the API and worker create pg-boss's tables
   when they start. They connect as the limited app user, which can't create tables, so the app
   would have failed on first start. I spotted it when I cross-checked the plan with the Claude
   chat. Fix: the one-shot `migrate` service creates the pg-boss schema as the owner and grants
   the app user access, and the app starts pg-boss with `migrate: false`. Claude Code later
   found one more case of this (pg-boss's background `REINDEX`) and set `reindex: false` too.

2. **Sorting the admin queue by `updated_at`.** This was my suggestion, taken from the planning
   chat. Claude Code pushed back: `updated_at` changes on every save, so with cursor paging a
   report can jump between pages, and the admin sees it twice or misses it. We sorted by
   `created_at` instead, with its own index.

3. **Sequelize vs Knex.** The planning chat told me to use Sequelize, but my recorded decision
   in the docs (made in the Claude Code design session) was Knex. Claude Code checked the docs,
   kept Knex, and asked me to confirm instead of silently switching. Lesson: advice from one AI
   session can contradict decisions made in another; the written docs are the source of truth.

4. **Raw SQL in an error message.** When an import failed for good, the stored error was the
   database driver's message, including the SQL text, and the import page would have shown it
   to the user. Claude Code's own end-to-end retry test caught it. Fix: the user sees a fixed
   message; the real error goes to the worker log with the import ID.

5. **Wrong context when resuming.** After the session limit, my resume prompt said README.md was
   already started. It wasn't. Claude Code checked the files instead of trusting my summary,
   told me, and wrote it properly.

Two smaller ones worth noting:
- **Scope drift from my own prompt.** I sent a test prompt that assumed row-level security,
  which my requirements had left out of the MVP. Claude Code flagged the conflict instead of
  quietly changing scope, and I decided: row-level security in, audit partitioning out.
- **A claim the AI corrected itself.** In the scale check write-up, Claude Code first wrote that
  an expression index or extended statistics would fix the slow field filter. Before
  committing, it checked and replaced that, since Postgres doesn't use those for `@>` estimates.

## What I decided or did myself

- **Stack:** React (JavaScript), Node with Express, and PostgreSQL, because that's what I know
  best. I questioned MongoDB vs PostgreSQL before deciding.
- **Scope, given my time limit:**
  - row-level security in, monthly audit partitioning out (documented as a next step);
  - Phase 4 split into two checkpoints;
  - no separate admin list (admins use the review queue);
  - no extra Node-version tooling;
  - a plain UI with only a small CSS pass.
- **The field-filter finding:** the scale check showed a rare filter value can take about
  190 ms. I chose not to rush a fix, because it's under the 500 ms target. It's documented
  in DESIGN.md with the planned fix.
- **Testing the UI myself:** I ran the browser walkthrough and reported that every app-created
  report showed as "Untitled", which we then fixed.
- **These notes:** drafted with Claude's help from my correction log (`AI_NOTES_LOG.md`) and
  my chats. I checked that every point is true and edited them before committing.

## Files in this folder

- **Conversation exports:** the planning chat with Claude, and the Claude Code sessions for
  design and each group of build phases.
- **`AI_NOTES_LOG.md`:** the running log of corrections, written during the build.

Secrets and personal data were removed from the exports before committing.