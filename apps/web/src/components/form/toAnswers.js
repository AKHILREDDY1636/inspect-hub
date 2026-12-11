import { listFields } from '@inspecthub/domain';

// The form keeps exactly what the user typed, one string per field, so nothing they type is lost
// or reformatted while they edit. These turn that state into typed answers for validateAnswers and
// the API, and stored answers back into form state (docs/STRUCTURE.md §5.5).

// The number format the CSV import accepts (docs/RULES.md §5): no thousands separators, no
// exponents. Anything else stays text, so validation reports it as not a number.
const NUMBER = /^-?\d+(\.\d+)?$/;

/** Stored answers → form state: numbers as text, yes/no as 'yes' or 'no', missing as ''. */
export function fromAnswers(definition, answers = {}) {
  return Object.fromEntries(
    [...listFields(definition).keys()].map((key) => {
      const value = answers[key];
      if (value === undefined || value === null) return [key, ''];
      if (typeof value === 'boolean') return [key, value ? 'yes' : 'no'];
      return [key, String(value)];
    }),
  );
}

/**
 * Form state → answers, for validateAnswers and the API. Empty (after trimming) means no value, so
 * the key is left out. Text is trimmed; a number becomes a JSON number when it looks like one and
 * stays text otherwise; yes/no becomes true or false; dates and options stay as written.
 */
export function toAnswers(definition, values) {
  const answers = {};
  for (const [key, field] of listFields(definition)) {
    const text = (values[key] ?? '').trim();
    if (text === '') continue;
    if (field.type === 'number') answers[key] = NUMBER.test(text) ? Number(text) : text;
    else if (field.type === 'yesno') answers[key] = text === 'yes';
    else answers[key] = text;
  }
  return answers;
}
