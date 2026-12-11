/**
 * An error the user can act on (EC-UI-1): its message, a Retry when there's something to retry,
 * and the request ID in small type for support.
 */
export function ErrorMessage({ error, onRetry }) {
  if (!error) return null;
  return (
    <div className="error" role="alert">
      <p>{error.message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      )}
      {error.requestId && <small> Request ID: {error.requestId}</small>}
    </div>
  );
}
