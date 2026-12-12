// Small helpers for showing values the same way on every screen.

// Compact for tables and meta lines ("12 Dec 2026, 09:37"); the full timestamp goes in a tooltip.
const COMPACT_TIME = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const FULL_TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' });

export const formatTime = (iso) => (iso ? COMPACT_TIME.format(new Date(iso)) : '—');

export const formatTimeFull = (iso) => (iso ? FULL_TIME.format(new Date(iso)) : undefined);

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
