import { QueryState } from '../state/QueryState.jsx';
import { formatChanges, formatTime } from './format.js';

/** A report's history, newest first, from GET /api/reports/:id/history (FR-AUD-6). */
export function HistoryList({ query }) {
  return (
    <section>
      <h2>History</h2>
      <QueryState query={query}>
        <ol>
          {query.data?.items.map((entry) => (
            <li key={entry.id}>
              <strong>{entry.action}</strong> by {entry.actor?.displayName ?? 'the system'},{' '}
              {formatTime(entry.createdAt)}
              {entry.reason && <div>Reason: {entry.reason}</div>}
              {formatChanges(entry.changes).map((line) => (
                <div key={line} className="muted">
                  {line}
                </div>
              ))}
            </li>
          ))}
        </ol>
      </QueryState>
    </section>
  );
}
