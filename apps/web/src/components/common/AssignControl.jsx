import { useState } from 'react';
import { useAssign } from '../../hooks/useReports.js';
import { useDirectory } from '../../hooks/useUsers.js';
import { ErrorMessage } from '../state/ErrorMessage.jsx';

/**
 * Assigning a report: "Assign to me" for a reviewer; a choice of active reviewers for an admin,
 * which reassigns a report already in review. Shown only for the actions the caller has. If
 * someone else claimed it first, the server's 409 says who, and the report and queue refetch
 * (EC-REV-1, EC-REV-2).
 * @param actions the report's assign and reassign actions, from allowedActions or availableActions
 */
export function AssignControl({ report, actions, role }) {
  const assign = useAssign(report.id);
  const directory = useDirectory();
  const [assigneeId, setAssigneeId] = useState('');

  if (!actions.includes('assign') && !actions.includes('reassign')) return null;
  if (role === 'reviewer') {
    return (
      <span>
        <button
          type="button"
          className="primary"
          disabled={assign.isPending}
          onClick={() => assign.mutate()}
        >
          {assign.isPending ? 'Assigning…' : 'Assign to me'}
        </button>
        <ErrorMessage error={assign.error} />
      </span>
    );
  }

  const reviewers = (directory.data?.items ?? []).filter(
    (person) => person.role === 'reviewer' && person.active && person.id !== report.assignee?.id,
  );
  return (
    <span>
      <select
        aria-label="Reviewer"
        value={assigneeId}
        onChange={(event) => setAssigneeId(event.target.value)}
      >
        <option value="">Choose a reviewer…</option>
        {reviewers.map((person) => (
          <option key={person.id} value={person.id}>
            {person.displayName}
          </option>
        ))}
      </select>{' '}
      <button
        type="button"
        className="primary"
        disabled={!assigneeId || assign.isPending}
        onClick={() => assign.mutate(assigneeId, { onSuccess: () => setAssigneeId('') })}
      >
        {assign.isPending ? 'Assigning…' : report.assignee ? 'Reassign' : 'Assign'}
      </button>
      <ErrorMessage error={assign.error} />
    </span>
  );
}
