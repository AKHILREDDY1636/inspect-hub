# InspectHub

Multi-tenant inspection reports: inspectors fill in reports from a template, one by one or as a CSV upload, and reviewers approve or reject them. Every change is recorded in an audit log.

The design documents are in [`docs/`](docs/).

## Run it

Needs Docker with Compose.

```sh
cp .env.example .env
docker compose up --build
```

Open <http://localhost:3000>. The API serves the web app and the API (`/api`) from the same origin. Startup migrates the database and loads the demo data. It's safe to run again: the demo data is added only once.

To start again from an empty database, with fresh demo data:

```sh
docker compose down -v && docker compose up --build
```

## Demo logins

Every demo user's password is `inspecthub-demo`. These are local demo accounts only.

| Organisation code | Role | Email |
|---|---|---|
| `acme` | admin | `admin@acme.test` |
| `acme` | inspector | `inspector@acme.test` |
| `acme` | reviewer | `reviewer@acme.test` |
| `globex` | admin | `admin@globex.test` |
| `globex` | inspector | `inspector@globex.test` |
| `globex` | reviewer | `reviewer@globex.test` |

A CSV to upload as the inspector is in [`packages/db/fixtures/demo-import.csv`](packages/db/fixtures/demo-import.csv). It has good rows, bad rows and a duplicate reference.

## Develop

Needs Node 24 (see `.nvmrc`).

```sh
npm install
docker compose up -d                # the stack, including the db-test database
npm run lint && npm run format:check
npm test                            # unit tests, plus API, worker and database tests against db-test
npm run dev -w @inspecthub/web      # the web app with hot reload on :5173, using the API on :3000
```

## UI checklist

A manual walkthrough against `docker compose up`, in two browser windows (one of them private) signed in as different users. Each line names the requirement it checks ([docs/REQUIREMENTS.md](docs/REQUIREMENTS.md)).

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
