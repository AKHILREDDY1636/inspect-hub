# InspectHub — HTTP API

Every endpoint the SPA uses. Permissions, status rules, validation and error codes are defined in [RULES.md](RULES.md); this file says which endpoint applies them. IDs such as `T5` (a status transition) refer to RULES.md §2, and IDs such as `EC-REV-1` to [REQUIREMENTS.md](REQUIREMENTS.md).

---

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api`. The API also serves the built SPA from `/`. |
| Format | JSON with `camelCase` keys. IDs are UUIDs. Timestamps are ISO 8601 in UTC with milliseconds (`2026-12-11T09:30:00.123Z`). Dates are `YYYY-MM-DD`. |
| Authentication | Session cookie `ih.sid` (httpOnly, `SameSite=Lax`, `Secure` in production through `COOKIE_SECURE`), set by `POST /api/auth/login`. It expires after 8 hours without a request. Every endpoint except `login` and `health` needs it. |
| Protection against cross-site requests | Every `POST`, `PUT`, `PATCH` and `DELETE`, including `login`, must send the header `X-Requested-With: InspectHub`. Without it: `403 CSRF_CHECK_FAILED`. |
| Body limits | JSON bodies up to 2 MiB; CSV uploads up to 20 MiB. Over the limit: `413 PAYLOAD_TOO_LARGE`. |
| Errors | Always `{ "error": { "code", "message", "details"?, "requestId" } }`. The codes are in RULES.md §7. |
| Lists | `{ "items": [ … ], "nextCursor": "…" \| null }`. Pass `nextCursor` back as `?cursor=` to get the next page. `limit` is 1–100, default 50. There are no total counts. |
| Optimistic locking | Endpoints that change a report's answers or submit it take the `version` the client last saw. A mismatch gets `409 VERSION_CONFLICT`. Assigning, deciding and sending back don't take a version: their own conditions on the status protect them (DATA_MODEL.md §8.3). |

### Errors that can occur on any endpoint

These aren't repeated for each endpoint:

| Code | When |
|---|---|
| `401 UNAUTHENTICATED` | No valid session, or the user has been removed (EC-USR-1) |
| `403 CSRF_CHECK_FAILED` | A change request without the header |
| `400 MALFORMED_REQUEST` | The body isn't valid JSON, or a required parameter is missing |
| `413 PAYLOAD_TOO_LARGE` | The body is over its limit |
| `500 INTERNAL_ERROR` | Anything unexpected |

### Common objects

**User**

```json
{ "id": "…", "email": "ana@acme.test", "displayName": "Ana Inspector",
  "role": "inspector", "active": true, "createdAt": "…" }
```

**UserRef**, used inside other objects: `{ "id": "…", "displayName": "Ana Inspector" }`

**Report**

```json
{
  "id": "…",
  "reference": "INS-0001",
  "status": "submitted",
  "version": 4,
  "template": { "id": "…", "key": "property_inspection", "name": "Property inspection" },
  "templateVersion": 2,
  "inspector": { "id": "…", "displayName": "Ana Inspector" },
  "assignee": null,
  "answers": { "roof_condition": "poor", "gutters_clear": false },
  "importId": null,
  "createdAt": "…", "updatedAt": "…", "submittedAt": "…", "decidedAt": null,
  "allowedActions": ["edit", "assign"]
}
```

`allowedActions` comes from the same permission function the server enforces (RULES.md §1). The UI uses it only to show or hide buttons. Possible values: `edit`, `submit`, `assign`, `reassign`, `approve`, `reject`, `sendBack`.

**ReportSummary**, used in lists: the Report fields **without** `answers` and `allowedActions`.

---

## 2. Health

### `GET /api/health`
- **Roles:** none needed.
- **Response:** `200 { "status": "ok" }` if the database answers `SELECT 1`; otherwise `503 { "status": "unavailable" }`. Used by the Docker Compose health check.
- **Audit:** none.

---

## 3. Authentication

### `POST /api/auth/login`
- **Roles:** none needed.
- **Request:** `{ "organisation": "acme", "email": "ana@acme.test", "password": "…" }`
- **Response:** `200 { "user": User, "tenant": { "id", "code", "name" } }`. Issues a new session ID and sets the cookie.
- **Errors:**
  - `401 INVALID_CREDENTIALS` for an unknown organisation, an unknown email, a wrong password or a removed user. It's the same response, taking about the same time, in every case (EC-USR-5).
  - `422 VALIDATION_FAILED` if a field is missing or empty.
- **Audit:** none (A-26).

### `POST /api/auth/logout`
- **Roles:** any.
- **Response:** `204`. Destroys the session and clears the cookie.
- **Audit:** none.

### `GET /api/auth/me`
- **Roles:** any.
- **Response:** `200 { "user": User, "tenant": { "id", "code", "name" } }`. The user is re-read from the database on every request, so a role change shows up here straight away (EC-USR-2). The SPA calls this on start, and after any `403`.
- **Audit:** none.

---

## 4. Users

### `GET /api/users`
- **Roles:** admin.
- **Query:** `role` (`admin` | `inspector` | `reviewer`), `active` (`true` | `false`). Both optional.
- **Response:** `200 { "items": [User], "nextCursor": null }`. The whole tenant, sorted by `displayName`. Not paginated, because a tenant has at most about 1,000 users.
- **Errors:** `403 FORBIDDEN`.
- **Audit:** none.

### `GET /api/users/directory`
- **Roles:** any.
- **Response:** `200 { "items": [{ "id", "displayName", "role", "active" }] }`, for every user in the tenant, including removed ones.
- **Why it exists:** reviewers need inspector and reviewer names for the queue's filters, but must not see emails or user management.
- **Audit:** none.

### `POST /api/users`
- **Roles:** admin.
- **Request:** `{ "email": "…", "displayName": "…", "role": "reviewer", "temporaryPassword": "…" }`. The password must be at least 12 characters (A-23).
- **Response:** `201 User`.
- **Errors:**
  - `409 EMAIL_TAKEN` if the email exists in this tenant, including on a removed user (EC-USR-4);
  - `422 VALIDATION_FAILED`.
- **Audit:** `user.added`.

### `PATCH /api/users/:id/role`
- **Roles:** admin.
- **Request:** `{ "role": "admin" }`
- **Response:** `200 { "changed": true, "user": User }`, or `{ "changed": false, … }` if the user already has that role (nothing is written).
- **Errors:**
  - `404 NOT_FOUND`;
  - `409 CANNOT_CHANGE_OWN_ACCOUNT` if it's the admin's own account (EC-USR-3);
  - `409 USER_INACTIVE` if the user has been removed;
  - `422 VALIDATION_FAILED`.
- **Audit:** `user.role_changed`.

### `DELETE /api/users/:id`
- **Roles:** admin.
- **What it does:** removes a user by **deactivating** them (A-21). They can't sign in any more, and their sessions are deleted. Reports and audit history keep pointing at them, and reports they hold `in_review` stay assigned until an admin reassigns them (EC-USR-7).
- **Response:** `200 { "user": User }`, with `active: false`.
- **Errors:**
  - `404 NOT_FOUND`;
  - `409 CANNOT_CHANGE_OWN_ACCOUNT` if it's the admin's own account;
  - `409 USER_INACTIVE` if the user is already removed.
- **Audit:** `user.removed`.

---

## 5. Templates

### `GET /api/templates`
- **Roles:** any.
- **Response:** `200 { "items": [{ "id", "key", "name", "latestVersion", "updatedAt" }] }`, sorted by name.
- **Audit:** none.

### `GET /api/templates/:id`
- **Roles:** any.
- **Response:** `200 { "id", "key", "name", "latestVersion", "definition", "versions": [{ "version", "createdAt", "createdBy": UserRef }] }`. `definition` is the **latest** version's definition (RULES.md §3).
- **Errors:** `404 NOT_FOUND`.
- **Audit:** none.

### `GET /api/templates/:id/versions/:version`
- **Roles:** any.
- **Response:** `200 { "templateId", "version", "definition", "createdAt" }`. Used to show a report created on an older version (EC-TPL-4). It can be cached for a long time, because a version never changes.
- **Errors:** `404 NOT_FOUND`.
- **Audit:** none.

### `POST /api/templates`
- **Roles:** admin.
- **MVP:** not exposed over HTTP. The seed script calls the same `templates.create` service, which applies the same validation and audit.
- **Request:** `{ "key": "property_inspection", "name": "Property inspection", "definition": { … } }`
- **Response:** `201 { "id", "key", "name", "latestVersion": 1 }`.
- **Errors:**
  - `409 TEMPLATE_KEY_TAKEN`;
  - `422 VALIDATION_FAILED`, with every problem in the definition (EC-TPL-1).
- **Audit:** `template.created`.

### `POST /api/templates/:id/versions`
- **Roles:** admin.
- **MVP:** not exposed over HTTP; the seed script publishes v2 through the `templates.publishVersion` service.
- **Request:** `{ "basedOnVersion": 1, "definition": { … } }`
- **Response:** `201 { "templateId", "version": 2 }`.
- **Errors:**
  - `404 NOT_FOUND`;
  - `409 TEMPLATE_VERSION_CONFLICT` if another version was published after `basedOnVersion` (EC-TPL-2);
  - `422 VALIDATION_FAILED`.
- **Audit:** `template.version_created`.

---

## 6. Reports

### `POST /api/reports`
- **Roles:** inspector.
- **Request:** `{ "templateId": "…" }`
- **Response:** `201 Report`, with status `draft`, `version: 1`, empty `answers`, pinned to the template's latest version (T1).
- **Errors:** `403 FORBIDDEN`; `422 INVALID_REFERENCE` if the template doesn't exist in this tenant (EC-TEN-2).
- **Audit:** `report.created`.

### `GET /api/reports/mine`
- **Roles:** inspector.
- **Query:** `status` (optional, any status including `draft`), `cursor`, `limit`.
- **Sort:** `createdAt DESC, id DESC`. `createdAt` never changes, so pages stay stable while the inspector keeps working.
- **Response:** `200 { "items": [ReportSummary], "nextCursor" }`.
- **Errors:** `422 INVALID_FILTER`, `422 INVALID_CURSOR`.
- **Audit:** none.

### `GET /api/reports/:id`
- **Roles:**
  - admin: any report;
  - inspector: their own;
  - reviewer: any report that isn't a draft.
- **Response:** `200 Report`, including `answers` and `allowedActions`. The client gets the matching definition from `GET /api/templates/:id/versions/:templateVersion`.
- **Errors:** `404 NOT_FOUND`, which also covers "not visible to you" (EC-TEN-6, EC-TEN-7).
- **Audit:** none.

### `PUT /api/reports/:id/answers`
- **Roles:** inspector who owns the report (T3, T5).
- **Request:** `{ "version": 3, "answers": { … }, "reason": "Corrected roof age after re-check" }`
  - `answers` **replaces** the stored answers completely.
  - `reason` is required when the status is `submitted`, and ignored for drafts.
- **Validation:** `draft` mode for drafts; `submit` mode for submitted reports (RULES.md §4).
- **Response:**
  - `200 { "changed": true, "report": Report }`;
  - or `200 { "changed": false, "report": Report }` if nothing changed. Nothing is written in that case (EC-REP-4).
- **Errors**, in this order (RULES.md §2):
  - `404 NOT_FOUND`;
  - `403 FORBIDDEN` if the user isn't the owner;
  - `409 REPORT_LOCKED`, with `currentStatus` (EC-REP-6);
  - `409 VERSION_CONFLICT`, with `currentVersion` (EC-REP-1, EC-REP-2);
  - `422 REASON_REQUIRED` (EC-REP-3);
  - `422 VALIDATION_FAILED`, with `fields` (EC-REP-5, EC-REP-7, EC-REP-12).
- **Audit:** `report.draft_edited` for a draft; `report.edited` with the reason for a submitted report. Both record each changed field's old and new value.

### `POST /api/reports/:id/submit`
- **Roles:** inspector who owns the report (T4).
- **Request:** `{ "version": 5 }`. Submits the answers already saved; save first if there are unsaved changes.
- **Validation:** `submit` mode, on the stored answers.
- **Response:** `200 Report`, with status `submitted` and `submittedAt` set.
- **Errors**, in this order (RULES.md §2):
  - `404`;
  - `403`;
  - `409 INVALID_TRANSITION` if the report isn't a draft. That includes a second click on Submit (EC-REP-9).
  - `409 VERSION_CONFLICT`;
  - `422 VALIDATION_FAILED`, listing every failing field (EC-REP-8).
- **Audit:** `report.submitted`.

### `POST /api/reports/:id/assign`
- **Roles:**
  - reviewer: assigns the report to themselves (T6);
  - admin: assigns it to a reviewer (T7), or reassigns it (T8).
- **Request:**
  - reviewer: `{}`, which means "me";
  - admin: `{ "assigneeId": "…", "expectedAssigneeId": "…" | null }`. `expectedAssigneeId` is who was assigned when the admin chose (`null` for nobody), and is required for admins.
- **What it does:**
  - if the report is `submitted`, it moves to `in_review` with the new assignee;
  - if it's already `in_review` and the caller is an admin, only the assignee changes.
- **Response:** `200 Report`.
- **Errors:**
  - `404`;
  - `403 FORBIDDEN` for an inspector, or for a reviewer sending `assigneeId`;
  - `409 ALREADY_ASSIGNED`, with `assigneeId`, if someone else took it first (EC-REV-1, EC-REV-2). For an admin, that's whenever the report's assignee is no longer `expectedAssigneeId`: an admin who saw the report unassigned, when a reviewer claimed it a moment earlier, gets `409` and never a silent reassignment, however the two requests are timed;
  - `409 INVALID_TRANSITION`, with `currentStatus`, for any other status (EC-REV-3);
  - `422 INVALID_REFERENCE` if the assignee isn't an active reviewer in this tenant (EC-REV-4, EC-TEN-2);
  - `422 VALIDATION_FAILED` for an admin who leaves out `expectedAssigneeId`.
- **Audit:** `report.assigned`, or `report.reassigned` when the report was already `in_review` (EC-REV-5). Reassigning to the current assignee changes nothing, writes no audit entry, and returns the unchanged report.

### `POST /api/reports/:id/decision`
- **Roles:** the reviewer assigned to the report (T9, T10).
- **Request:** `{ "decision": "approve" | "reject", "reason": "…" }`. The reason is required for both.
- **Response:** `200 Report`, with status `approved` or `rejected` and `decidedAt` set.
- **Errors:**
  - `404`;
  - `403 FORBIDDEN` if the caller isn't the assigned reviewer, including one just reassigned away (EC-REV-6);
    Permission is checked before the status (RULES.md §2), so a reviewer deciding a `submitted` report nobody is assigned to gets `403`, not `409`.
  - `409 INVALID_TRANSITION` if the report isn't `in_review`, including a second decision (EC-REV-8);
  - `422 REASON_REQUIRED` (EC-REV-7);
  - `422 VALIDATION_FAILED` if `decision` is invalid.
- **Audit:** `report.approved` or `report.rejected`, with the reason.

### `POST /api/reports/:id/send-back`
- **Roles:** the owning inspector, or an admin (T11, A-2).
- **Request:** `{ "reason": "…" }`. The reason is optional.
- **Response:** `200 Report`, with status `draft`, no assignee, and `decidedAt` cleared.
- **Errors:**
  - `404`;
  - `403` for a reviewer, or an inspector who isn't the owner (EC-REP-11);
  - `409 INVALID_TRANSITION` if the report isn't `rejected`.
- **Audit:** `report.sent_back`.

### `GET /api/reports/:id/history`
- **Roles:** anyone who can see the report (A-26).
- **Response:** `200 { "items": [AuditEntry] }`, newest first. The whole history in one response, since a report has tens of entries, not thousands.
- **Errors:** `404 NOT_FOUND`.
- **Audit:** none.

**AuditEntry:**

```json
{ "id": "…", "createdAt": "…", "actor": { "id": "…", "displayName": "Rui Reviewer" },
  "entityType": "report", "entityId": "…", "action": "report.rejected",
  "changes": { "status": { "old": "in_review", "new": "rejected" } },
  "reason": "Photos of the roof are missing.", "importId": null }
```

---

## 7. Review queue

### `GET /api/review-queue`
- **Roles:** reviewer, admin.
  - Reviewers never see drafts (A-10).
  - Admins see every report, drafts included, so this is also the admin's list of all reports. There's no separate admin list endpoint.
- **Response:** `200 { "items": [ReportSummary], "nextCursor": "…" | null }`.
- **Audit:** none.

### Filters

All filters are optional and combine with AND.

| Parameter | Type | Meaning |
|---|---|---|
| `status` | `draft` (admins only) \| `submitted` \| `in_review` \| `approved` \| `rejected` | One status. If left out: every status except `draft` for a reviewer, every status for an admin. A reviewer asking for `draft` gets `422 INVALID_FILTER`. |
| `templateId` | UUID | Reports of this template, any version |
| `field` | field key | The field-value filter (A-11). **Needs `templateId` and `value`.** |
| `value` | string | The value `field` must equal. It's converted to the field's type with the same rules as a CSV cell (RULES.md §5): `25` becomes a number, `yes` becomes `true`, `Poor` matches the option `poor`. |
| `submittedFrom` | `YYYY-MM-DD` | Submitted on or after this date (00:00 UTC) |
| `submittedTo` | `YYYY-MM-DD` | Submitted on or before this date, inclusive. Sent to the database as "before the next day at 00:00 UTC". |
| `inspectorId` | UUID | Reports owned by this inspector |
| `assigneeId` | UUID or `me` | Reports assigned to this reviewer. `me` means the caller. |
| `limit` | 1–100 | The page size; default 50 |
| `cursor` | string | `nextCursor` from the previous page |

**Example:**

```
GET /api/review-queue?status=submitted&templateId=6f1c…&field=roof_condition&value=poor&submittedFrom=2026-12-01
```

**Validation errors** (`422 INVALID_FILTER`, listing each problem in `details.fields`) (EC-REV-10):
- `field` given without `templateId` or `value`;
- a `field` that doesn't exist in any version of the template;
- a `value` that can't be converted to the field's type;
- `submittedFrom` after `submittedTo`;
- an unknown `status`;
- an ID that isn't a UUID.

An ID belonging to another tenant isn't an error. It simply matches nothing, so the list comes back empty (EC-TEN-3). That includes a `templateId` from another tenant with a field filter: the field can't be checked against a template the caller can't see, so the list is empty rather than `422`.

### Sorting

The order is fixed for each role, with `id DESC` breaking ties:

- **Reviewers:** newest submitted first (`submittedAt DESC`).
- **Admins:** newest created first (`createdAt DESC`). Drafts have no `submittedAt`, so the admin's view, which includes them, sorts on a key every report has. `createdAt` never changes, so pages stay stable while reports are edited. `updatedAt` would move an edited report between pages and repeat or skip rows (EC-REV-9). Served by index R10 (DATA_MODEL.md §6).

There's no `sort` parameter in the MVP (REQUIREMENTS.md, MVP scope). Each extra sort order would need its own cursor format and its own indexes, and the minimum scope doesn't ask for one.

### Cursor

- `nextCursor` is opaque to the client. It's `base64url` of `{"k":"<view>","s":"<sort key>","i":"<id>"}` taken from the last item on the page, and the server reads it as "rows after this position" (DATA_MODEL.md §8.1). The view `k` is `s` for a reviewer's view (sorted on `submittedAt`) and `c` for an admin's (sorted on `createdAt`), so a cursor used in the other view is refused instead of giving a silently wrong page.
- `nextCursor` is `null` on the last page. The server fetches `limit + 1` rows to know whether there's another page, and never counts rows.
- A cursor only makes sense with the filters it was issued for. When the filters change, the SPA starts again without a cursor.
- A cursor that can't be decoded or validated gets `422 INVALID_CURSOR`.
- Paging is stable: rows aren't repeated or skipped while other people make changes. A report whose status changes can drop out of a filtered list (EC-REV-9).

### Freshness

The SPA polls this endpoint every 15 seconds, and whenever the window regains focus. After the user's own assign or decision, it refetches straight away. On `409 ALREADY_ASSIGNED` it refetches and tells the user (EC-REV-1).

---

## 8. Imports

### `POST /api/imports`
- **Roles:** inspector.
- **Request:** `multipart/form-data` with `templateId` and `file` (CSV, at most 20 MiB).
- **What happens in the request:**
  1. The file is read and checked: encoding, the header, at most 10,000 data rows.
  2. In one transaction: the import is stored with the template's latest version pinned, the file is stored, and an `import.created` audit entry is written.
  3. The job is enqueued, and the API answers straight away. Rows are processed later by the worker. If enqueuing fails after the commit, the request fails, and the sweep queues the import within a few minutes (DATA_MODEL.md §8.6).
- **Response:** `202 { "importId": "…", "status": "queued", "totalRows": 1234 }`.
- **The same file again** (identical bytes, same template, and the earlier import didn't fail; A-17, EC-BLK-9): `200 { "importId": "<the earlier import>", "status": "…", "totalRows": 1234, "existingImport": true }`. Nothing is created, queued or audited, also when both uploads arrive at once. The file name doesn't matter, only the content.
- **Errors**, all returned before any import is created:
  - `403 FORBIDDEN` for any role other than inspector;
  - `413 PAYLOAD_TOO_LARGE`, with `limitBytes`;
  - `422 VALIDATION_FAILED` without a `file` or a `templateId`;
  - `422 INVALID_FILE` (EC-BLK-2), including a file the parser can't get through, such as a quote that never closes, naming the line (EC-BLK-6);
  - `422 INVALID_CSV_HEADER`, with `problems` (EC-BLK-1);
  - `422 TOO_MANY_ROWS`, with `limit` and `found` (EC-BLK-3);
  - `422 INVALID_REFERENCE` if the template isn't in this tenant.
- **Audit:** `import.created`. While the worker runs, it writes `report.created` and `report.submitted` for each created row, and then `import.completed` or `import.failed` (RULES.md §6).

### `GET /api/imports`
- **Roles:** inspector (their own imports), admin (every import in the tenant).
- **Query:** `cursor`, `limit`.
- **Sort:** `createdAt DESC, id DESC`.
- **Response:** `200 { "items": [ImportSummary], "nextCursor" }`.
- **Audit:** none.

### `GET /api/imports/:id`
- **Roles:** the uploader, or an admin.
- **Response:**

  ```json
  { "id": "…", "fileName": "december.csv", "status": "running",
    "template": { "id": "…", "name": "Property inspection" }, "templateVersion": 2,
    "uploadedBy": { "id": "…", "displayName": "Ana Inspector" },
    "totalRows": 1234, "processedRows": 500,
    "createdCount": 480, "failedCount": 12, "skippedCount": 8,
    "error": null, "createdAt": "…", "startedAt": "…", "finishedAt": null }
  ```

  `status` is one of `queued`, `running`, `completed` or `failed`. **ImportSummary**, used in lists, is the same object.
- **Errors:** `404 NOT_FOUND`.
- **Freshness:** the SPA polls this every 1–2 seconds while `status` is `queued` or `running`, and stops when it's finished. The progress comes from the database, so reloading the page or coming back later picks it up again (EC-BLK-16, EC-UI-6).
- **Audit:** none.

### `GET /api/imports/:id/rows`
- **Roles:** the uploader, or an admin.
- **Query:** `outcome` (`created` | `failed` | `skipped`, optional), `cursor`, `limit` (up to 500).
- **Sort:** `rowNumber ASC`. Row 1 is the first row after the header.
- **Response:**

  ```json
  { "items": [
      { "rowNumber": 7, "outcome": "failed", "reference": "INS-0007", "reportId": null,
        "errors": [ { "field": "roof_age_years", "code": "INVALID_NUMBER", "message": "Not a number: \"twenty\"" } ] }
    ],
    "nextCursor": "…" }
  ```

- **Errors:** `404 NOT_FOUND`, `422 INVALID_FILTER`, `422 INVALID_CURSOR`.
- **Audit:** none.

---

## 9. Audit log

### `GET /api/audit`
- **Roles:** admin (FR-AUD-7).
- **Query:**

  | Parameter | Meaning |
  |---|---|
  | `from`, `to` | `YYYY-MM-DD`, inclusive. If left out: the last 30 days. At most 366 days apart, so every query is a bounded range scan on the audit index. |
  | `entityType` | `user` \| `template` \| `report` \| `import` |
  | `entityId` | UUID |
  | `action` | One of the actions in RULES.md §6 |
  | `actorId` | UUID |
  | `cursor`, `limit` | Keyset paging, newest first: `createdAt DESC`, then insertion order (`audit_log.seq`), so entries written in one transaction keep their order across pages |

- **Response:** `200 { "items": [AuditEntry], "nextCursor" }`.
- **Errors:** `403 FORBIDDEN`; `422 INVALID_FILTER`, for example a range longer than 366 days; `422 INVALID_CURSOR`.
- **Audit:** none. Audit entries can't be changed or deleted, and no endpoint writes to this log directly.

---

## 10. Summary

| Method | Path | Roles | Audit event |
|---|---|---|---|
| GET | `/api/health` | none needed | |
| POST | `/api/auth/login` | none needed | |
| POST | `/api/auth/logout` | any | |
| GET | `/api/auth/me` | any | |
| GET | `/api/users` | admin | |
| GET | `/api/users/directory` | any | |
| POST | `/api/users` | admin | `user.added` |
| PATCH | `/api/users/:id/role` | admin | `user.role_changed` |
| DELETE | `/api/users/:id` | admin | `user.removed` |
| GET | `/api/templates` | any | |
| GET | `/api/templates/:id` | any | |
| GET | `/api/templates/:id/versions/:version` | any | |
| POST | `/api/templates` *(not in the MVP; seed script)* | admin | `template.created` |
| POST | `/api/templates/:id/versions` *(not in the MVP; seed script)* | admin | `template.version_created` |
| POST | `/api/reports` | inspector | `report.created` |
| GET | `/api/reports/mine` | inspector | |
| GET | `/api/reports/:id` | admin, the owner, reviewer (not drafts) | |
| PUT | `/api/reports/:id/answers` | owner | `report.draft_edited` or `report.edited` |
| POST | `/api/reports/:id/submit` | owner | `report.submitted` |
| POST | `/api/reports/:id/assign` | reviewer (self), admin | `report.assigned` or `report.reassigned` |
| POST | `/api/reports/:id/decision` | assigned reviewer | `report.approved` or `report.rejected` |
| POST | `/api/reports/:id/send-back` | owner, admin | `report.sent_back` |
| GET | `/api/reports/:id/history` | anyone who can see the report | |
| GET | `/api/review-queue` | reviewer, admin | |
| POST | `/api/imports` | inspector | `import.created`; then the worker writes `report.created`, `report.submitted`, and `import.completed` or `import.failed` |
| GET | `/api/imports` | inspector (own), admin | |
| GET | `/api/imports/:id` | uploader, admin | |
| GET | `/api/imports/:id/rows` | uploader, admin | |
| GET | `/api/audit` | admin | |
