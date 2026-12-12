import { useEffect, useRef, useState } from 'react';
import { useAssign } from '../../hooks/useReports.js';
import { useDirectory } from '../../hooks/useUsers.js';
import { ErrorMessage } from '../state/ErrorMessage.jsx';

// Small line icons for the assign buttons; decorative, so hidden from screen readers.
const ICON_PROPS = {
  width: 14,
  height: 14,
  viewBox: '0 0 16 16',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
};

const AssignIcon = () => (
  <svg {...ICON_PROPS}>
    <circle cx="6" cy="5" r="2.5" />
    <path d="M1.5 13.5c.6-2.4 2.3-3.5 4.5-3.5s3.9 1.1 4.5 3.5M12.5 5v4M10.5 7h4" />
  </svg>
);

const ReassignIcon = () => (
  <svg {...ICON_PROPS}>
    <path d="M2.5 5.5h9l-2.5-2.5M13.5 10.5h-9l2.5 2.5" />
  </svg>
);

/**
 * Assigning a report: "Assign to me" for a reviewer; for an admin, "Assign" or "Reassign", which
 * opens a small dialog to choose an active reviewer. Shown only for the actions the caller has. If
 * someone else claimed it first, the server's 409 says so, and the report and queue refetch
 * (EC-REV-1, EC-REV-2).
 * @param actions the report's assign and reassign actions, from allowedActions or availableActions
 */
export function AssignControl({ report, actions, role }) {
  const assign = useAssign(report.id);
  const [choosing, setChoosing] = useState(false);

  if (!actions.includes('assign') && !actions.includes('reassign')) return null;
  if (role === 'reviewer') {
    return (
      <span className="assign">
        <button
          type="button"
          className="assign-button primary"
          disabled={assign.isPending}
          onClick={() => assign.mutate()}
        >
          <AssignIcon />
          {assign.isPending ? 'Assigning…' : 'Assign to me'}
        </button>
        <ErrorMessage error={assign.error} />
      </span>
    );
  }

  return (
    <span className="assign">
      <button
        type="button"
        className={report.assignee ? 'assign-button reassign' : 'assign-button'}
        onClick={() => {
          assign.reset();
          setChoosing(true);
        }}
      >
        {report.assignee ? <ReassignIcon /> : <AssignIcon />}
        {report.assignee ? 'Reassign' : 'Assign'}
      </button>
      {choosing && (
        <AssignDialog report={report} assign={assign} onClose={() => setChoosing(false)} />
      )}
    </span>
  );
}

/** Choose an active reviewer and confirm. Opens when it mounts. */
function AssignDialog({ report, assign, onClose }) {
  const ref = useRef(null);
  const directory = useDirectory();
  const [assigneeId, setAssigneeId] = useState('');

  useEffect(() => {
    ref.current.showModal();
  }, []);

  const reviewers = (directory.data?.items ?? []).filter(
    (person) => person.role === 'reviewer' && person.active && person.id !== report.assignee?.id,
  );
  return (
    <dialog ref={ref} onCancel={onClose}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          // Who had it when the dialog opened: the server refuses if that changed (EC-REV-2).
          assign.mutate(
            { assigneeId, expectedAssigneeId: report.assignee?.id ?? null },
            { onSuccess: onClose },
          );
        }}
      >
        <h3>{report.assignee ? 'Reassign this report' : 'Assign this report'}</h3>
        {report.assignee && (
          <p className="muted">Currently assigned to {report.assignee.displayName}.</p>
        )}
        <label>
          Reviewer
          <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)}>
            <option value="">Choose a reviewer…</option>
            {reviewers.map((person) => (
              <option key={person.id} value={person.id}>
                {person.displayName}
              </option>
            ))}
          </select>
        </label>
        <ErrorMessage error={assign.error} />
        <div className="dialog-actions">
          <button type="button" onClick={onClose} disabled={assign.isPending}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!assigneeId || assign.isPending}>
            {assign.isPending ? 'Assigning…' : 'Confirm'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
