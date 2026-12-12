import { useState } from 'react';
import { ReasonDialog } from '../dialogs/ReasonDialog.jsx';
import { ErrorMessage } from '../state/ErrorMessage.jsx';
import { useSendBack } from '../../hooks/useReports.js';

/**
 * The report's actions other than editing, each shown only when the server lists it in
 * allowedActions; the server still decides.
 */
export function ReportActions({ report }) {
  const [asking, setAsking] = useState(false);
  const sendBack = useSendBack(report.id);

  if (!report.allowedActions.includes('sendBack')) return null;
  return (
    <div className="actions">
      <button type="button" disabled={sendBack.isPending} onClick={() => setAsking(true)}>
        Send back to draft
      </button>
      {!asking && <ErrorMessage error={sendBack.error} />}
      {asking && (
        <ReasonDialog
          title="Send this report back to draft?"
          required={false}
          busy={sendBack.isPending}
          error={sendBack.error}
          onConfirm={(reason) => sendBack.mutate(reason, { onSuccess: () => setAsking(false) })}
          onCancel={() => setAsking(false)}
        />
      )}
    </div>
  );
}
