import { useEffect, useRef } from 'react';

/**
 * A 409: someone else changed the report first (EC-UI-2). It says what happened, in the server's
 * words, and offers Reload. Closing it keeps whatever the user typed on screen, so nothing is lost
 * until they choose. Render it only while it's wanted: it opens when it mounts.
 */
export function ConflictDialog({ error, reloading, onReload, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current.showModal();
  }, []);

  return (
    <dialog ref={ref} onCancel={onClose}>
      <h3>This report has changed</h3>
      <p>{error.message}</p>
      <p className="muted">
        Reload shows the latest version and discards your unsaved changes. Close keeps them on
        screen, so you can copy them first.
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={onClose} disabled={reloading}>
          Close
        </button>
        <button type="button" className="primary" onClick={onReload} disabled={reloading}>
          {reloading ? 'Reloading…' : 'Reload'}
        </button>
      </div>
      {error.requestId && <small> Request ID: {error.requestId}</small>}
    </dialog>
  );
}
