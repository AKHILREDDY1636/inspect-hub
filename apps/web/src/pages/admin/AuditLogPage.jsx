import { AUDIT_ACTIONS, AUDIT_WINDOW } from '@inspecthub/domain';
import { useState } from 'react';
import { Link } from 'react-router';
import { allItems } from '../../api/cursorPages.js';
import { LoadMoreButton } from '../../components/common/LoadMoreButton.jsx';
import { formatChanges } from '../../components/common/format.js';
import { QueryState } from '../../components/state/QueryState.jsx';
import { StaleIndicator } from '../../components/state/StaleIndicator.jsx';
import { useAuditLog } from '../../hooks/useAuditLog.js';
import { filterErrors, useUrlFilters } from '../../hooks/useUrlFilters.js';
import { useDirectory } from '../../hooks/useUsers.js';
import { PageHeader } from '../../components/layout/PageHeader.jsx';
import { Time } from '../../components/common/Time.jsx';

const EMPTY = { from: '', to: '', entityType: '', entityId: '', action: '', actorId: '' };

// The entity types are the actions' prefixes: user, template, report, import.
const ENTITY_TYPES = [...new Set(AUDIT_ACTIONS.map((action) => action.split('.')[0]))];

// Reports and imports have a page of their own; other entities show their ID.
const ENTITY_PAGES = { report: '/reports', import: '/imports' };

/** The tenant's audit log for an admin (FR-AUD-7): filters in the address, newest first. */
export function AuditLogPage() {
  const [filters, applied, apply] = useUrlFilters(EMPTY);
  const log = useAuditLog(applied);
  const items = allItems(log);
  return (
    <>
      <PageHeader
        title="Audit log"
        status={<StaleIndicator query={log} />}
        description="Every change in your organisation: who, when, what changed and why."
      />
      <AuditFilters
        key={JSON.stringify(applied)}
        filters={filters}
        errors={filterErrors(log.error)}
        onApply={apply}
      />
      <QueryState query={log} isEmpty={items.length === 0} empty="No entries match.">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>Action</th>
                <th>On</th>
                <th>Changes</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {items.map((entry) => (
                <tr key={entry.id}>
                  <td className="num">
                    <Time value={entry.createdAt} />
                  </td>
                  <td title={entry.actor?.displayName}>
                    {entry.actor?.displayName ?? 'the system'}
                  </td>
                  <td>{entry.action}</td>
                  <td title={entry.entityId}>
                    {entry.entityType}{' '}
                    {ENTITY_PAGES[entry.entityType] ? (
                      <Link to={`${ENTITY_PAGES[entry.entityType]}/${entry.entityId}`}>open</Link>
                    ) : (
                      <small>{entry.entityId.slice(0, 8)}</small>
                    )}
                    {entry.importId && (
                      <>
                        {' · '}
                        <Link to={`/imports/${entry.importId}`}>import</Link>
                      </>
                    )}
                  </td>
                  <td title={formatChanges(entry.changes).join('\n')}>
                    {formatChanges(entry.changes).join('; ') || '—'}
                  </td>
                  <td title={entry.reason ?? undefined}>{entry.reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <LoadMoreButton query={log} />
      </QueryState>
    </>
  );
}

function AuditFilters({ filters, errors, onApply }) {
  const [draft, setDraft] = useState(filters);
  const directory = useDirectory();
  const update = (name) => (event) => setDraft({ ...draft, [name]: event.target.value });
  const problem = (name) => errors[name] && <div className="field-error">{errors[name]}</div>;

  function submit(event) {
    event.preventDefault();
    onApply(draft);
  }

  return (
    <form className="filters" onSubmit={submit}>
      <label>
        From
        <input type="date" value={draft.from} onChange={update('from')} />
        {problem('from')}
      </label>
      <label>
        To
        <input type="date" value={draft.to} onChange={update('to')} />
        {problem('to')}
      </label>
      <label>
        Entity
        <select value={draft.entityType} onChange={update('entityType')}>
          <option value="">Any</option>
          {ENTITY_TYPES.map((type) => (
            <option key={type}>{type}</option>
          ))}
        </select>
      </label>
      <label>
        Entity ID
        <input value={draft.entityId} onChange={update('entityId')} />
        {problem('entityId')}
      </label>
      <label>
        Action
        <select value={draft.action} onChange={update('action')}>
          <option value="">Any</option>
          {AUDIT_ACTIONS.map((action) => (
            <option key={action}>{action}</option>
          ))}
        </select>
      </label>
      <label>
        Who
        <select value={draft.actorId} onChange={update('actorId')}>
          <option value="">Anyone</option>
          {directory.data?.items.map((person) => (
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
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setDraft(EMPTY);
            onApply(EMPTY);
          }}
        >
          Clear
        </button>
      </div>
      <small>
        Without dates: the last {AUDIT_WINDOW.DEFAULT_DAYS} days. At most {AUDIT_WINDOW.MAX_DAYS}{' '}
        days at a time.
      </small>
    </form>
  );
}
