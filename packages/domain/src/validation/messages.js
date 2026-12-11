// One wording for every field-level error code, so the form, the API and the CSV import show the
// same message for the same problem.

const TYPE_NOUN = {
  text: 'text',
  number: 'a number',
  date: 'a date written YYYY-MM-DD',
  select: 'one of the listed options',
  yesno: 'yes or no',
};

export function fieldMessage(code, field = {}) {
  const { label = 'This field', type, rules = {} } = field;
  switch (code) {
    case 'REQUIRED':
      return `${label} is required.`;
    case 'INVALID_TYPE':
      return `Must be ${TYPE_NOUN[type] ?? 'a valid value'}.`;
    case 'TOO_LONG':
      return `Must be at most ${rules.maxLength} characters.`;
    case 'BELOW_MIN':
      return type === 'date'
        ? `Must be on or after ${rules.min}.`
        : `Must be at least ${rules.min}.`;
    case 'ABOVE_MAX':
      return type === 'date'
        ? `Must be on or before ${rules.max}.`
        : `Must be at most ${rules.max}.`;
    case 'INVALID_DATE':
      return 'Must be a real date written YYYY-MM-DD.';
    case 'INVALID_OPTION':
      return `Must be one of: ${(rules.options ?? []).join(', ')}.`;
    case 'INVALID_NUMBER':
      return 'Must be a number such as 12 or 3.5, without thousands separators.';
    default:
      return 'This value is not valid.';
  }
}
