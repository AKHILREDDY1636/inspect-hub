import { EmptyState } from './EmptyState.jsx';
import { ErrorMessage } from './ErrorMessage.jsx';

/**
 * Wraps a query (FR-UI-1, FR-UI-2): "Loading…" on the first load, the error with Retry if it
 * failed and there's nothing to show, the empty message for a list with no items (EC-REV-11),
 * otherwise the children. A failed background refresh keeps the data on screen; StaleIndicator
 * says so.
 * @param isEmpty for a list: true when it has no items
 * @param empty what an empty list says
 */
export function QueryState({ query, isEmpty = false, empty, children }) {
  if (query.isPending) return <p className="loading">Loading…</p>;
  if (query.isError && query.data === undefined) {
    return <ErrorMessage error={query.error} onRetry={() => query.refetch()} />;
  }
  if (isEmpty) return <EmptyState>{empty}</EmptyState>;
  return children;
}
