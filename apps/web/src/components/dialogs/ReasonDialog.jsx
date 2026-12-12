import { useEffect, useRef, useState } from 'react';

/**
 * Asks for a reason before an action that records one (docs/STRUCTURE.md §5.5): required for an
 * edit after submission, an approval or a rejection; optional for sending back. Whitespace alone
 * doesn't count, as on the server (EC-REP-3, EC-REV-7). Render it only while it's wanted: it
 * opens when it mounts, with an empty reason.
 */
export function ReasonDialog({
  title,
  required,
  busy,
  error,
  onConfirm,
  onCancel,
  confirmClassName = 'primary',
}) {
  const ref = useRef(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    ref.current.showModal();
  }, []);

  const missing = required && reason.trim() === '';
  return (
    <dialog ref={ref} onCancel={onCancel}>
      <form
        method="dialog"
        onSubmit={(event) => {
          event.preventDefault();
          if (!missing) onConfirm(reason.trim());
        }}
      >
        <h3>{title}</h3>
        <label>
          Reason{required ? ' (required)' : ' (optional)'}
          <textarea
            rows={3}
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {error && <p className="error">{error.message}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={confirmClassName} disabled={missing || busy}>
            {busy ? 'Saving…' : 'Confirm'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
