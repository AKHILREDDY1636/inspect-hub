import { FieldInput } from './FieldInput.jsx';

/**
 * A report's form, built from its template version: a fieldset per section, an input per field,
 * and each field's error under it.
 * @param values { [key]: text }, from fromAnswers or the user's typing
 * @param errors { [key]: message } to show
 */
export function TemplateForm({ definition, values, errors, readOnly, onChange, onBlur }) {
  return definition.sections.map((section) => (
    <fieldset key={section.key}>
      <legend>{section.title}</legend>
      {section.fields.map((field) => (
        <div key={field.key} className="field">
          <label htmlFor={`field-${field.key}`}>
            {field.label}
            {field.required && !readOnly ? ' *' : ''}
          </label>
          <FieldInput
            field={field}
            value={values[field.key] ?? ''}
            invalid={Boolean(errors[field.key])}
            readOnly={readOnly}
            onChange={(value) => onChange(field.key, value)}
            onBlur={() => onBlur(field.key)}
          />
          {errors[field.key] && <div className="field-error">{errors[field.key]}</div>}
        </div>
      ))}
    </fieldset>
  ));
}
