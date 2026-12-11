import { z } from 'zod';
import { KEY_PATTERN, LIMITS, RESERVED_FIELD_KEYS } from './constants.js';
import { isIsoDate } from './dates.js';
import { ValidationError } from './errors.js';

// The structure of a template version's definition (docs/RULES.md §3). Objects are strict, so a
// typo such as "maxlength" is reported instead of silently ignored.

const key = z.string().regex(KEY_PATTERN, {
  error: 'Must start with a lower-case letter and use only a-z, 0-9 and _ (64 characters at most).',
});
const label = z.string().trim().min(1).max(LIMITS.MAX_LABEL_LENGTH);
const isoDate = z.string().refine(isIsoDate, { error: 'Must be a real date written YYYY-MM-DD.' });
const fieldBase = { key, label, required: z.boolean().default(false) };

const fieldSchema = z.discriminatedUnion(
  'type',
  [
    z.strictObject({
      ...fieldBase,
      type: z.literal('text'),
      rules: z
        .strictObject({
          maxLength: z
            .int()
            .min(1)
            .max(LIMITS.TEXT_MAX_LENGTH)
            .default(LIMITS.TEXT_DEFAULT_MAX_LENGTH),
        })
        .prefault({}),
    }),
    z.strictObject({
      ...fieldBase,
      type: z.literal('number'),
      rules: z
        .strictObject({ min: z.number().optional(), max: z.number().optional() })
        .prefault({}),
    }),
    z.strictObject({
      ...fieldBase,
      type: z.literal('date'),
      rules: z.strictObject({ min: isoDate.optional(), max: isoDate.optional() }).prefault({}),
    }),
    z.strictObject({
      ...fieldBase,
      type: z.literal('select'),
      rules: z.strictObject(
        { options: z.array(label).min(1).max(LIMITS.MAX_OPTIONS) },
        { error: 'A select field needs rules.options: a list of 1 to 100 choices.' },
      ),
    }),
    z.strictObject({
      ...fieldBase,
      type: z.literal('yesno'),
      rules: z.strictObject({}).optional(),
    }),
  ],
  { error: 'Must be one of the field types: text, number, date, select, yesno.' },
);

const definitionSchema = z.strictObject({
  sections: z
    .array(z.strictObject({ key, title: label, fields: z.array(fieldSchema).min(1) }))
    .min(1)
    .max(LIMITS.MAX_SECTIONS),
});

const pathOf = (path) => path.join('.');

function fromZodIssue(issue) {
  if (issue.code === 'unrecognized_keys') {
    return issue.keys.map((name) => ({
      path: pathOf([...issue.path, name]),
      code: 'UNKNOWN_PROPERTY',
      message: `"${name}" is not allowed here.`,
    }));
  }
  return [{ path: pathOf(issue.path), code: 'INVALID_VALUE', message: issue.message }];
}

// Rules that span several fields or sections. They run on the raw input, guarding every access,
// so they report alongside the structural errors instead of waiting for those to be fixed.
function crossFieldProblems(definition) {
  const problems = [];
  const sections = Array.isArray(definition?.sections) ? definition.sections : [];
  const sectionKeys = new Map();
  const fieldKeys = new Map();
  let fieldCount = 0;

  sections.forEach((section, s) => {
    if (typeof section?.key === 'string') {
      if (sectionKeys.has(section.key)) {
        problems.push({
          path: `sections.${s}.key`,
          code: 'DUPLICATE_KEY',
          message: `Section key "${section.key}" is already used by ${sectionKeys.get(section.key)}.`,
        });
      } else {
        sectionKeys.set(section.key, `sections.${s}`);
      }
    }
    const fields = Array.isArray(section?.fields) ? section.fields : [];
    fieldCount += fields.length;

    fields.forEach((field, f) => {
      const at = `sections.${s}.fields.${f}`;
      if (typeof field?.key === 'string') {
        if (RESERVED_FIELD_KEYS.includes(field.key)) {
          problems.push({
            path: `${at}.key`,
            code: 'RESERVED_KEY',
            message: `"${field.key}" is reserved for the CSV import's reference column.`,
          });
        } else if (fieldKeys.has(field.key)) {
          problems.push({
            path: `${at}.key`,
            code: 'DUPLICATE_KEY',
            message: `Field key "${field.key}" is already used by ${fieldKeys.get(field.key)}.`,
          });
        } else {
          fieldKeys.set(field.key, at);
        }
      }

      const { min, max, options } = field?.rules ?? {};
      const comparable =
        (field?.type === 'number' && typeof min === 'number' && typeof max === 'number') ||
        (field?.type === 'date' && isIsoDate(min) && isIsoDate(max));
      if (comparable && min > max) {
        problems.push({
          path: `${at}.rules`,
          code: 'MIN_GREATER_THAN_MAX',
          message: `min (${min}) is greater than max (${max}).`,
        });
      }

      if (field?.type === 'select' && Array.isArray(options)) {
        const seen = new Set();
        options.forEach((option, o) => {
          if (typeof option !== 'string') return;
          const normalized = option.trim().toLowerCase();
          if (seen.has(normalized)) {
            problems.push({
              path: `${at}.rules.options.${o}`,
              code: 'DUPLICATE_OPTION',
              message: `"${option}" repeats another option (ignoring case).`,
            });
          }
          seen.add(normalized);
        });
      }
    });
  });

  if (fieldCount > LIMITS.MAX_FIELDS) {
    problems.push({
      path: 'sections',
      code: 'TOO_MANY_FIELDS',
      message: `A template can have at most ${LIMITS.MAX_FIELDS} fields; this one has ${fieldCount}.`,
    });
  }
  return problems;
}

/**
 * Checks a template definition and reports every problem at once (EC-TPL-1).
 * → { ok: true, value } with defaults applied (required: false, text maxLength 2,000), or
 *   { ok: false, errors: [{ path, code, message }] } with paths such as "sections.0.fields.3.key".
 */
export function validateDefinition(definition) {
  const parsed = definitionSchema.safeParse(definition);
  const errors = [
    ...(parsed.success ? [] : parsed.error.issues.flatMap(fromZodIssue)),
    ...crossFieldProblems(definition),
  ];
  return errors.length === 0 ? { ok: true, value: parsed.data } : { ok: false, errors };
}

// Definition problems as the fields of a VALIDATION_FAILED error, under "definition.".
const definitionFields = (errors) =>
  errors.map(({ path, code, message }) => ({
    field: path ? `definition.${path}` : 'definition',
    code,
    message,
  }));

/**
 * A definition about to be stored as a new version. Throws VALIDATION_FAILED listing every
 * problem (EC-TPL-1); otherwise returns it with defaults applied.
 */
export function assertValidDefinition(definition) {
  const result = validateDefinition(definition);
  if (!result.ok) throw ValidationError.fields(definitionFields(result.errors));
  return result.value;
}

const templateMetaSchema = z.object({ key, name: label });

/**
 * A new template: its key, its name and version 1's definition (FR-TPL-1). Lists every problem
 * at once, the key and name first. → { key, name, definition }, with the definition's defaults.
 */
export function validateNewTemplate({ key: rawKey, name, definition }) {
  const meta = templateMetaSchema.safeParse({ key: rawKey, name });
  const result = validateDefinition(definition);
  const problems = [
    ...(meta.success
      ? []
      : meta.error.issues.map((issue) => ({
          field: pathOf(issue.path),
          code: 'INVALID_VALUE',
          message: issue.message,
        }))),
    ...(result.ok ? [] : definitionFields(result.errors)),
  ];
  if (problems.length > 0) throw ValidationError.fields(problems);
  return { key: meta.data.key, name: meta.data.name, definition: result.value };
}

/** The fields of a validated definition, in order: Map<key, field>. */
export function listFields(definition) {
  return new Map(
    definition.sections.flatMap((section) => section.fields.map((field) => [field.key, field])),
  );
}
