import { useEffect, useState } from 'react';

// Re-renders every few seconds, so "Updated … ago" keeps counting.
function useNow(intervalMs) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const ago = (seconds) => {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  return `${Math.floor(seconds / 60)} min ago`;
};

/**
 * How fresh what's on screen is (FR-UI-3, EC-UI-5): "Refreshing…" while a fetch runs, a warning
 * with Retry when a background refresh failed and older data is still shown, otherwise when it was
 * last updated.
 */
export function StaleIndicator({ query }) {
  const now = useNow(5000);
  if (query.data === undefined) return null;
  if (query.isFetching) return <small className="stale">Refreshing…</small>;
  if (query.isError) {
    return (
      <small className="stale error">
        Showing saved data, refresh failed.{' '}
        <button type="button" onClick={() => query.refetch()}>
          Retry
        </button>
      </small>
    );
  }
  const seconds = Math.max(0, Math.round((now - query.dataUpdatedAt) / 1000));
  return <small className="stale">Updated {ago(seconds)}</small>;
}
