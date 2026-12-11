import { LIMITS } from '@inspecthub/domain';

/**
 * The input for one template field, by type (docs/STRUCTURE.md §5.5). Its value is always the text
 * the user typed. A number is a text input, so text that isn't a number stays visible and
 * validation can say so.
 */
export function FieldInput({ field, value, onChange, onBlur, invalid, readOnly }) {
  const id = `field-${field.key}`;
  const rules = field.rules ?? {};
  const common = { id, name: field.key, onBlur, 'aria-invalid': invalid || undefined };

  if (readOnly) {
    return <output id={id}>{value === '' ? '—' : value}</output>;
  }
  switch (field.type) {
    case 'text':
      return (
        <textarea
          {...common}
          rows={2}
          maxLength={rules.maxLength ?? LIMITS.TEXT_DEFAULT_MAX_LENGTH}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'number':
      return (
        <input
          {...common}
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'date':
      return (
        <input
          {...common}
          type="date"
          min={rules.min}
          max={rules.max}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      );
    case 'select':
      return (
        <select {...common} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">—</option>
          {rules.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    default:
      return (
        <span {...common} role="radiogroup">
          {['yes', 'no'].map((choice) => (
            <label key={choice} className="inline">
              <input
                type="radio"
                name={field.key}
                value={choice}
                checked={value === choice}
                onChange={() => onChange(choice)}
              />{' '}
              {choice}
            </label>
          ))}{' '}
          {value !== '' && (
            <button type="button" onClick={() => onChange('')}>
              Clear
            </button>
          )}
        </span>
      );
  }
}
