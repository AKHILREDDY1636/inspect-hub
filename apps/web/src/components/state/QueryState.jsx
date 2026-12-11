import { ErrorMessage } from './ErrorMessage.jsx';

/**
 * Wraps a query (FR-UI-1, FR-UI-2): "Loading…" on the first load, the error with Retry if it
 * failed and there's nothing to show, otherwise the children. A failed background refresh keeps
 * the data on screen; StaleIndicator says so.
 */
export function QueryState({ query, children }) {
  if (query.isPending) return <p>Loading…</p>;
  if (query.isError && query.data === undefined) {
    return <ErrorMessage error={query.error} onRetry={() => query.refetch()} />;
  }
  return children;
}
