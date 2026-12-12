// Small helpers for showing values the same way on every screen.

export const formatTime = (iso) => (iso ? new Date(iso).toLocaleString() : '—');

/**
 * A report's name in lists and headings: its reference, which only CSV rows have, or else
 * "Report" and the start of its ID.
 */
export const reportName = (report) => report.reference ?? `Report ${report.id.slice(0, 6)}`;

export const formatStatus = (status) => status.replace('_', ' ');

export const formatValue = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
};

/** An audit entry's changes, as "name: old → new" lines. */
export const formatChanges = (changes) =>
  Object.entries(changes ?? {}).map(
    ([name, { old, new: next }]) => `${name}: ${formatValue(old)} → ${formatValue(next)}`,
  );
