import { formatStatus } from './format.js';

/** A report's or an import's status, coloured by styles.css. */
export function StatusBadge({ status }) {
  return <span className={`badge badge-${status}`}>{formatStatus(status)}</span>;
}
