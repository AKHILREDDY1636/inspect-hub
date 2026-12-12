import { STATUSES, listFields } from '@inspecthub/domain';
import { useState } from 'react';
import { useTemplate, useTemplates } from '../../hooks/useTemplates.js';
import { useDirectory } from '../../hooks/useUsers.js';
import { FieldInput } from '../form/FieldInput.jsx';
import { formatStatus } from './format.js';

export const EMPTY_FILTERS = Object.freeze({
  status: '',
  templateId: '',
  field: '',
  value: '',
  submittedFrom: '',
  submittedTo: '',
  inspectorId: '',
  assigneeId: '',
});

/**
 * The review queue's filters (docs/API.md §7). Changes apply with Apply, so typing a value doesn't
 * reload the list on every key. The field filter lists the fields of the chosen template's latest
 * version and takes its value in the field's own input; the server converts it by the CSV rules.
 * @param filters the applied filters, as strings ('' for none)
 * @param errors  { [filter]: message } from a 422 INVALID_FILTER (EC-REV-10)
 */
export function ReportFilters({ role, filters, errors, onApply }) {
  const [draft, setDraft] = useState(filters);
  const templates = useTemplates();
  const template = useTemplate(draft.templateId);
  const directory = useDirectory();

  const set = (name) => (value) => {
    setDraft((current) => {
      const next = { ...current, [name]: value };
      if (name === 'templateId') Object.assign(next, { field: '', value: '' });
      if (name === 'field') next.value = '';
      return next;
    });
  };
  const fromEvent = (name) => (event) => set(name)(event.target.value);

  const people = directory.data?.items ?? [];
  const fields = template.data ? [...listFields(template.data.definition).values()] : [];
  const field = fields.find((candidate) => candidate.key === draft.field);
  const statuses = role === 'admin' ? STATUSES : STATUSES.filter((s) => s !== 'draft');

  function apply(event) {
    event.preventDefault();
    onApply(draft);
  }

  function clear() {
    setDraft(EMPTY_FILTERS);
    onApply(EMPTY_FILTERS);
  }

  const problem = (name) => errors[name] && <div className="field-error">{errors[name]}</div>;
  return (
    <form className="filters" onSubmit={apply}>
      <label>
        Status
        <select value={draft.status} onChange={fromEvent('status')}>
          <option value="">Any</option>
          {statuses.map((value) => (
            <option key={value} value={value}>
              {formatStatus(value)}
            </option>
          ))}
        </select>
        {problem('status')}
      </label>
      <label>
        Template
        <select value={draft.templateId} onChange={fromEvent('templateId')}>
          <option value="">Any</option>
          {templates.data?.items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        {problem('templateId')}
      </label>
      <label>
        Field
        <select value={draft.field} onChange={fromEvent('field')} disabled={!fields.length}>
          <option value="">{draft.templateId ? 'Any' : 'Choose a template first'}</option>
          {fields.map((candidate) => (
            <option key={candidate.key} value={candidate.key}>
              {candidate.label}
            </option>
          ))}
        </select>
        {problem('field')}
      </label>
      {field && (
        <div>
          <label htmlFor={`field-${field.key}`}>equals</label>
          <FieldInput field={field} value={draft.value} onChange={set('value')} />
          {problem('value')}
        </div>
      )}
      <label>
        Submitted from
        <input type="date" value={draft.submittedFrom} onChange={fromEvent('submittedFrom')} />
        {problem('submittedFrom')}
      </label>
      <label>
        to
        <input type="date" value={draft.submittedTo} onChange={fromEvent('submittedTo')} />
        {problem('submittedTo')}
      </label>
      <label>
        Inspector
        <select value={draft.inspectorId} onChange={fromEvent('inspectorId')}>
          <option value="">Anyone</option>
          {people
            .filter((person) => person.role === 'inspector')
            .map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
                {person.active ? '' : ' (removed)'}
              </option>
            ))}
        </select>
      </label>
      <label>
        Assigned to
        <select value={draft.assigneeId} onChange={fromEvent('assigneeId')}>
          <option value="">Anyone</option>
          <option value="me">Me</option>
          {people
            .filter((person) => person.role === 'reviewer')
            .map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
                {person.active ? '' : ' (removed)'}
              </option>
            ))}
        </select>
      </label>
      <div className="filter-actions">
        <button type="submit" className="primary">
          Apply
        </button>
        <button type="button" className="ghost" onClick={clear}>
          Clear
        </button>
      </div>
    </form>
  );
}
