# InspectHub — Business rules

The rules the code enforces, in one place. They're implemented in `packages/domain`, which is pure JavaScript shared by the browser, the API and the worker. Tests check the code against this document. IDs such as `A-2` or `EC-REP-4` refer to [REQUIREMENTS.md](REQUIREMENTS.md). Tables and SQL are in [DATA_MODEL.md](DATA_MODEL.md).

---

## 1. Roles and permissions

Each user has exactly one role, in exactly one tenant (A-9). Everything below happens within the user's own tenant.

**404 or 403:**
- If the user isn't allowed to **see** a record, the answer is `404 NOT_FOUND`, exactly as if it didn't exist (EC-TEN-1, EC-TEN-6, EC-TEN-7).
- If they can see it but aren't allowed to **do** the action, the answer is `403 FORBIDDEN`.

| Action | Admin | Inspector | Reviewer | Conditions |
|---|---|---|---|---|
| Sign in, see own profile | ✓ | ✓ | ✓ | The account is active |
| List users | ✓ | | | |
| Add a user, with a role | ✓ | | | The email is unused in the tenant, including by removed users (EC-USR-4) |
| Change a user's role | ✓ | | | Not their own role (A-24, EC-USR-3) |
| Remove a user (deactivate) | ✓ | | | Not themselves (A-24) |
| Read templates and versions | ✓ | ✓ | ✓ | |
| Create a template, publish a new version | ✓ | | | Through the seed script in the MVP; the service still checks the role |
| Create a draft report | | ✓ | | Uses the template's latest version |
| See a report | all | own only | not drafts | A-10 |
| Edit answers | | own | | `draft`: no reason. `submitted`: reason required. Locked in every other status (A-1). |
| Submit | | own | | Status `draft`; the full validation passes |
| Send back to draft | ✓ | own | | Status `rejected` (A-2) |
| See the review queue | ✓ | | ✓ | Reviewers: non-draft reports only. Admins: every report, drafts included (API.md §7). |
| See own reports list | | ✓ | | Includes drafts |
| Assign to self | | | ✓ | Status `submitted`, nobody assigned |
| Assign to a reviewer | ✓ | | | Status `submitted`; the target is an active reviewer in the tenant (EC-REV-4) |
| Reassign | ✓ | | | Status `in_review`; the target is an active reviewer (A-8) |
| Approve or reject | | | assigned | Status `in_review`, assigned to this reviewer; reason required |
| Upload a CSV | | ✓ | | Into a template of the tenant |
| See an import and its results | all | own only | | |
| See a report's history | ✓ | own reports | non-draft reports | Anyone who can see the report (A-26) |
| See the tenant-wide audit log | ✓ | | | |

These rules live in one table in `packages/domain/permissions.js`: `can(user, action, report?) → { allowed, visible }`. Services call it for every use case. The UI calls the same function only to hide buttons it knows would fail.

---

## 2. Report status machine

```mermaid
stateDiagram-v2
  [*] --> draft: create (inspector)
  [*] --> submitted: CSV import (inspector)
  draft --> draft: edit (owner)
  draft --> submitted: submit (owner)
  submitted --> submitted: edit with reason (owner)
  submitted --> in_review: self-assign (reviewer) or assign (admin)
  in_review --> in_review: reassign (admin)
  in_review --> approved: approve with reason (assigned reviewer)
  in_review --> rejected: reject with reason (assigned reviewer)
  rejected --> draft: send back (owner or admin)
  approved --> [*]
```

| # | From → To | Action | Who | Reason | Validation | Other effects | Audit action |
|---|---|---|---|---|---|---|---|
| T1 | (new) → `draft` | create | Inspector | no | draft mode | Pins the template's latest version | `report.created` |
| T2 | (new) → `submitted` | CSV import | Inspector (uploader) | no | submit mode | Pins the version chosen at upload; sets `submitted_at` | `report.created` and `report.submitted` |
| T3 | `draft` → `draft` | edit answers | Owner | no | draft mode | | `report.draft_edited` |
| T4 | `draft` → `submitted` | submit | Owner | no | submit mode | Sets `submitted_at` | `report.submitted` |
| T5 | `submitted` → `submitted` | edit answers | Owner | **required** | submit mode | | `report.edited` |
| T6 | `submitted` → `in_review` | self-assign | Reviewer | no | | Assignee = the reviewer | `report.assigned` |
| T7 | `submitted` → `in_review` | assign | Admin | no | | Assignee = the chosen reviewer | `report.assigned` |
| T8 | `in_review` → `in_review` | reassign | Admin | no | | Assignee changes. Reassigning to the current assignee changes nothing and writes no audit entry. | `report.reassigned` |
| T9 | `in_review` → `approved` | approve | Assigned reviewer | **required** | | Sets `decided_at` | `report.approved` |
| T10 | `in_review` → `rejected` | reject | Assigned reviewer | **required** | | Sets `decided_at` | `report.rejected` |
| T11 | `rejected` → `draft` | send back | Owner or admin | optional | | Clears the assignee and `decided_at` (A-3) | `report.sent_back` |

**Every other combination is refused** with `409 INVALID_TRANSITION`, and `details.currentStatus` says why: approving a draft, submitting an approved report, editing in `in_review`, and so on (EC-REP-10). `approved` is final (A-4).

**Rules that apply to every transition:**
- **The version goes up.** Every write sets `version = version + 1`, including status changes and edits. A save based on an older version gets `409 VERSION_CONFLICT` (EC-REP-1, EC-REP-2).
- **A reason** is trimmed. Empty or whitespace-only counts as missing (`422 REASON_REQUIRED`, EC-REP-3, EC-REV-7). The maximum length is 1,000 characters.
- **One transaction:** the change and its audit entry are written together, or not at all (EC-AUD-1).
- **The status machine is defined once,** in `packages/domain/statusMachine.js`, as the table above. The conditional `UPDATE`s in DATA_MODEL.md §8 enforce the same rules in the database.

**The order of checks** is fixed, so the same situation always gets the same error:

1. Signed in and active? → `401`
2. Can the user see the report? → `404`
3. Can the user do this action? → `403`
4. Is the transition allowed from the current status? → `409 INVALID_TRANSITION` or `REPORT_LOCKED`
5. Does the version match, for endpoints that take one (saving answers, submitting)? → `409 VERSION_CONFLICT`
6. Is a required reason present? → `422 REASON_REQUIRED`
7. Do the answers pass validation? → `422 VALIDATION_FAILED`
8. Did anything change? If not → `200 { "changed": false }`, with nothing written (EC-REP-4)

---

## 3. Template definition format

A template has a `key` and a `name`, which don't change, and a series of versions. Each version stores a complete `definition` (A-25).

```json
{
  "sections": [
    {
      "key": "roof",
      "title": "Roof",
      "fields": [
        {
          "key": "roof_condition",
          "label": "Roof condition",
          "type": "select",
          "required": true,
          "rules": { "options": ["good", "fair", "poor"] }
        },
        {
          "key": "roof_age_years",
          "label": "Roof age (years)",
          "type": "number",
          "required": false,
          "rules": { "min": 0, "max": 200 }
        },
        {
          "key": "last_inspected_on",
          "label": "Last inspected on",
          "type": "date",
          "required": false,
          "rules": { "max": "2100-12-31" }
        },
        { "key": "gutters_clear", "label": "Gutters clear?", "type": "yesno", "required": true },
        {
          "key": "roof_notes",
          "label": "Notes",
          "type": "text",
          "required": false,
          "rules": { "maxLength": 2000 }
        }
      ]
    }
  ]
}
```

### Rules for a valid definition

A fixed Zod schema checks the definition before a version is stored. Every problem is reported at once (`422 VALIDATION_FAILED`, EC-TPL-1).

| Element | Rule |
|---|---|
| `sections` | 1 to 20 sections |
| `section.key` | Matches `^[a-z][a-z0-9_]{0,63}$`; unique within the definition |
| `section.title` | 1 to 200 characters |
| `section.fields` | At least 1 field. The whole definition has 1 to 150 fields (the brief's maximum, which the sizing assumes). |
| `field.key` | Matches `^[a-z][a-z0-9_]{0,63}$`; **unique across the whole definition**, not just its section; not `reference`, which is reserved for the CSV column |
| `field.label` | 1 to 200 characters |
| `field.type` | One of `text`, `number`, `date`, `select`, `yesno` |
| `field.required` | Boolean; `false` if left out |
| `field.rules` | Only the rules allowed for the field's type (below). Any other key is an error, so a typo such as `"maxlength"` is caught instead of silently ignored. |
| Anything else | No properties beyond those listed: objects are checked strictly |

| Type | Allowed rules | Rules on the rules |
|---|---|---|
| `text` | `maxLength` | An integer from 1 to 5,000; **2,000 if left out**. With at most 150 fields, the largest possible report stays within the API's 2 MiB body limit. |
| `number` | `min`, `max` | Finite numbers; `min ≤ max` if both are given |
| `date` | `min`, `max` | Real calendar dates written `YYYY-MM-DD`; `min ≤ max` if both are given |
| `select` | `options` (**required**) | 1 to 100 options; each a string of 1 to 200 characters after trimming; unique, ignoring case |
| `yesno` | none | |

Field keys may change type between versions, or be added or removed (A-25). Reports always validate against their own version (EC-TPL-4).

---

## 4. Validating answers: one function, two modes

```js
// packages/domain/validation.js
validateAnswers(definition, answers, mode)   // mode: 'draft' | 'submit'
  → { ok: true,  value: normalizedAnswers }
  | { ok: false, errors: [{ field, code, message }] }
```

It's called from four places:

| Caller | Mode |
|---|---|
| The form in the browser, as the user types and on save | `draft`, then `submit` before enabling Submit |
| The API, saving a draft (T3) | `draft` |
| The API, submitting (T4), and editing a submitted report (T5) | `submit` |
| The worker, importing a CSV row (T2), after converting the values (§5) | `submit` |

The browser's result only gives quick feedback. The API and the worker always validate again.

### What the API accepts

A save sends the **whole** `answers` object. It replaces the stored answers; it isn't merged. The values are typed JSON:

| Type | Accepted value | Example |
|---|---|---|
| `text` | string | `"Moss on north side"` |
| `number` | finite JSON number (not a string) | `12.5` |
| `date` | string `YYYY-MM-DD` | `"2026-12-11"` |
| `select` | string | `"poor"` |
| `yesno` | boolean | `true` |

`null`, a missing key, and (for `text`) a string that's empty after trimming all mean **no value**.

### Steps

1. **Shape.** `answers` must be a JSON object. A key that isn't a field in this version → `UNKNOWN_FIELD`. Unknown fields are never silently dropped (EC-REP-12).
2. **Normalise.** Trim text. Turn empty values into "no value". Match select options ignoring case, and store the option exactly as written in the template.
3. **Type and rules, for every field that has a value, in both modes:**

   | Code | When |
   |---|---|
   | `INVALID_TYPE` | Wrong JSON type, e.g. the string `"12"` for a number field |
   | `TOO_LONG` | Text longer than `maxLength` characters |
   | `BELOW_MIN` / `ABOVE_MAX` | A number or date outside `min` or `max` |
   | `INVALID_DATE` | Not `YYYY-MM-DD`, or not a real date (`2026-02-30`) |
   | `INVALID_OPTION` | Not one of the select's options |
   | `UNKNOWN_FIELD` | The key isn't a field in this version |

4. **Required fields, in `submit` mode only:** a required field with no value → `REQUIRED`.
5. **Result.**
   - Every error is collected, at most one per field, and the field-level codes above take priority over `REQUIRED`. The form shows them all at once (EC-REP-8).
   - On success, `value` holds only the fields that have values, with normalised types. This is the exact JSON stored in `reports.answers`, and it's what the field filter's `@>` relies on (DATA_MODEL.md §7).

**What the two modes mean in practice:**
- **Draft** mode lets a report be incomplete, but never wrong. A half-filled draft saves; a draft with `"abc"` in a number field doesn't (EC-REP-7).
- **Submit** mode means a submitted report is always complete and valid, including after edits with a reason (EC-REP-5).

Internally, `validateAnswers` builds a Zod schema from the definition: `z.object({...}).strict()`, with the required check added in `submit` mode. Schemas aren't cached: building one for 150 fields takes about a millisecond.

---

## 5. CSV import format

### The file

| Rule | Value |
|---|---|
| Encoding | UTF-8; a byte-order mark (BOM) is allowed and removed (EC-BLK-2) |
| Separator and quoting | Comma; quoting per RFC 4180 (fields containing commas, quotes or line breaks are quoted) |
| Line endings | LF or CRLF |
| Header row | Required, as the first line |
| Size | At most 20 MiB (`413 PAYLOAD_TOO_LARGE`) and at most 10,000 data rows (`422 TOO_MANY_ROWS`) (EC-BLK-3) |
| Template | Chosen in the upload form. The latest version at upload time is pinned for the whole import (EC-BLK-14). |
| Owner | Reports belong to the uploader, and are created as `submitted` (A-15, A-19) |
| Blank lines | Skipped |

### The header

Header names are trimmed and lower-cased, then matched to field keys.

| Column | Rule |
|---|---|
| `reference` | **Required.** The inspector's own ID for the inspection; unique per template (A-17) |
| A column for each **required** field | Required |
| A column for each **optional** field | Optional; leaving one out means "no value" for every row |
| Any other column | **Not allowed** |

If any header rule fails, the **whole file** is rejected before any row is processed. The response is `422 INVALID_CSV_HEADER`, listing every problem: `missing_column`, `unknown_column`, `duplicate_column` (EC-BLK-1).

```csv
reference,roof_condition,roof_age_years,last_inspected_on,gutters_clear,roof_notes
INS-0001,poor,25,2026-11-02,no,"Moss on north side, two cracked tiles"
INS-0002,Good,8,,yes,
```

### Converting cell values

Each cell is trimmed. An empty cell means "no value". Then:

| Type | Accepted | Becomes | Otherwise |
|---|---|---|---|
| `text` | Any string | The trimmed string | n/a |
| `number` | `-12`, `3`, `3.50` (pattern `^-?\d+(\.\d+)?$`). No thousands separators, decimal commas or exponents. | A JSON number | `INVALID_NUMBER` |
| `date` | `YYYY-MM-DD` only. Excel serial numbers and `DD/MM/YYYY` are refused rather than guessed. | The same string | `INVALID_DATE` |
| `select` | An option, ignoring case | The option as written in the template | `INVALID_OPTION` |
| `yesno` | `yes`/`no`, `true`/`false`, `1`/`0`, ignoring case (A-18) | `true` or `false` | `INVALID_TYPE` |

This is `coerceRow(definition, row)` in `packages/domain`. Its output goes into `validateAnswers(…, 'submit')`, the **same** function the API uses. That's why a CSV row and a form submission with the same content store identical JSON (NFR-INT-6).

The `reference` itself is trimmed and must be 1 to 100 characters (`INVALID_REFERENCE`).

### What happens to each row

Row numbers count data rows: row 1 is the first row after the header. Each row ends with exactly one outcome:

| Outcome | When | Effect |
|---|---|---|
| `created` | Converted and valid, and the reference is new | A `submitted` report, plus two audit entries |
| `failed` | Conversion or validation errors, a parse error (EC-BLK-6), or `DUPLICATE_REFERENCE` (the reference appeared earlier **in the same file**; EC-BLK-7) | Nothing created; the errors are stored as `[{ field, code, message }]` |
| `skipped` | The reference was already imported in an **earlier** upload (EC-BLK-8, EC-BLK-9, EC-BLK-10) | Nothing created or updated |

The import finishes as `completed` even when every row failed (EC-BLK-4, EC-BLK-5). It's `failed` only when the job itself can't finish after its retries (EC-BLK-13). The summary shows the created, failed and skipped counts, and every failed row with its errors.

---

## 6. Audit events

Every entry records **who** (`actor_id`), **when** (`created_at`), **what** (`entity_type`, `entity_id`, `action`), the **changes** as `{ "<name>": { "old": …, "new": … } }`, the **reason** where there is one, and the `request_id` for tracing. Entries written by an import also carry `import_id`; their actor is the uploader.

| Action | Entity | Written when | `changes` | Reason |
|---|---|---|---|---|
| `user.added` | user | An admin adds a user | `email`, `display_name`, `role` (old `null`) | |
| `user.role_changed` | user | An admin changes a role | `role` | |
| `user.removed` | user | An admin removes (deactivates) a user | `active` (`true` → `false`) | |
| `template.created` | template | A template and its version 1 are created | `key`, `name`, `version` (old `null`, new 1) | |
| `template.version_created` | template | A new version is published | `version` (old n, new n+1) | |
| `report.created` | report | T1 or T2 | T1: `status` (old `null`, new `draft`). T2: none; the next entry records the status. | |
| `report.draft_edited` | report | T3 | Each changed field, old and new | |
| `report.edited` | report | T5 | Each changed field, old and new | **required** (also enforced by a database `CHECK`) |
| `report.submitted` | report | T2 or T4 | `status` | |
| `report.assigned` | report | T6 or T7 | `status`, `assignee_id` (old `null`) | |
| `report.reassigned` | report | T8 | `assignee_id` (old and new reviewer) | |
| `report.approved` | report | T9 | `status` | **required** (also enforced by a database `CHECK`) |
| `report.rejected` | report | T10 | `status` | **required** (also enforced by a database `CHECK`) |
| `report.sent_back` | report | T11 | `status`, `assignee_id` (old reviewer, new `null`) | optional |
| `import.created` | import | An upload is accepted | `file_name`, `total_rows`, `template_version` | |
| `import.completed` | import | The worker finishes | `created`, `failed`, `skipped` | |
| `import.failed` | import | The job gives up after its retries | `error` | |

**What is never audited:**
- Requests that fail. A request that fails writes nothing.
- Saves that change nothing (EC-REP-4).
- Reads and sign-ins (A-26).

---

## 7. Errors

### Response shape

Every error response from the API has the same shape:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "2 fields need attention.",
    "details": {
      "fields": [
        { "field": "roof_condition", "code": "REQUIRED", "message": "Roof condition is required." },
        { "field": "roof_age_years", "code": "ABOVE_MAX", "message": "Must be at most 200." }
      ]
    },
    "requestId": "c1f6e8a2-5b0e-4d0f-9a51-2b7f3e1d9c44"
  }
}
```

- `code` is stable, and the UI switches on it.
- `message` is for people, and safe to show.
- `details` is present only for the codes listed below.
- `requestId` appears in the API log too (`pino-http`).
- A `500` never includes a stack trace or SQL.

### Codes

| HTTP | `code` | When | `details` |
|---|---|---|---|
| 400 | `MALFORMED_REQUEST` | The body isn't valid JSON, or a required parameter is missing | |
| 401 | `UNAUTHENTICATED` | No session, an expired or tampered session, or a removed user (EC-USR-1, EC-USR-6) | |
| 401 | `INVALID_CREDENTIALS` | Sign-in failed, for any reason (EC-USR-5) | |
| 403 | `FORBIDDEN` | The user can see the record but can't do this action (EC-TEN-8, EC-REV-6) | |
| 403 | `CSRF_CHECK_FAILED` | A change request without the required header | |
| 404 | `NOT_FOUND` | It doesn't exist, belongs to another tenant, or isn't visible to this user (EC-TEN-1) | |
| 409 | `VERSION_CONFLICT` | The report changed since the client loaded it (EC-REP-1) | `currentVersion` |
| 409 | `INVALID_TRANSITION` | The action isn't allowed from the current status (EC-REP-9, EC-REP-10, EC-REV-3) | `currentStatus` |
| 409 | `REPORT_LOCKED` | Editing answers in `in_review`, `approved` or `rejected` (EC-REP-6) | `currentStatus` |
| 409 | `ALREADY_ASSIGNED` | Another reviewer took the report first (EC-REV-1, EC-REV-2) | `assigneeId` |
| 409 | `CANNOT_CHANGE_OWN_ACCOUNT` | An admin trying to change their own role or remove themselves, so a tenant can't lock itself out of administration (A-24, EC-USR-3) | |
| 409 | `EMAIL_TAKEN` | The email already exists in this tenant (EC-USR-4) | |
| 409 | `TEMPLATE_VERSION_CONFLICT` | Another admin published a version first (EC-TPL-2) | `latestVersion` |
| 409 | `TEMPLATE_KEY_TAKEN` | A template with this key already exists in the tenant | |
| 409 | `USER_INACTIVE` | Changing the role of, or removing, a user who is already removed | |
| 413 | `PAYLOAD_TOO_LARGE` | The request body or upload is over its limit (EC-REP-13, EC-BLK-3) | `limitBytes` |
| 422 | `VALIDATION_FAILED` | Answers, a template definition, or other input breaks the rules | `fields: [{ field, code, message }]` |
| 422 | `REASON_REQUIRED` | No reason for an edit after submission, an approval or a rejection (EC-REP-3, EC-REV-7) | |
| 422 | `INVALID_REFERENCE` | An ID in the body doesn't exist in this tenant, or a reviewer to assign isn't an active reviewer (EC-TEN-2, EC-REV-4) | `field` |
| 422 | `INVALID_FILE` | Empty, header only, not CSV, or unreadable (EC-BLK-2) | |
| 422 | `INVALID_CSV_HEADER` | Missing, unknown or duplicate columns (EC-BLK-1) | `problems: [{ column, code }]` |
| 422 | `TOO_MANY_ROWS` | More than 10,000 data rows (EC-BLK-3) | `limit`, `found` |
| 422 | `INVALID_FILTER` | An unknown field key, a value of the wrong type, or `from` after `to` (EC-REV-10) | `fields` |
| 422 | `INVALID_CURSOR` | The pagination cursor can't be decoded or validated (EC-REV-10) | |
| 500 | `INTERNAL_ERROR` | Anything unexpected; logged with the stack trace | |

Field-level codes, used inside `details.fields[].code`:

`REQUIRED`, `INVALID_TYPE`, `TOO_LONG`, `BELOW_MIN`, `ABOVE_MAX`, `INVALID_DATE`, `INVALID_OPTION`, `UNKNOWN_FIELD`, and for CSV rows also `INVALID_NUMBER`, `INVALID_REFERENCE`, `DUPLICATE_REFERENCE` and `PARSE_ERROR`.

### Responses that aren't errors

| Situation | Response |
|---|---|
| A save that changes nothing (EC-REP-4) | `200 { "changed": false, "report": { … } }` |
| An upload accepted for background processing | `202 { "importId": "…" }` |
| A list | `200 { "items": [ … ], "nextCursor": "…" \| null }` |

### Where errors come from

| Layer | How it raises errors |
|---|---|
| `packages/domain` | Returns validation results; throws `ValidationError`, `ConflictError`, `ForbiddenError` and `NotFoundError`, each with a `code` from the table above |
| Data access | Translates Postgres errors:<br/>- `23505` (unique violation) → `409 EMAIL_TAKEN` or `TEMPLATE_VERSION_CONFLICT` for the matching constraint; during an import, the row's `DUPLICATE_REFERENCE`<br/>- `23503` (foreign key violation) → `422 INVALID_REFERENCE`<br/>- `23514` (check violation) → `422 VALIDATION_FAILED`, also logged as a warning, because `domain` should have caught it first<br/>- `42501` (permission denied or RLS) → `500`, logged as an error, because it means a bug |
| Express | One error-handling middleware turns typed errors into the shape above. Anything else becomes `500 INTERNAL_ERROR`. |
| UI | Switches on `error.code`:<br/>- `VERSION_CONFLICT` → a dialog offering to reload, keeping the user's unsaved values visible (EC-UI-2)<br/>- `VALIDATION_FAILED` → messages next to each field (EC-UI-3)<br/>- `UNAUTHENTICATED` → the sign-in page<br/>- `FORBIDDEN` → reload the current user, then show a message (EC-USR-2)<br/>- anything else → the message, with a retry option (EC-UI-1) |
