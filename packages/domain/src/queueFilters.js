import { isIsoDate, startOfNextDay } from './dates.js';
import { ERROR_CODES, ValidationError } from './errors.js';
import { listFields } from './templateDefinition.js';
import { coerceValue } from './validation/csv.js';

// The review queue (docs/API.md §7): what each role sees, in which order, and which filters make
// sense. Shapes (UUIDs, enums, YYYY-MM-DD) are checked by the API first; these are the rules.

// Reviewers never see drafts and page newest submitted first; admins see every report, drafts
// included, newest created first. `kind` marks a cursor with the view it was issued for.
export const QUEUE_VIEWS = Object.freeze({
  reviewer: Object.freeze({ kind: 's', sortKey: 'submittedAt', includesDrafts: false }),
  admin: Object.freeze({ kind: 'c', sortKey: 'createdAt', includesDrafts: true }),
});

/** The queue view for an actor allowed to see the queue (permissions' 'queue.view'). */
export function queueView(actor) {
  return actor.role === 'admin' ? QUEUE_VIEWS.admin : QUEUE_VIEWS.reviewer;
}

const invalidFilter = (fields) =>
  new ValidationError(ERROR_CODES.INVALID_FILTER, 'Some filters are not valid.', { fields });

const invalidCursor = () =>
  new ValidationError(
    ERROR_CODES.INVALID_CURSOR,
    'This page link is not valid. Start again from the first page.',
  );

/**
 * Turns the queue's filters into a plan for the query, or throws INVALID_FILTER listing every
 * problem (EC-REV-10).
 * @param actor   { id, role }
 * @param filters { status?, templateId?, inspectorId?, assigneeId? (UUID or 'me'),
 *                  submittedFrom?, submittedTo? (YYYY-MM-DD, inclusive), field?, value? }
 *                  `field` and `value` go together, with a templateId; their meaning depends on
 *                  the template's versions, so the service checks them with planFieldFilter.
 * @param after   the decoded cursor { kind, sortKey, id }, or null for the first page
 * @returns { view, status, templateId, inspectorId, assigneeId, submittedFrom, submittedBefore,
 *            after }: the date range is half-open, [from 00:00 UTC, the day after `to`)
 */
export function planQueue(actor, filters, after) {
  const view = queueView(actor);
  const problems = [];

  if (filters.status === 'draft' && !view.includesDrafts) {
    problems.push({
      field: 'status',
      code: 'INVALID_OPTION',
      message: 'Drafts are not in the review queue.',
    });
  }
  for (const name of ['submittedFrom', 'submittedTo']) {
    if (filters[name] !== undefined && !isIsoDate(filters[name])) {
      problems.push({
        field: name,
        code: 'INVALID_DATE',
        message: 'Must be a real date written YYYY-MM-DD.',
      });
    }
  }
  const { submittedFrom, submittedTo } = filters;
  if (isIsoDate(submittedFrom) && isIsoDate(submittedTo) && submittedFrom > submittedTo) {
    problems.push({
      field: 'submittedTo',
      code: 'BELOW_MIN',
      message: 'Must be on or after submittedFrom.',
    });
  }
  if (filters.field !== undefined || filters.value !== undefined) {
    for (const name of ['templateId', 'field', 'value']) {
      if (filters[name] === undefined) {
        problems.push({
          field: name,
          code: 'REQUIRED',
          message: 'A field-value filter needs templateId, field and value.',
        });
      }
    }
  }
  if (problems.length > 0) throw invalidFilter(problems);
  if (after && after.kind !== view.kind) throw invalidCursor();

  return {
    view,
    status: filters.status,
    templateId: filters.templateId,
    inspectorId: filters.inspectorId,
    assigneeId: filters.assigneeId === 'me' ? actor.id : filters.assigneeId,
    submittedFrom: submittedFrom === undefined ? undefined : `${submittedFrom}T00:00:00.000Z`,
    submittedBefore: submittedTo === undefined ? undefined : startOfNextDay(submittedTo),
    field: filters.field,
    value: filters.value,
    after,
  };
}

/**
 * The field-value filter (A-11, docs/DATA_MODEL.md §7), across every version of one template.
 * The text value is converted with the CSV cell rules (coerceValue), once per version that has the
 * field: "25" becomes 25 for a number, "yes" true for yes/no, "Poor" the option "poor". A version
 * without the field, or where the value doesn't convert, simply matches nothing (EC-TPL-5).
 * @param versions [{ id, definition }]: every version of the template
 * @returns [{ versionIds, json }]: one group per distinct converted value, each matched as
 *          `template_version_id IN versionIds AND answers @> json`
 * Throws INVALID_FILTER if no version has the field, or the value converts in none (EC-REV-10).
 */
export function planFieldFilter(field, value, versions) {
  const withField = versions.flatMap(({ id, definition }) => {
    const definitionField = listFields(definition).get(field);
    return definitionField ? [{ id, definitionField }] : [];
  });
  if (withField.length === 0) {
    throw invalidFilter([
      {
        field: 'field',
        code: 'UNKNOWN_FIELD',
        message: `"${field}" is not a field of this template.`,
      },
    ]);
  }

  const groups = new Map();
  let lastProblem;
  for (const { id, definitionField } of withField) {
    const converted = coerceValue(definitionField, value);
    if (!converted.ok || converted.value === undefined) {
      lastProblem = converted.ok
        ? { code: 'REQUIRED', message: 'A value is required.' }
        : { code: converted.code, message: converted.message };
      continue;
    }
    const json = JSON.stringify({ [field]: converted.value });
    groups.set(json, [...(groups.get(json) ?? []), id]);
  }
  if (groups.size === 0) throw invalidFilter([{ field: 'value', ...lastProblem }]);
  return [...groups].map(([json, versionIds]) => ({ versionIds, json }));
}
