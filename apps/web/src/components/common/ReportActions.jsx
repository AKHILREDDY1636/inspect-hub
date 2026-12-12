import { useState } from 'react';
import { useMe } from '../../hooks/useAuth.js';
import { useDecide, useSendBack } from '../../hooks/useReports.js';
import { ReasonDialog } from '../dialogs/ReasonDialog.jsx';
import { ErrorMessage } from '../state/ErrorMessage.jsx';
import { AssignControl } from './AssignControl.jsx';

// The actions that ask for a reason first, and what each sends.
const DIALOGS = {
  approve: { title: 'Approve this report?', required: true },
  reject: { title: 'Reject this report?', required: true },
  sendBack: { title: 'Send this report back to draft?', required: false },
};
const LABELS = { approve: 'Approve', reject: 'Reject', sendBack: 'Send back to draft' };
const BUTTON_CLASSES = { approve: 'primary', reject: 'danger' };

/**
 * The report's actions other than editing, each shown only when the server lists it in
 * allowedActions; the server still decides.
 */
export function ReportActions({ report }) {
  const me = useMe();
  const [asking, setAsking] = useState(null);
  const decide = useDecide(report.id);
  const sendBack = useSendBack(report.id);
  const mutation = asking === 'sendBack' ? sendBack : decide;

  function confirm(reason) {
    const done = { onSuccess: () => setAsking(null) };
    if (asking === 'sendBack') sendBack.mutate(reason, done);
    else decide.mutate({ decision: asking, reason }, done);
  }

  const offered = Object.keys(DIALOGS).filter((action) => report.allowedActions.includes(action));
  const busy = decide.isPending || sendBack.isPending;
  return (
    <div className="actions">
      <AssignControl report={report} actions={report.allowedActions} role={me.data.user.role} />{' '}
      {offered.map((action) => (
        <button
          key={action}
          type="button"
          className={BUTTON_CLASSES[action]}
          disabled={busy}
          onClick={() => setAsking(action)}
        >
          {LABELS[action]}
        </button>
      ))}
      {!asking && <ErrorMessage error={decide.error ?? sendBack.error} />}
      {asking && (
        <ReasonDialog
          title={DIALOGS[asking].title}
          required={DIALOGS[asking].required}
          confirmClassName={asking === 'reject' ? 'danger-solid' : 'primary'}
          busy={mutation.isPending}
          error={mutation.error}
          onConfirm={confirm}
          onCancel={() => setAsking(null)}
        />
      )}
    </div>
  );
}
