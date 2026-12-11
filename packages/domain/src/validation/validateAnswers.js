import { z } from 'zod';
import { LIMITS } from '../constants.js';
import { isIsoDate } from '../dates.js';
import { listFields } from '../templateDefinition.js';
import { fieldMessage } from './messages.js';

// Validates a report's answers against its template version (docs/RULES.md §4). The same function
// runs in the browser, the API and the CSV import, so they can never disagree (NFR-INT-6).

const MODES = ['draft', 'submit'];

const fail = (ctx, code) => ctx.addIssue({ code: 'custom', params: { code } });

// The Zod schema for one field's value. It also normalises: text is trimmed, and a select value
// matching an option ignoring case is stored exactly as the option is written in the template.
function valueSchema(field) {
  const rules = field.rules ?? {};
  switch (field.type) {
    case 'text':
      return z
        .string()
        .trim()
        .max(rules.maxLength ?? LIMITS.TEXT_DEFAULT_MAX_LENGTH);
    case 'number': {
      let schema = z.number();
      if (rules.min !== undefined) schema = schema.min(rules.min);
      if (rules.max !== undefined) schema = schema.max(rules.max);
      return schema;
    }
    case 'date':
      return z.string().superRefine((value, ctx) => {
        if (!isIsoDate(value)) fail(ctx, 'INVALID_DATE');
        else if (rules.min !== undefined && value < rules.min) fail(ctx, 'BELOW_MIN');
        else if (rules.max !== undefined && value > rules.max) fail(ctx, 'ABOVE_MAX');
      });
    case 'select':
      return z.string().transform((value, ctx) => {
        const wanted = value.trim().toLowerCase();
        const option = rules.options.find((candidate) => candidate.toLowerCase() === wanted);
        if (option === undefined) {
          fail(ctx, 'INVALID_OPTION');
          return z.NEVER;
        }
        return option;
      });
    case 'yesno':
      return z.boolean();
    default:
      throw new Error(`Unknown field type: ${field.type}`);
  }
}

function codeFor(issue, field) {
  if (issue.code === 'custom') return issue.params.code;
  if (issue.code === 'too_big') return field.type === 'text' ? 'TOO_LONG' : 'ABOVE_MAX';
  if (issue.code === 'too_small') return 'BELOW_MIN';
  return 'INVALID_TYPE';
}

// "No value": a missing key, null, or text that is empty after trimming.
const hasValue = (field, value) =>
  value !== undefined && value !== null && !(field.type === 'text' && value.trim?.() === '');

const isPlainObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * @param definition a validated template definition (validateDefinition(...).value)
 * @param answers    { [fieldKey]: value }, typed JSON: string, number, "YYYY-MM-DD", boolean
 * @param mode       'draft': types and rules for fields with values, nothing required;
 *                   'submit': the same, plus every required field must have a value
 * @returns { ok: true, value } with only fields that have values, normalised; or
 *          { ok: false, errors: [{ field, code, message }] }, at most one error per field,
 *          in template order, then unknown keys
 */
export function validateAnswers(definition, answers, mode) {
  if (!MODES.includes(mode)) throw new Error(`Unknown validation mode: ${mode}`);
  if (!isPlainObject(answers)) {
    return {
      ok: false,
      errors: [
        { field: null, code: 'INVALID_TYPE', message: 'Answers must be an object keyed by field.' },
      ],
    };
  }

  const fields = listFields(definition);
  const unknown = Object.keys(answers).filter((key) => !fields.has(key));
  const present = Object.fromEntries(
    Object.entries(answers).filter(
      ([key, value]) => fields.has(key) && hasValue(fields.get(key), value),
    ),
  );

  const schema = z.object(
    Object.fromEntries([...fields].map(([key, field]) => [key, valueSchema(field).optional()])),
  );
  const parsed = schema.safeParse(present);

  const errorsByField = new Map();
  for (const issue of parsed.success ? [] : parsed.error.issues) {
    const key = issue.path[0];
    if (errorsByField.has(key)) continue;
    const field = fields.get(key);
    const code = codeFor(issue, field);
    errorsByField.set(key, { field: key, code, message: fieldMessage(code, field) });
  }
  if (mode === 'submit') {
    for (const [key, field] of fields) {
      if (field.required && !(key in present) && !errorsByField.has(key)) {
        errorsByField.set(key, {
          field: key,
          code: 'REQUIRED',
          message: fieldMessage('REQUIRED', field),
        });
      }
    }
  }

  const errors = [
    ...[...fields.keys()]
      .filter((key) => errorsByField.has(key))
      .map((key) => errorsByField.get(key)),
    ...unknown.map((key) => ({
      field: key,
      code: 'UNKNOWN_FIELD',
      message: `"${key}" is not a field of this template.`,
    })),
  ];
  return errors.length === 0 ? { ok: true, value: parsed.data } : { ok: false, errors };
}
