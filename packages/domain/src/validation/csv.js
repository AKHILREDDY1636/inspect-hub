import { LIMITS } from '../constants.js';
import { isIsoDate } from '../dates.js';
import { listFields } from '../templateDefinition.js';
import { fieldMessage } from './messages.js';
import { validateAnswers } from './validateAnswers.js';

// CSV import rules (docs/RULES.md §5): the header, and turning text cells into typed answers.

const NUMBER = /^-?\d+(\.\d+)?$/;
const YES = ['yes', 'true', '1'];
const NO = ['no', 'false', '0'];

/**
 * Checks the header row before any data row is read (EC-BLK-1). Names are trimmed and lower-cased.
 * → { ok: true, columns } or { ok: false, problems: [{ column, code }] }, where code is
 *   'duplicate_column', 'unknown_column' or 'missing_column' (`reference`, or a required field).
 */
export function checkCsvHeader(definition, headers) {
  const fields = listFields(definition);
  const columns = headers.map((header) => String(header).trim().toLowerCase());
  const problems = [];
  const seen = new Set();

  for (const column of columns) {
    if (seen.has(column)) {
      problems.push({ column, code: 'duplicate_column' });
      continue;
    }
    seen.add(column);
    if (column !== 'reference' && !fields.has(column)) {
      problems.push({ column, code: 'unknown_column' });
    }
  }
  if (!seen.has('reference')) problems.push({ column: 'reference', code: 'missing_column' });
  for (const [key, field] of fields) {
    if (field.required && !seen.has(key)) problems.push({ column: key, code: 'missing_column' });
  }
  return problems.length === 0 ? { ok: true, columns } : { ok: false, problems };
}

/**
 * Converts one text cell to the field's typed value. An empty cell means no value.
 * Also used for the review queue's field-value filter, whose value arrives as text.
 * → { ok: true, value } (value undefined when empty) or { ok: false, code, message }
 */
export function coerceValue(field, raw) {
  const text = raw === undefined || raw === null ? '' : String(raw).trim();
  if (text === '') return { ok: true, value: undefined };

  const bad = (code) => ({
    ok: false,
    code,
    message: `${fieldMessage(code, field)} Got "${text}".`,
  });

  switch (field.type) {
    case 'text':
      return { ok: true, value: text };
    case 'number':
      return NUMBER.test(text) ? { ok: true, value: Number(text) } : bad('INVALID_NUMBER');
    case 'date':
      return isIsoDate(text) ? { ok: true, value: text } : bad('INVALID_DATE');
    case 'select': {
      const wanted = text.toLowerCase();
      const option = field.rules.options.find((candidate) => candidate.toLowerCase() === wanted);
      return option === undefined ? bad('INVALID_OPTION') : { ok: true, value: option };
    }
    case 'yesno': {
      const word = text.toLowerCase();
      if (YES.includes(word)) return { ok: true, value: true };
      if (NO.includes(word)) return { ok: true, value: false };
      return bad('INVALID_TYPE');
    }
    default:
      throw new Error(`Unknown field type: ${field.type}`);
  }
}

/**
 * Turns one CSV row into a report's answers: converts each cell, then validates the result with
 * validateAnswers in submit mode, the same function the API uses (NFR-INT-6).
 * @param row { reference, [fieldKey]: cell text }, keyed by the checked header's column names
 * → { ok: true, reference, answers } ready to store, or
 *   { ok: false, reference, errors: [{ field, code, message }] }: the reference first, then fields
 *   in template order
 */
export function coerceRow(definition, row) {
  const reference = String(row.reference ?? '').trim();
  const errors = [];
  if (reference === '' || reference.length > LIMITS.REFERENCE_MAX_LENGTH) {
    errors.push({
      field: 'reference',
      code: 'INVALID_REFERENCE',
      message: `Every row needs a reference of 1 to ${LIMITS.REFERENCE_MAX_LENGTH} characters.`,
    });
  }

  const fields = listFields(definition);
  const answers = {};
  const conversionErrors = new Map();
  for (const [key, field] of fields) {
    if (!(key in row)) continue;
    const result = coerceValue(field, row[key]);
    if (!result.ok) {
      conversionErrors.set(key, { field: key, code: result.code, message: result.message });
    } else if (result.value !== undefined) {
      answers[key] = result.value;
    }
  }

  const validated = validateAnswers(definition, answers, 'submit');
  // A cell that failed to convert is missing from `answers`, so validation would also call it
  // REQUIRED; the conversion error is the one that explains the problem.
  const validationErrors = new Map(
    (validated.ok ? [] : validated.errors)
      .filter((error) => !conversionErrors.has(error.field))
      .map((error) => [error.field, error]),
  );
  for (const key of fields.keys()) {
    const error = conversionErrors.get(key) ?? validationErrors.get(key);
    if (error) errors.push(error);
  }

  return errors.length === 0
    ? { ok: true, reference, answers: validated.value }
    : { ok: false, reference, errors };
}
